import { getInlineEditorByModel } from '@blocksuite/notesgraph/rich-text';
import type { NotesGraphEditorContainer } from '@notesgraph/core/blocksuite/block-suite-editor';
import type { Sentence } from '@notesgraph/core/modules/read-aloud';
import { type RefObject, useEffect, useRef } from 'react';

import { SENTENCE_HIGHLIGHT } from './player.css';

/** The text editor a sentence is in, if its block is on the page. */
function inlineEditorOf(
  editor: NotesGraphEditorContainer,
  { blockId }: Sentence
) {
  if (blockId === null) {
    // A journal's title is a date, not an editor.
    return editor.docTitle?.inlineEditor ?? null;
  }
  return editor.host ? getInlineEditorByModel(editor.host.std, blockId) : null;
}

type InlineEditor = NonNullable<ReturnType<typeof inlineEditorOf>>;

/** Where the sentence is on the page, unless it was edited since reading began. */
function rangeOf(inlineEditor: InlineEditor, sentence: Sentence) {
  const { start, end, source } = sentence;
  return inlineEditor.yTextString.slice(start, end) === source
    ? inlineEditor.toDomRange({ index: start, length: end - start })
    : null;
}

/** The part of the screen between the page's header and the player. */
function visibleArea(card: HTMLElement | null) {
  const header = 64;
  return {
    top: header,
    bottom: card?.getBoundingClientRect().top ?? window.innerHeight,
  };
}

/**
 * Marks the sentence being read, without touching the note: the browser paints
 * the range (CSS.highlights), so nothing is written into it.
 *
 * The page follows along for as long as the last sentence was in view. Someone
 * who has scrolled off to look at another part is left there.
 */
export function useSentenceHighlight(
  editor: NotesGraphEditorContainer | null,
  sentence: Sentence | null,
  cardRef: RefObject<HTMLElement | null>
) {
  const lastRange = useRef<Range | null>(null);

  useEffect(() => {
    // Older web views have no CSS.highlights, and only follow along.
    const highlights = 'highlights' in CSS ? CSS.highlights : null;
    if (!editor || !sentence) {
      lastRange.current = null;
      return;
    }
    const inlineEditor = inlineEditorOf(editor, sentence);
    if (!inlineEditor) return;

    const mark = () => {
      const range = rangeOf(inlineEditor, sentence);
      if (range) highlights?.set(SENTENCE_HIGHLIGHT, new Highlight(range));
      else highlights?.delete(SENTENCE_HIGHLIGHT);
      return range;
    };

    const range = mark();
    if (range) {
      const area = visibleArea(cardRef.current);
      const inView = (rect: DOMRect) =>
        rect.bottom > area.top && rect.top < area.bottom;
      const last = lastRange.current;
      const following = !last || inView(last.getBoundingClientRect());
      const rect = range.getBoundingClientRect();
      if (following && (rect.top < area.top || rect.bottom > area.bottom)) {
        const calm = window.matchMedia(
          '(prefers-reduced-motion: reduce)'
        ).matches;
        window.scrollBy({
          // A third of the way down, so what comes next shows too.
          top: rect.top - area.top - (area.bottom - area.top) / 3,
          // A page that isn't showing doesn't animate.
          behavior: calm || document.hidden ? 'auto' : 'smooth',
        });
      }
      lastRange.current = range;
    }

    // The block's text is drawn anew when it changes, under the range.
    const redrawn = inlineEditor.slots.renderComplete.subscribe(() => {
      lastRange.current = mark() ?? lastRange.current;
    });
    return () => {
      redrawn.unsubscribe();
      highlights?.delete(SENTENCE_HIGHLIGHT);
    };
  }, [cardRef, editor, sentence]);
}
