import { IS_ANDROID } from '@blocksuite/global/env';
import type { BaseTextAttributes } from '@blocksuite/store';

import { INLINE_ROOT_ATTR, ZERO_WIDTH_FOR_EMBED_NODE } from '../consts.js';
import type { InlineEditor } from '../inline-editor.js';
import type { InlineRange } from '../types.js';
import {
  isInEmbedElement,
  isInEmbedGap,
  isInEmptyLine,
} from '../utils/index.js';
import { isMaybeInlineRangeEqual } from '../utils/inline-range.js';
import { transformInput } from '../utils/transform-input.js';
import type { BeforeinputHookCtx, CompositionEndHookCtx } from './hook.js';

type CompositionEmbedTrim = {
  /** 'covered': the range started on an embed; 'adjacent': right after one. */
  start: 'covered' | 'adjacent' | false;
  end: boolean;
};

export class EventService<TextAttributes extends BaseTextAttributes> {
  private _compositionInlineRange: InlineRange | null = null;

  private _compositionRangeFrozen = false;

  /**
   * Whether the current composition changed any text. Gboard moves its
   * composing region along with a caret move (a tap or handle drag inside
   * the same block) without a new compositionstart, then re-commits the
   * word it now covers. With no insertCompositionText that commit is the
   * word already in the model, and must not be inserted again.
   */
  private _compositionTextInserted = false;

  /** Where the frozen composition range reached into an embed. */
  private _compositionEmbedTrim: CompositionEmbedTrim = {
    start: false,
    end: false,
  };

  private _isComposing = false;

  /**
   * The text composed in this editor so far, from its last compositionupdate
   * with the selection inside it; null while the word isn't being composed
   * here. Every paragraph shares the event source, so this is what tells the
   * editor that owns the composition from the others.
   */
  private _compositionData: string | null = null;

  /**
   * Whether the last pointer press landed in another inline editor. A tap on
   * another block ends the composition here, and the commit must then leave
   * the caret where the tap put it.
   */
  private _pressedAnotherRoot = false;

  private _inputQueue: Promise<void> = Promise.resolve();

  private _pendingInputs = 0;

  /**
   * Input handling is async (Android rerenders and awaits an update before
   * applying the model change), so a fast burst of events used to interleave:
   * event N+1 read the DOM selection while event N's rerender was mid-flight,
   * resolved a stale (or no) range, and the keystroke was dropped — on
   * Android the WebView could then re-seat the caret in a different block.
   * Chain every handler so each reads the selection only after the previous
   * apply finished. With an idle queue the task still runs on the same
   * microtask timing as the previous `async` handlers did.
   */
  private _enqueueInput(task: () => Promise<void>): void {
    this._pendingInputs += 1;
    this._inputQueue = this._inputQueue
      .then(task)
      .catch(console.error)
      .finally(() => {
        this._pendingInputs -= 1;
      });
  }

  private readonly _getClosestInlineRoot = (node: Node): Element | null => {
    const el = node instanceof Element ? node : node.parentElement;
    return el?.closest(`[${INLINE_ROOT_ATTR}]`) ?? null;
  };

  private readonly _isRangeCompletelyInRoot = (range: Range) => {
    if (range.commonAncestorContainer.ownerDocument !== document) return false;

    const rootElement = this.editor.rootElement;
    if (!rootElement) return false;
    // Avoid `Range.comparePoint` here — Firefox/Chrome have subtle differences
    // around selection points in `contenteditable` and comment marker nodes.
    const containsStart =
      range.startContainer === rootElement ||
      rootElement.contains(range.startContainer);
    const containsEnd =
      range.endContainer === rootElement ||
      rootElement.contains(range.endContainer);
    return containsStart && containsEnd;
  };

  /**
   * A missing native range just means a queued apply hasn't re-seated the
   * selection yet, and a range in a *detached* subtree is our own rerender's
   * leftover — neither means the selection actually moved. Only report a
   * move when it demonstrably sits in another *live* editor: a tap or
   * word-select that lands elsewhere while this editor's async Android input
   * tail is still pending.
   */
  private readonly _isNativeSelectionInAnotherLiveRoot = (): boolean => {
    const range = this.editor.rangeService.getNativeRange();
    if (!range || this._isRangeCompletelyInRoot(range)) return false;
    const otherRoot = this._getClosestInlineRoot(range.startContainer);
    return (
      !!otherRoot &&
      otherRoot !== this.editor.rootElement &&
      otherRoot.isConnected
    );
  };

  private readonly _isEmbedAt = (index: number): boolean => {
    if (index < 0) return false;
    let start = 0;
    for (const delta of this.editor.embedDeltas) {
      const end = start + delta.insert.length;
      if (index < end) return this.editor.isEmbed(delta);
      start = end;
    }
    return false;
  };

  /**
   * A composing region can reach into an embed next to the word: an embed
   * renders a zero-width character beside it, which the IME takes for part
   * of the word (and an editable embed's own text with it). Shrink the
   * range off those embeds so the commit never replaces one.
   */
  private readonly _trimEmbedsFromCompositionRange = (
    range: InlineRange
  ): InlineRange => {
    let { index, length } = range;
    while (length > 0 && this._isEmbedAt(index)) {
      index += 1;
      length -= 1;
    }
    const startCovered = index > range.index;
    while (length > 0 && this._isEmbedAt(index + length - 1)) {
      length -= 1;
    }
    const endCovered = index + length < range.index + range.length;
    this._compositionEmbedTrim = {
      start: startCovered
        ? 'covered'
        : this._isEmbedAt(index - 1) && 'adjacent',
      end: endCovered,
    };
    return { index, length };
  };

  /**
   * Drops the embed text the IME composed along with the word. Only where
   * the region reached into an embed: a zero-width non-joiner is also a real
   * character (Persian, Indic scripts) and must survive anywhere else. The
   * embed's own zero-width character is the first one at the start of the
   * word and the last one at its end.
   */
  private readonly _trimEmbedsFromCompositionData = (data: string): string => {
    const { start, end } = this._compositionEmbedTrim;
    let trimmed = data;
    if (
      start === 'covered' ||
      (start === 'adjacent' && trimmed.startsWith(ZERO_WIDTH_FOR_EMBED_NODE))
    ) {
      trimmed = trimmed.slice(trimmed.indexOf(ZERO_WIDTH_FOR_EMBED_NODE) + 1);
    }
    if (end) {
      const at = trimmed.lastIndexOf(ZERO_WIDTH_FOR_EMBED_NODE);
      if (at >= 0) trimmed = trimmed.slice(0, at);
    }
    return trimmed;
  };

  private readonly _onBeforeInput = (event: InputEvent) => {
    const rootElement = this.editor.rootElement;
    if (this.editor.isReadonly || !rootElement) return;

    if (event.inputType === 'insertCompositionText') {
      this._compositionTextInserted = true;
    }

    const range = this.editor.rangeService.getNativeRange();

    // With a busy queue the live selection reflects a half-applied previous
    // input, so it cannot be used to decide ownership — the event fired on
    // this editor's event source, that is ownership enough. Still prevent the
    // native mutation and let the queued apply resolve the range once the
    // queue drains.
    if (this._pendingInputs === 0) {
      if (!range) return;

      const startInRoot =
        range.startContainer === rootElement ||
        rootElement.contains(range.startContainer);
      const endInRoot =
        range.endContainer === rootElement ||
        rootElement.contains(range.endContainer);

      // Not this inline editor.
      if (!startInRoot && !endInRoot) return;

      // If selection spans into another inline editor, let the range binding handle it.
      if (startInRoot !== endInRoot) {
        const otherNode = startInRoot
          ? range.endContainer
          : range.startContainer;
        const otherRoot = this._getClosestInlineRoot(otherNode);
        if (otherRoot && otherRoot !== rootElement) return;
      }
    }

    if (this._isComposing) {
      if (
        IS_ANDROID &&
        event.inputType === 'insertCompositionText' &&
        !this._compositionRangeFrozen
      ) {
        // The first insertCompositionText still sees a clean DOM (nothing
        // composed yet): its target range is exactly the region the IME will
        // replace — the caret for fresh typing, the whole word for a
        // tap-into-word autocomplete — and maps losslessly onto the model.
        // Every later event sees a DOM polluted by the uncommitted
        // composition text, so its range is meaningless against the model
        // (observed as e.g. {index:1,length:5} against an empty Y.Text).
        try {
          const targetRanges = event.getTargetRanges();
          if (targetRanges.length > 0) {
            const staticRange = targetRanges[0];
            const composedRange = document.createRange();
            composedRange.setStart(
              staticRange.startContainer,
              staticRange.startOffset
            );
            composedRange.setEnd(
              staticRange.endContainer,
              staticRange.endOffset
            );
            const mapped = this.editor.toInlineRange(composedRange);
            if (mapped) {
              this._compositionInlineRange =
                this._trimEmbedsFromCompositionRange(mapped);
            }
          }
        } catch {
          // ignore
        }
        this._compositionRangeFrozen = true;
      }
      return;
    }

    // Always prevent native DOM mutations inside inline editor. Browsers (notably
    // Firefox) may remove Lit marker comment nodes during native edits, which
    // will crash subsequent Lit updates with `ChildPart has no parentNode`.
    // Must happen synchronously during dispatch.
    event.preventDefault();

    // `getTargetRanges` is only valid during dispatch — snapshot now for the
    // queued apply.
    let targetRange: Range | null = null;
    try {
      const targetRanges = event.getTargetRanges();
      if (targetRanges.length > 0) {
        const staticRange = targetRanges[0];
        targetRange = document.createRange();
        targetRange.setStart(
          staticRange.startContainer,
          staticRange.startOffset
        );
        targetRange.setEnd(staticRange.endContainer, staticRange.endOffset);
      }
    } catch {
      // ignore
    }

    const data =
      event.data ?? event.dataTransfer?.getData('text/plain') ?? null;

    this._enqueueInput(() => this._applyBeforeInput(event, data, targetRange));
  };

  private readonly _applyBeforeInput = async (
    event: InputEvent,
    data: string | null,
    targetRange: Range | null
  ) => {
    const rootElement = this.editor.rootElement;
    if (!rootElement) return;

    const range = this.editor.rangeService.getNativeRange();

    let startInRoot = false;
    let endInRoot = false;
    let inlineRange: InlineRange | null = null;
    if (range) {
      startInRoot =
        range.startContainer === rootElement ||
        rootElement.contains(range.startContainer);
      endInRoot =
        range.endContainer === rootElement ||
        rootElement.contains(range.endContainer);
      if (startInRoot && endInRoot) {
        inlineRange = this.editor.toInlineRange(range);
      }
    }
    if (!inlineRange && targetRange) {
      // Some browsers may report selection points on non-text nodes inside
      // `contenteditable`. Prefer the target range if available.
      try {
        inlineRange = this.editor.toInlineRange(targetRange);
      } catch {
        // ignore
      }
    }
    if (!inlineRange) {
      // The previous queued apply may not have re-seated the native selection
      // yet — the editor's own model-side inline range is still correct.
      inlineRange = this.editor.getInlineRange();
    }
    if (!inlineRange && range && startInRoot !== endInRoot) {
      // Clamp a partially-outside selection to this editor so native editing
      // won't touch Lit marker nodes.
      const pointRange = document.createRange();
      if (startInRoot) {
        pointRange.setStart(range.startContainer, range.startOffset);
        pointRange.setEnd(range.startContainer, range.startOffset);
        const startPoint = this.editor.toInlineRange(pointRange);
        if (startPoint) {
          inlineRange = {
            index: startPoint.index,
            length: this.editor.yTextLength - startPoint.index,
          };
        }
      } else {
        pointRange.setStart(range.endContainer, range.endOffset);
        pointRange.setEnd(range.endContainer, range.endOffset);
        const endPoint = this.editor.toInlineRange(pointRange);
        if (endPoint) {
          inlineRange = {
            index: 0,
            length: endPoint.index,
          };
        }
      }
    }
    if (!inlineRange) {
      // Try to recover from an unexpected DOM/selection state by rebuilding the
      // editor DOM and retrying the range conversion.
      this.editor.rerenderWholeEditor();
      await this.editor.waitForUpdate();
      const newRange = this.editor.rangeService.getNativeRange();
      inlineRange = newRange ? this.editor.toInlineRange(newRange) : null;
      if (!inlineRange) return;
    }

    let ifHandleTargetRange = true;

    if (
      event.inputType.startsWith('delete') &&
      range &&
      (isInEmbedGap(range.commonAncestorContainer) ||
        // https://github.com/toeverything/blocksuite/issues/5381
        isInEmptyLine(range.commonAncestorContainer)) &&
      inlineRange.length === 0 &&
      inlineRange.index > 0
    ) {
      // do not use target range when deleting across lines
      inlineRange = {
        index: inlineRange.index - 1,
        length: 1,
      };
      ifHandleTargetRange = false;
    }

    if (ifHandleTargetRange && targetRange) {
      const targetInlineRange = this.editor.toInlineRange(targetRange);

      // Ignore an un-resolvable target range to avoid swallowing the input.
      if (
        targetInlineRange &&
        !isMaybeInlineRangeEqual(inlineRange, targetInlineRange)
      ) {
        inlineRange = targetInlineRange;
      }
    }
    if (!inlineRange) return;

    if (IS_ANDROID) {
      this.editor.rerenderWholeEditor();
      await this.editor.waitForUpdate();
      if (
        event.inputType === 'deleteContentBackward' &&
        !(inlineRange.index === 0 && inlineRange.length === 0)
      ) {
        // when press backspace at offset 1, double characters will be removed.
        // because we mock backspace key event `androidBindKeymapPatch` in blocksuite/framework/std/src/event/keymap.ts
        // so we need to stop the event propagation to prevent the double characters removal.
        event.stopPropagation();
      }
    }

    const ctx: BeforeinputHookCtx<TextAttributes> = {
      inlineEditor: this.editor,
      raw: event,
      inlineRange,
      // dataTransfer was snapshotted at dispatch — it is not readable after
      // the event finished dispatching.
      data,
      attributes: {} as TextAttributes,
    };
    this.editor.hooks.beforeinput?.(ctx);

    transformInput<TextAttributes>(
      ctx.raw.inputType,
      ctx.data,
      ctx.attributes,
      ctx.inlineRange,
      this.editor as never
    );

    // Re-seat the DOM selection before the queue moves on so the next event
    // (or the IME's next composition) reads a live selection instead of the
    // pre-rerender leftovers. Unless a tap/word-select already moved the
    // live selection to another block while this awaited — resyncing here
    // would stomp it back onto the block that was just edited.
    if (IS_ANDROID) {
      await this.editor.waitForUpdate();
      if (!this._isNativeSelectionInAnotherLiveRoot()) {
        this.editor.rangeService.syncInlineRange();
      }
    }

    this.editor.slots.inputting.next(event.data ?? '');
  };

  private readonly _onClick = (event: MouseEvent) => {
    // select embed element when click on it
    if (event.target instanceof Node && isInEmbedElement(event.target)) {
      const selection = document.getSelection();
      if (!selection) return;
      if (event.target instanceof HTMLElement) {
        const vElement = event.target.closest('v-element');
        if (vElement) {
          selection.selectAllChildren(vElement);
        }
      } else {
        const vElement = event.target.parentElement?.closest('v-element');
        if (vElement) {
          selection.selectAllChildren(vElement);
        }
      }
    }
  };

  /**
   * Where the caret is as the composition ends, read off the DOM, which still
   * holds the composed text: a tap elsewhere in the line ends the
   * composition, and the selection already sits where the tap landed. Only
   * read with an idle queue; a busy one leaves the DOM mid-rerender.
   */
  private readonly _compositionEndCaret = (): number | null => {
    if (this._pendingInputs > 0) return null;
    const range = this.editor.rangeService.getNativeRange();
    if (!range || !range.collapsed || !this._isRangeCompletelyInRoot(range)) {
      return null;
    }
    return this.editor.toInlineRange(range)?.index ?? null;
  };

  /**
   * The caret after the commit: the end of the committed text, unless a tap
   * moved it elsewhere while composing. Then the commit must not pull it
   * back, or the tap is lost and has to be repeated. The caret was read
   * against the DOM, where the composed text replaced the composition range,
   * so a caret past it moves by however much the commit differs from it.
   */
  private readonly _caretAfterCommit = (
    caret: number | null,
    composedIndex: number,
    composedLength: number,
    insertIndex: number,
    insertLength: number
  ): number => {
    const composedEnd = composedIndex + composedLength;
    const committedEnd = insertIndex + insertLength;
    if (caret === null || caret === composedEnd) return committedEnd;
    if (caret <= composedIndex) return caret;
    if (caret > composedEnd) return caret - composedEnd + committedEnd;
    return insertIndex + Math.min(caret - composedIndex, insertLength);
  };

  /**
   * Where in the committed text an Enter was typed, or null if none was.
   * Gboard's Enter right after a word it is still composing is no Enter key:
   * it appends "\n" to the composition ("Cat\n") and ends it. Committed as
   * is, the "\n" is a line break inside the block, and the line the user
   * takes for a new list item is the old item's second line (indent then
   * moves the old item, or is grayed out because the old item can't move).
   * A single "\n" is an Enter; more than one is text, left as it is.
   */
  private readonly _enterTypedIntoComposition = (
    data: string
  ): number | null => {
    const at = data.indexOf('\n');
    return at !== -1 && at === data.lastIndexOf('\n') ? at : null;
  };

  /**
   * Hand an Enter typed into a composition to the block's keymap: the same
   * keydown Gboard sends for Enter when no word is composing, so the block
   * splits (a new list item) or does whatever Enter does there.
   */
  private readonly _pressEnter = () => {
    (this.editor.eventSource ?? this.editor.rootElement)?.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      })
    );
  };

  private readonly _onCompositionEnd = async (
    event: CompositionEvent,
    composition: {
      inlineRange: InlineRange | null;
      textInserted: boolean;
      embedTrim: CompositionEmbedTrim;
      caret: number | null;
      pressedAnotherRoot: boolean;
    }
  ) => {
    this._isComposing = false;
    if (!this.editor.rootElement || !this.editor.rootElement.isConnected) {
      return;
    }

    if (this.editor.isReadonly) return;
    // A tap on another block ends the composition. The word composed here is
    // still committed, but the caret stays where the tap put it: setting it
    // here would pull the selection back into this block. The tap can reach
    // the selection before or after this runs, so check both.
    const movedAway = () =>
      composition.pressedAnotherRoot ||
      this._pressedAnotherRoot ||
      this._isNativeSelectionInAnotherLiveRoot();

    if (IS_ANDROID && !composition.textInserted) {
      if (movedAway()) return;
      // Nothing was typed: this is Gboard re-committing the word its moved
      // composing region covers, which is already in the model. Inserting it
      // at the range captured at compositionstart duplicated it there (e.g.
      // "buy m‌buyilk now"). Just follow the caret to where it now is.
      const range = this.editor.rangeService.getNativeRange();
      const inlineRange =
        range && this._isRangeCompletelyInRoot(range)
          ? this.editor.toInlineRange(range)
          : null;
      if (inlineRange) this.editor.setInlineRange(inlineRange);
      return;
    }

    this.editor.rerenderWholeEditor();
    await this.editor.waitForUpdate();

    // No range at compositionstart means the word wasn't composed here (every
    // paragraph shares the event source). Don't read the range now: after a
    // tap mid-word it is the tapped block's, and the word would land twice.
    const inlineRange = composition.inlineRange;
    if (!inlineRange) return;

    event.preventDefault();

    this._compositionEmbedTrim = composition.embedTrim;
    const ctx: CompositionEndHookCtx<TextAttributes> = {
      inlineEditor: this.editor,
      raw: event,
      inlineRange,
      data:
        event.data === null
          ? null
          : this._trimEmbedsFromCompositionData(event.data),
      attributes: {} as TextAttributes,
    };
    this.editor.hooks.compositionEnd?.(ctx);

    const { inlineRange: newInlineRange, data: newData } = ctx;
    if (newData && newData.length > 0) {
      // Clamp against the model before computing the caret — an oversized
      // index would put the caret out of range, the DOM selection could then
      // never be re-seated, and the IME went completely dead afterwards.
      const insertIndex = Math.min(
        newInlineRange.index,
        this.editor.yTextLength
      );
      const enterAt = this._enterTypedIntoComposition(newData);
      if (enterAt !== null && !movedAway()) {
        this.editor.insertText(
          { index: insertIndex, length: newInlineRange.length },
          newData.slice(0, enterAt) + newData.slice(enterAt + 1),
          ctx.attributes
        );
        this.editor.setInlineRange({ index: insertIndex + enterAt, length: 0 });
        this._pressEnter();
        return;
      }
      this.editor.insertText(
        { index: insertIndex, length: newInlineRange.length },
        newData,
        ctx.attributes
      );
      if (movedAway()) return;
      this.editor.setInlineRange({
        index: Math.min(
          this._caretAfterCommit(
            composition.caret,
            inlineRange.index,
            event.data?.length ?? 0,
            insertIndex,
            newData.length
          ),
          this.editor.yTextLength
        ),
        length: 0,
      });
    } else {
      if (movedAway()) return;
      // Keep the caret anchored where the composition happened — the rerender
      // above wiped the composed DOM, and without an explicit range the
      // WebView re-seats the selection in whatever editable it finds next
      // (observed on Android as the caret jumping to a different block).
      this.editor.setInlineRange({
        index: Math.min(newInlineRange.index, this.editor.yTextLength),
        length: 0,
      });
    }

    // Re-seat the DOM selection before the queue moves on: the IME composes
    // against the live selection, so leaving it on the pre-rerender (detached)
    // nodes makes the next word type into the void. Unless a tap/word-select
    // already moved the live selection to another block while this awaited —
    // resyncing here would stomp it back onto the block that was just edited.
    if (IS_ANDROID) {
      await this.editor.waitForUpdate();
      if (!movedAway()) {
        this.editor.rangeService.syncInlineRange();
      }
    }

    this.editor.slots.inputting.next(event.data ?? '');
  };

  private readonly _onDocumentPointerDown = (event: PointerEvent) => {
    const rootElement = this.editor.rootElement;
    if (!rootElement || !(event.target instanceof Node)) return;
    if (rootElement.contains(event.target)) {
      this._pressedAnotherRoot = false;
      return;
    }
    const otherRoot = this._getClosestInlineRoot(event.target);
    // A press on a toolbar or other chrome is not a move to another block.
    if (otherRoot) this._pressedAnotherRoot = true;
  };

  /** A press that turned into a scroll did not move the caret. */
  private readonly _onDocumentPointerCancel = () => {
    this._pressedAnotherRoot = false;
  };

  private readonly _onCompositionStart = (event: CompositionEvent) => {
    this._isComposing = true;
    this._pressedAnotherRoot = false;
    this._compositionRangeFrozen = false;
    this._compositionTextInserted = false;
    this._compositionData = null;
    this._compositionEmbedTrim = { start: false, end: false };
    if (!this.editor.rootElement) return;
    // embeds is not editable and it will break IME
    const embeds = this.editor.rootElement.querySelectorAll(
      '[data-v-embed="true"]'
    );
    embeds.forEach(embed => {
      embed.removeAttribute('contenteditable');
    });

    const range = this.editor.rangeService.getNativeRange();
    if (range) {
      this._compositionInlineRange = this.editor.toInlineRange(range);
    } else {
      this._compositionInlineRange = null;
    }
    if (!this._compositionInlineRange) {
      // Selection may not be re-seated yet after a queued apply — anchor the
      // composition at the editor's model-side range instead of dropping it.
      this._compositionInlineRange = this.editor.getInlineRange();
    }

    this.editor.slots.inputting.next(event.data ?? '');
  };

  private readonly _onCompositionUpdate = (event: CompositionEvent) => {
    if (!this.editor.rootElement || !this.editor.rootElement.isConnected) {
      return;
    }

    const range = this.editor.rangeService.getNativeRange();
    if (this.editor.isReadonly || !range) return;
    if (!this._isRangeCompletelyInRoot(range)) {
      if (
        this._compositionData !== null &&
        this._isNativeSelectionInAnotherLiveRoot()
      ) {
        this._handOffComposition(true);
      }
      return;
    }

    this._compositionData = event.data;
    this.editor.slots.inputting.next(event.data ?? '');
  };

  /**
   * Commit what was composed here now, where it was typed, without waiting
   * for the composition to end. Its own end then commits nothing here.
   *
   * - A tap right after a word in another block makes Gboard move its
   *   composing region onto that word without ending the composition: the
   *   next compositionupdate already carries the tapped word, and committing
   *   it here as well would put the tapped word in place of this one. The
   *   caret stays in the tapped block (`movedAway`).
   * - `flushComposition`: the caret goes after the committed word.
   */
  private readonly _handOffComposition = (movedAway: boolean) => {
    const data = this._compositionData;
    const composition = {
      inlineRange: this._compositionInlineRange,
      textInserted: this._compositionTextInserted,
      embedTrim: this._compositionEmbedTrim,
      caret: null,
      pressedAnotherRoot: movedAway,
    };
    this._compositionData = null;
    this._compositionInlineRange = null;
    this._compositionTextInserted = false;
    this._compositionRangeFrozen = false;
    const event = new CompositionEvent('compositionend', { data: data ?? '' });
    this._enqueueInput(() => this._onCompositionEnd(event, composition));
  };

  private readonly _onKeyDown = (event: KeyboardEvent) => {
    const inlineRange = this.editor.getInlineRange();
    if (!inlineRange) return;

    this.editor.slots.keydown.next(event);

    if (
      !event.shiftKey &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      if (inlineRange.length !== 0) return;

      const prevent = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      const deltas = this.editor.getDeltasByInlineRange(inlineRange);
      if (deltas.length === 2) {
        if (event.key === 'ArrowLeft' && this.editor.isEmbed(deltas[0][0])) {
          prevent();
          this.editor.setInlineRange({
            index: inlineRange.index - 1,
            length: 1,
          });
        } else if (
          event.key === 'ArrowRight' &&
          this.editor.isEmbed(deltas[1][0])
        ) {
          prevent();
          this.editor.setInlineRange({
            index: inlineRange.index,
            length: 1,
          });
        }
      } else if (deltas.length === 1) {
        const delta = deltas[0][0];
        if (this.editor.isEmbed(delta)) {
          if (event.key === 'ArrowLeft' && inlineRange.index - 1 >= 0) {
            prevent();
            this.editor.setInlineRange({
              index: inlineRange.index - 1,
              length: 1,
            });
          } else if (
            event.key === 'ArrowRight' &&
            inlineRange.index + 1 <= this.editor.yTextLength
          ) {
            prevent();
            this.editor.setInlineRange({
              index: inlineRange.index,
              length: 1,
            });
          }
        }
      }
    }
  };

  private readonly _onSelectionChange = () => {
    const rootElement = this.editor.rootElement;
    if (!rootElement) return;

    const previousInlineRange = this.editor.getInlineRange();
    if (this._isComposing) {
      return;
    }

    const selection = document.getSelection();
    if (!selection) return;
    if (selection.rangeCount === 0) {
      if (previousInlineRange !== null) {
        this.editor.setInlineRange(null);
      }

      return;
    }

    const range = selection.getRangeAt(0);
    if (!range.intersectsNode(rootElement)) {
      const isContainerSelected =
        range.endContainer.contains(rootElement) &&
        Array.from(range.endContainer.childNodes).filter(
          node => node instanceof HTMLElement
        ).length === 1 &&
        range.startContainer.contains(rootElement) &&
        Array.from(range.startContainer.childNodes).filter(
          node => node instanceof HTMLElement
        ).length === 1;
      if (isContainerSelected) {
        this.editor.focusEnd();
        return;
      } else {
        if (previousInlineRange !== null) {
          this.editor.setInlineRange(null);
        }
        return;
      }
    }

    const inlineRange = this.editor.toInlineRange(selection.getRangeAt(0));
    if (!isMaybeInlineRangeEqual(previousInlineRange, inlineRange)) {
      this.editor.rangeService.lockSyncInlineRange();
      this.editor.setInlineRange(inlineRange);
      this.editor.rangeService.unlockSyncInlineRange();
    }
  };

  mount = () => {
    const eventSource = this.editor.eventSource;
    const rootElement = this.editor.rootElement;

    if (!this.editor.inlineRangeProviderOverride) {
      this.editor.disposables.addFromEvent(
        document,
        'selectionchange',
        this._onSelectionChange
      );
    }

    if (!eventSource) {
      console.error('Mount inline editor without event source ready');
      return;
    }

    this.editor.disposables.addFromEvent(
      document,
      'pointerdown',
      this._onDocumentPointerDown,
      { capture: true }
    );
    this.editor.disposables.addFromEvent(
      document,
      'pointercancel',
      this._onDocumentPointerCancel,
      { capture: true }
    );

    this.editor.disposables.addFromEvent(
      eventSource,
      'beforeinput',
      this._onBeforeInput
    );
    this.editor.disposables.addFromEvent(
      eventSource,
      'compositionstart',
      this._onCompositionStart
    );
    this.editor.disposables.addFromEvent(
      eventSource,
      'compositionupdate',
      this._onCompositionUpdate
    );
    this.editor.disposables.addFromEvent(eventSource, 'compositionend', e => {
      // The very next beforeinput must already see the composition as over,
      // even while the queued handler waits behind earlier input.
      this._isComposing = false;
      // Snapshot now: a compositionstart can reset these before the queued
      // handler runs.
      const composition = {
        inlineRange: this._compositionInlineRange,
        textInserted: this._compositionTextInserted,
        embedTrim: this._compositionEmbedTrim,
        caret: this._compositionEndCaret(),
        pressedAnotherRoot: this._pressedAnotherRoot,
      };
      this._enqueueInput(() => this._onCompositionEnd(e, composition));
    });
    this.editor.disposables.addFromEvent(
      eventSource,
      'keydown',
      this._onKeyDown
    );
    if (rootElement) {
      this.editor.disposables.addFromEvent(rootElement, 'click', this._onClick);
    }
  };

  get isComposing() {
    return this._isComposing;
  }

  /**
   * Put the word being composed here into the model now. Until the IME ends
   * the composition, a word being typed is only in the DOM. A keyboard
   * toolbar action (indent, say) that rebuilds the block from the model
   * makes Chrome drop the composition without a compositionend, and the word
   * was lost. Resolves once the commit, and any input queued before it, is
   * applied.
   */
  flushComposition = (): Promise<void> => {
    if (this._isComposing && this._compositionData !== null) {
      this._handOffComposition(false);
    }
    return this._inputQueue;
  };

  constructor(readonly editor: InlineEditor<TextAttributes>) {}
}
