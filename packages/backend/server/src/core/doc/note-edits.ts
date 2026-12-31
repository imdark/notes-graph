import { isDeepStrictEqual } from 'node:util';

import * as Y from 'yjs';

import { appendLinkedDocReference } from './blocksuite-headless';

/**
 * The edits an approved batch makes to notes, each with its way back. An
 * edit is taken back only where the note still holds exactly what the edit
 * left, so a change somebody made since is never undone.
 */

export interface TextOp {
  insert: string | object;
  attributes?: Record<string, unknown>;
}

/** What taking an edit back came to: the update, or why it was left alone. */
export type Revert =
  | { update: Uint8Array; kept?: undefined }
  | { update: null; kept: string };

function load(binary: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  return doc;
}

const blocksOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('blocks');

/** Block `blockId`'s text with its formatting; null when it has none. */
export function blockTextOf(
  binary: Uint8Array,
  blockId: string
): TextOp[] | null {
  const text = blocksOf(load(binary)).get(blockId)?.get('prop:text');
  return text instanceof Y.Text ? text.toDelta() : null;
}

/** The title written in the note itself; null when it has no page block. */
export function pageTitleOf(binary: Uint8Array): string | null {
  for (const block of blocksOf(load(binary)).values()) {
    if (block.get('sys:flavour') !== 'notesgraph:page') continue;
    const title = block.get('prop:title');
    return title instanceof Y.Text ? title.toString() : '';
  }
  return null;
}

/** One op per UTF-16 unit, the way Y.Text counts. */
function unitsOf(ops: TextOp[]): Required<TextOp>[] {
  return ops.flatMap<Required<TextOp>>(({ insert, attributes = {} }) =>
    typeof insert === 'string'
      ? insert.split('').map(char => ({ insert: char, attributes }))
      : [{ insert, attributes }]
  );
}

const isHighSurrogate = ({ insert }: TextOp) =>
  typeof insert === 'string' && /^[\uD800-\uDBFF]$/.test(insert);
const isLowSurrogate = ({ insert }: TextOp) =>
  typeof insert === 'string' && /^[\uDC00-\uDFFF]$/.test(insert);

/**
 * Puts block `blockId`'s text back from `after` to `before`, touching only
 * the span where the two differ.
 */
export function restoreBlockText(
  binary: Uint8Array,
  blockId: string,
  before: TextOp[],
  after: TextOp[]
): Revert {
  const doc = load(binary);
  const text = blocksOf(doc).get(blockId)?.get('prop:text');
  if (!(text instanceof Y.Text)) {
    return { update: null, kept: 'the block is gone' };
  }
  const was = unitsOf(before);
  const now = unitsOf(after);
  if (!isDeepStrictEqual(unitsOf(text.toDelta()), now)) {
    return { update: null, kept: 'the text was changed since' };
  }

  let prefix = 0;
  while (
    prefix < was.length &&
    prefix < now.length &&
    isDeepStrictEqual(was[prefix], now[prefix])
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < Math.min(was.length, now.length) - prefix &&
    isDeepStrictEqual(
      was[was.length - 1 - suffix],
      now[now.length - 1 - suffix]
    )
  ) {
    suffix++;
  }
  // Yjs turns the halves of a surrogate pair cut by a delete into U+FFFD.
  if (prefix > 0 && isHighSurrogate(now[prefix - 1])) prefix--;
  if (suffix > 0 && isLowSurrogate(now[now.length - suffix])) suffix--;

  const state = Y.encodeStateVector(doc);
  doc.transact(() => {
    const extra = now.length - prefix - suffix;
    if (extra > 0) text.delete(prefix, extra);
    // One insert per run of the same formatting, so no surrogate pair is cut.
    let at = prefix;
    let run: Required<TextOp> | null = null;
    const flush = () => {
      if (!run) return;
      if (typeof run.insert === 'string') {
        text.insert(at, run.insert, run.attributes);
        at += run.insert.length;
      } else {
        text.insertEmbed(at, run.insert, run.attributes);
        at += 1;
      }
      run = null;
    };
    for (const unit of was.slice(prefix, was.length - suffix)) {
      const open = run as Required<TextOp> | null;
      if (
        open &&
        typeof open.insert === 'string' &&
        typeof unit.insert === 'string' &&
        isDeepStrictEqual(open.attributes, unit.attributes)
      ) {
        open.insert += unit.insert;
        continue;
      }
      flush();
      run = { ...unit };
    }
    flush();
  });
  return { update: Y.encodeStateAsUpdate(doc, state) };
}

/** The note a text links to when it holds the link {@link appendLink} wrote and nothing else. */
function onlyLinkOf(text: unknown): string | null {
  if (!(text instanceof Y.Text)) return null;
  const ops = text.toDelta() as TextOp[];
  if (ops.length !== 1 || ops[0].insert !== ' ') return null;
  const reference = ops[0].attributes?.reference as
    | { type?: string; pageId?: string }
    | undefined;
  return reference?.type === 'LinkedPage' ? (reference.pageId ?? null) : null;
}

/** Whether a text in the note links to `childDocId`, alone or in a sentence. */
export function linksTo(binary: Uint8Array, childDocId: string): boolean {
  for (const block of blocksOf(load(binary)).values()) {
    // An embed-linked-doc card names its note in a prop.
    if (block.get('prop:pageId') === childDocId) return true;
    const text = block.get('prop:text');
    if (!(text instanceof Y.Text)) continue;
    const found = (text.toDelta() as TextOp[]).some(
      op =>
        (op.attributes?.reference as { pageId?: string } | undefined)
          ?.pageId === childDocId
    );
    if (found) return true;
  }
  return false;
}

/** Links `childDocId` at the note's end; `blockId` is the block that holds it. */
export function appendLink(
  binary: Uint8Array,
  docId: string,
  childDocId: string
): { update: Uint8Array; blockId: string } {
  const doc = load(binary);
  const had = new Set(blocksOf(doc).keys());
  const update = appendLinkedDocReference(binary, docId, childDocId);
  Y.applyUpdate(doc, update);
  const blockId = [...blocksOf(doc).keys()].find(id => !had.has(id));
  if (!blockId) throw new Error(`No block was added to ${docId}`);
  return { update, blockId };
}

/** Removes the block {@link appendLink} added, while it is still only that. */
export function removeLink(
  binary: Uint8Array,
  blockId: string,
  childDocId: string
): Revert {
  const doc = load(binary);
  const blocks = blocksOf(doc);
  const block = blocks.get(blockId);
  if (!block) return { update: null, kept: 'the link is already gone' };
  const children = block.get('sys:children');
  if (
    onlyLinkOf(block.get('prop:text')) !== childDocId ||
    (children instanceof Y.Array && children.length > 0)
  ) {
    return { update: null, kept: 'the line with the link was changed since' };
  }

  const state = Y.encodeStateVector(doc);
  doc.transact(() => {
    blocks.forEach(parent => {
      const ids = parent.get('sys:children');
      if (!(ids instanceof Y.Array)) return;
      const at = ids.toArray().indexOf(blockId);
      if (at !== -1) ids.delete(at, 1);
    });
    blocks.delete(blockId);
  });
  return { update: Y.encodeStateAsUpdate(doc, state) };
}
