import { nanoid } from 'nanoid';
import * as Y from 'yjs';

import { BadRequest } from '../../base';

/** A link shown after the attribution stamp: the agent run behind the edit. */
export interface StampLink {
  label: string;
  url: string;
}

/** Who made an edit, for the "Edited via MCP" stamp at the note's end. */
export interface EditStamp {
  agent?: string;
  /** Minute-precision naive ISO time, as `2026-12-26T09:30`. */
  now: string;
  links?: StampLink[];
}

type Attributes = Record<string, unknown>;

interface DeltaOp {
  insert: string | object;
  attributes?: Attributes;
}

/** Inline attributes that stand for a thing (a person, a note), not a style. */
const ENTITY_ATTRIBUTES = ['reference', 'mention'];

/** Stands for an embed in a text's plain form, so indexes line up. */
const EMBED = '￼';

function blocksOf(doc: Y.Doc) {
  return doc.getMap<Y.Map<unknown>>('blocks');
}

/** The text of block `blockId`, or a client error saying why there is none. */
function textOf(doc: Y.Doc, blockId: string): Y.Text {
  const block = blocksOf(doc).get(blockId);
  if (!block) throw new BadRequest(`Block ${blockId} not found.`);
  const text = block.get('prop:text');
  if (!(text instanceof Y.Text)) {
    throw new BadRequest(`Block ${blockId} has no text.`);
  }
  return text;
}

/** One character per index of `text`: its delta ops flattened. */
function charsOf(text: Y.Text) {
  const chars: { char: string; attributes: Attributes; embed: boolean }[] = [];
  for (const op of text.toDelta() as DeltaOp[]) {
    const attributes = op.attributes ?? {};
    if (typeof op.insert === 'string') {
      // By UTF-16 unit, as Y.Text indexes, not by code point.
      for (const char of op.insert.split('')) {
        chars.push({ char, attributes, embed: false });
      }
    } else {
      chars.push({ char: EMBED, attributes, embed: true });
    }
  }
  return chars;
}

function plainOf(text: Y.Text) {
  return charsOf(text)
    .map(c => c.char)
    .join('');
}

/** Where each `quote` in `plain` starts, not overlapping. */
function startsOf(plain: string, quote: string): number[] {
  if (!quote) throw new BadRequest('The text to find is empty.');
  const starts: number[] = [];
  for (
    let at = plain.indexOf(quote);
    at !== -1;
    at = plain.indexOf(quote, at + quote.length)
  ) {
    starts.push(at);
  }
  return starts;
}

/**
 * The `occurrence`th (1-based) of the matches of `quote`. Without an
 * occurrence, a quote found more than once is refused: the caller can't
 * have meant all of them.
 */
function pick<T>(
  matches: T[],
  quote: string,
  occurrence: number | undefined,
  where: string
): T {
  const n = matches.length;
  if (n === 0) {
    throw new BadRequest(
      `"${quote}" is not in ${where}; nothing was changed. Read it again and quote it exactly.`
    );
  }
  if (occurrence === undefined) {
    if (n > 1) {
      throw new BadRequest(
        `"${quote}" appears ${n} times in ${where}; pass occurrence (1 to ${n}) to say which, or quote more of it.`
      );
    }
    return matches[0];
  }
  if (occurrence < 1 || occurrence > n) {
    throw new BadRequest(
      `"${quote}" appears ${n} time${n === 1 ? '' : 's'} in ${where}, so there is no occurrence ${occurrence}.`
    );
  }
  return matches[occurrence - 1];
}

function commonPrefix(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  // Yjs turns the halves of a surrogate pair cut by an edit into U+FFFD.
  return n > 0 && /[\uD800-\uDBFF]/.test(a[n - 1]) ? n - 1 : n;
}

function commonSuffix(a: string, b: string, max: number) {
  let n = 0;
  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n > 0 && /[\uDC00-\uDFFF]/.test(a[a.length - n]) ? n - 1 : n;
}

function styleOf(attributes: Attributes): Attributes {
  return Object.fromEntries(
    Object.entries(attributes).filter(
      ([key]) => !ENTITY_ATTRIBUTES.includes(key)
    )
  );
}

/**
 * Replaces the `occurrence`th `find` in block `blockId`'s text with
 * `replace`, keeping the formatting: only the part of `find` that differs
 * from `replace` is deleted, and what goes in takes the bold, italic, link
 * and so on of the text it replaces. A span that holds a mention or a note
 * link is refused rather than flattened. Stamps the note with `stamp`, unless
 * it is null (an approved batch keeps its own record of who edited).
 * Returns the update and the block's text after it, plain and with formatting.
 */
export function replaceTextInBlock(
  binary: Uint8Array,
  blockId: string,
  find: string,
  replace: string,
  occurrence: number | undefined,
  stamp: EditStamp | null
): { update: Uint8Array; text: string; delta: DeltaOp[] } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const before = Y.encodeStateVector(doc);
  const text = textOf(doc, blockId);
  const chars = charsOf(text);
  const start = pick(
    startsOf(plainOf(text), find),
    find,
    occurrence,
    `block ${blockId}`
  );

  const prefix = commonPrefix(find, replace);
  const suffix = commonSuffix(
    find,
    replace,
    Math.min(find.length, replace.length) - prefix
  );
  const from = start + prefix;
  const deleteCount = find.length - prefix - suffix;
  const insert = replace.slice(prefix, replace.length - suffix);

  const removed = chars.slice(from, from + deleteCount);
  if (
    removed.some(
      c => c.embed || ENTITY_ATTRIBUTES.some(key => key in c.attributes)
    )
  ) {
    throw new BadRequest(
      `The text to replace in block ${blockId} holds a mention or a link to a note, which plain text would lose; quote only the words around it.`
    );
  }
  // What goes in looks like what it replaces, else like the text before it
  // inside the match, else the text after.
  const source =
    removed[0] ??
    (prefix > 0 ? chars[from - 1] : undefined) ??
    chars[from] ??
    chars[from - 1];
  const style = source ? styleOf(source.attributes) : {};

  doc.transact(() => {
    if (deleteCount > 0) text.delete(from, deleteCount);
    if (insert) text.insert(from, insert, style);
    if (stamp) stampNote(doc, blockId, stamp);
  });

  return {
    update: Y.encodeStateAsUpdate(doc, before),
    text: text.toString(),
    delta: text.toDelta(),
  };
}

/** The blocks of a doc in reading order: the page's tree, depth first. */
function blocksInOrder(doc: Y.Doc) {
  const blocks = blocksOf(doc);
  const ordered: { id: string; block: Y.Map<unknown> }[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const block = blocks.get(id);
    if (!block) return;
    ordered.push({ id, block });
    const children = block.get('sys:children');
    if (children instanceof Y.Array) {
      for (const child of children.toArray()) walk(String(child));
    }
  };
  blocks.forEach((block, id) => {
    if (block.get('sys:flavour') === 'notesgraph:page') walk(id);
  });
  return ordered;
}

/** The blocks that have a text, in reading order. */
function textBlocksInOrder(doc: Y.Doc) {
  return blocksInOrder(doc).flatMap(({ id, block }) => {
    const text = block.get('prop:text');
    return text instanceof Y.Text ? [{ id, text }] : [];
  });
}

/** Where `text` has inline code that is not a link yet, and what it says. */
function unlinkedCodeIn(text: Y.Text) {
  const spans: { start: number; length: number; code: string }[] = [];
  const chars = charsOf(text);
  for (let start = 0, end = 0; start < chars.length; start = end + 1) {
    end = start;
    while (chars[end]?.attributes.code) end++;
    const span = chars.slice(start, end);
    const taken = span.some(
      c =>
        c.embed || ['link', ...ENTITY_ATTRIBUTES].some(key => c.attributes[key])
    );
    if (!span.length || taken) continue;
    const code = span.map(c => c.char).join('');
    spans.push({ start, length: code.length, code: code.trim() });
  }
  return spans;
}

/**
 * Makes each inline code span whose whole text is a key of `urls` a link to
 * its value, keeping the span's other formatting: in every block, tables
 * included, or only in `blockId`. Code that is a link already is left as it
 * is. Stamps each note it changes. Returns how many spans each text was
 * linked in, and a null update when none was.
 */
export function linkCodeInDoc(
  binary: Uint8Array,
  urls: Map<string, string>,
  blockId: string | undefined,
  stamp: EditStamp
): { update: Uint8Array | null; linked: Map<string, number> } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const before = Y.encodeStateVector(doc);
  const blocks = blocksOf(doc);
  const block = blockId === undefined ? undefined : blocks.get(blockId);
  if (blockId !== undefined && !block) {
    throw new BadRequest(`Block ${blockId} not found.`);
  }
  const scope =
    blockId !== undefined && block
      ? [{ id: blockId, block }]
      : blocksInOrder(doc);

  const linked = new Map<string, number>();
  const notes = new Set<Y.Map<unknown>>();
  doc.transact(() => {
    for (const { id, block } of scope) {
      let changed = false;
      // A table keeps each cell's text in a property of its own.
      for (const text of block.values()) {
        if (!(text instanceof Y.Text)) continue;
        for (const { start, length, code } of unlinkedCodeIn(text)) {
          const url = urls.get(code);
          if (url === undefined) continue;
          text.format(start, length, { link: url });
          linked.set(code, (linked.get(code) ?? 0) + 1);
          changed = true;
        }
      }
      const note = changed ? noteOf(blocks, id) : undefined;
      if (note) notes.add(note);
    }
    for (const note of notes) stampIn(blocks, note, stamp);
  });
  return {
    update: linked.size ? Y.encodeStateAsUpdate(doc, before) : null,
    linked,
  };
}

/**
 * Marks the `occurrence`th `quote` in the doc (counted in reading order) as
 * the span comment `commentId` is about, the way the editor anchors a
 * comment: a `comment-<id>` attribute on the text. A quote has to sit inside
 * one block. Returns the update and the block it is in.
 */
export function anchorComment(
  binary: Uint8Array,
  docId: string,
  quote: string,
  occurrence: number | undefined,
  commentId: string
): { update: Uint8Array; blockId: string } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const before = Y.encodeStateVector(doc);
  const matches = textBlocksInOrder(doc).flatMap(({ id, text }) =>
    startsOf(plainOf(text), quote).map(start => ({ id, text, start }))
  );
  const { id, text, start } = pick(
    matches,
    quote,
    occurrence,
    `note ${docId} (a quote can't span two blocks)`
  );
  text.format(start, quote.length, { [`comment-${commentId}`]: true });
  return { update: Y.encodeStateAsUpdate(doc, before), blockId: id };
}

/**
 * Takes comment `commentId`'s anchor off the doc's text, as the editor does
 * when the comment is deleted. A null update when no text carries it.
 */
export function unanchorComment(
  binary: Uint8Array,
  commentId: string
): { update: Uint8Array | null } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const before = Y.encodeStateVector(doc);
  const key = `comment-${commentId}`;
  let found = false;
  doc.transact(() => {
    for (const { text } of textBlocksInOrder(doc)) {
      if (!charsOf(text).some(c => key in c.attributes)) continue;
      found = true;
      text.format(0, text.length, { [key]: null });
    }
  });
  return { update: found ? Y.encodeStateAsUpdate(doc, before) : null };
}

/** The parent of each block, by id. */
function parentsOf(blocks: Y.Map<Y.Map<unknown>>) {
  const parents = new Map<string, string>();
  blocks.forEach((block, id) => {
    const children = block.get('sys:children');
    if (children instanceof Y.Array) {
      for (const child of children.toArray()) parents.set(String(child), id);
    }
  });
  return parents;
}

/** What the page is made of: a note without them doesn't open. */
const FRAME_FLAVOURS = new Set([
  'notesgraph:page',
  'notesgraph:note',
  'notesgraph:surface',
]);

/**
 * Deletes the blocks `blockIds` and leaves every other block as it is. All
 * or nothing: an unknown block, the page or a note itself, or a block with
 * others nested in it that aren't listed too, and nothing is deleted, so
 * what goes is only what the caller named. Stamps the note they were in.
 */
export function deleteBlocks(
  binary: Uint8Array,
  blockIds: string[],
  stamp: EditStamp
): { update: Uint8Array } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const before = Y.encodeStateVector(doc);
  const blocks = blocksOf(doc);
  const doomed = new Set(blockIds);
  for (const id of doomed) {
    const block = blocks.get(id);
    if (!block) {
      throw new BadRequest(`Block ${id} not found; nothing was deleted.`);
    }
    const flavour = String(block.get('sys:flavour'));
    if (FRAME_FLAVOURS.has(flavour)) {
      throw new BadRequest(
        `Block ${id} is the ${flavour.split(':')[1]} that holds the text, not a block in it; nothing was deleted.`
      );
    }
    const children = block.get('sys:children');
    const nested = (
      children instanceof Y.Array ? children.toArray().map(String) : []
    ).filter(child => blocks.has(child) && !doomed.has(child));
    if (nested.length) {
      throw new BadRequest(
        `Block ${id} has blocks nested in it: ${nested.join(', ')}. Nothing was deleted; list them too to delete them with it.`
      );
    }
  }

  const note = noteOf(blocks, blockIds[0]);
  doc.transact(() => {
    blocks.forEach(block => {
      const children = block.get('sys:children');
      if (!(children instanceof Y.Array)) return;
      for (let i = children.length - 1; i >= 0; i--) {
        if (doomed.has(String(children.get(i)))) children.delete(i);
      }
    });
    for (const id of doomed) blocks.delete(id);
    if (note) stampIn(blocks, note, stamp);
  });
  return { update: Y.encodeStateAsUpdate(doc, before) };
}

/** The note block that holds `blockId`. */
function noteOf(blocks: Y.Map<Y.Map<unknown>>, blockId: string) {
  const parents = parentsOf(blocks);
  for (let id = parents.get(blockId); id; id = parents.get(id)) {
    const block = blocks.get(id);
    if (block?.get('sys:flavour') === 'notesgraph:note') return block;
  }
  return undefined;
}

/**
 * Appends the "Edited via MCP by <agent> — <time>" quote to the end of the
 * note holding `blockId`, or refreshes it when the note already ends with
 * that agent's stamp: what the native update_block_text does, for edits made
 * here in yjs.
 */
export function stampNote(doc: Y.Doc, blockId: string, stamp: EditStamp) {
  const blocks = blocksOf(doc);
  const note = noteOf(blocks, blockId);
  if (note) stampIn(blocks, note, stamp);
}

function stampIn(
  blocks: Y.Map<Y.Map<unknown>>,
  note: Y.Map<unknown>,
  stamp: EditStamp
) {
  const children = note.get('sys:children');
  if (!(children instanceof Y.Array)) return;

  const name = stamp.agent?.replace(/[\r\n]+/g, ' ').trim() || 'AI agent';
  const prefix = `Edited via MCP by ${name} — `;
  const ops: DeltaOp[] = [
    { insert: `${prefix}${stamp.now.replace('T', ' ')}` },
  ];
  for (const link of stamp.links ?? []) {
    ops.push({ insert: ' · ' });
    ops.push({ insert: link.label, attributes: { link: link.url } });
  }

  const last = blocks.get(String(children.get(children.length - 1)));
  const lastText = last?.get('prop:text');
  if (lastText instanceof Y.Text && lastText.toString().startsWith(prefix)) {
    lastText.delete(0, lastText.length);
    lastText.applyDelta(ops);
    return;
  }

  const id = nanoid(10);
  const block = new Y.Map<unknown>();
  const text = new Y.Text();
  block.set('sys:id', id);
  block.set('sys:flavour', 'notesgraph:paragraph');
  block.set('sys:version', 1);
  block.set('sys:children', new Y.Array<string>());
  block.set('prop:type', 'quote');
  block.set('prop:text', text);
  blocks.set(id, block);
  children.push([id]);
  // Formatting given to a Y.Text before it is in the doc is dropped.
  text.applyDelta(ops);
}
