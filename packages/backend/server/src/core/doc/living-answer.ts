import { nanoid } from 'nanoid';
import * as Y from 'yjs';

/**
 * A living answer note: its first line is a standing question tagged
 * #living-answer ("What are my open commitments to Flora? #living-answer"),
 * and its "Answer" section holds the answer, one claim per bullet, each
 * ending in links to the notes it comes from. This reads that section and
 * edits it one block at a time, so nothing else in the note is touched. What
 * the answer should say is worked out in plugins/living-answers.
 */

export const LIVING_ANSWER_TAG = 'living-answer';
const ANSWER_HEADING = 'Answer';
const DELETED_FLAG = '$$DELETED';

/** The tag as the block index reads it: at the start or after a space. */
const TAG = new RegExp(
  `(^|\\s)#${LIVING_ANSWER_TAG}(?![\\p{L}\\p{N}_:-])`,
  'iu'
);
const QUESTION_MARK = /[?？؟]/;
const HEADING_TYPES = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const DOC_LINK = /\/workspace\/[^/\s]+\/([\w-]+)/;

export interface AnswerClaim {
  blockId: string;
  /** The claim's words, without its citations. */
  text: string;
  /** The notes it cites. */
  cites: string[];
}

export interface LivingAnswer {
  /** The first line, without the tag. */
  question: string;
  /** The answer's bullets that cite a note. Others are the person's own. */
  claims: AnswerClaim[];
}

export type ClaimEdit =
  | { op: 'append'; text: string; cites: string[] }
  /** `was` is the claim as it was read; one changed since is left alone. */
  | {
      op: 'replace';
      blockId: string;
      was: string;
      text: string;
      cites: string[];
    }
  | { op: 'remove'; blockId: string; was: string };

/** What the last refresh of a note read, kept in the doc's properties. */
export interface LivingAnswerState {
  /** A hash of the question and the notes read. */
  inputHash: string;
  /** Replies in a row for that input that could not be used. */
  failures: number;
}

type Block = Y.Map<unknown>;

interface DeltaOp {
  insert: string | object;
  attributes?: {
    link?: unknown;
    reference?: { type?: string; pageId?: unknown } | null;
  };
}

const lengthOf = (op: DeltaOp) =>
  typeof op.insert === 'string' ? op.insert.length : 1;

/** The note a piece of text links to, or null. */
function citedDoc(op: DeltaOp): string | null {
  const pageId = op.attributes?.reference?.pageId;
  if (typeof pageId === 'string') return pageId;
  const link = op.attributes?.link;
  return typeof link === 'string' ? (DOC_LINK.exec(link)?.[1] ?? null) : null;
}

const textOf = (block: Block | undefined) => {
  const text = block?.get('prop:text');
  return text instanceof Y.Text ? text : null;
};

const isHeading = (block: Block | undefined) =>
  block?.get('sys:flavour') === 'notesgraph:paragraph' &&
  HEADING_TYPES.has(String(block.get('prop:type')));

function claimOf(
  blockId: string,
  block: Block | undefined
): AnswerClaim | null {
  const text = textOf(block);
  if (!text || block?.get('sys:flavour') !== 'notesgraph:list') return null;
  const cites = new Set<string>();
  let words = '';
  for (const op of text.toDelta() as DeltaOp[]) {
    const cited = citedDoc(op);
    if (cited) cites.add(cited);
    else if (typeof op.insert === 'string') words += op.insert;
  }
  if (!cites.size) return null;
  return {
    blockId,
    text: words.replace(/\s+/g, ' ').trim(),
    cites: [...cites],
  };
}

interface Section {
  blocks: Y.Map<Block>;
  /** The blocks at the note's top level. */
  children: Y.Array<string>;
  question: string;
  questionAt: number;
  /** Where the "Answer" heading is; -1 when there is none yet. */
  headingAt: number;
  /** One past the answer's last block. */
  end: number;
}

/** Finds the question and the answer's section, or null for another note. */
function sectionOf(doc: Y.Doc): Section | null {
  const blocks = doc.getMap<Block>('blocks');
  let page: Block | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:page') page = block;
  });
  const top = page?.get('sys:children');
  if (!(top instanceof Y.Array)) return null;
  const note = (top.toArray() as string[])
    .map(id => blocks.get(id))
    .find(block => block?.get('sys:flavour') === 'notesgraph:note');
  const children = note?.get('sys:children');
  if (!(children instanceof Y.Array)) return null;

  const ids = children.toArray() as string[];
  const line = (i: number) => textOf(blocks.get(ids[i]))?.toString().trim();
  const questionAt = ids.findIndex((_, i) => line(i));
  const first = questionAt < 0 ? '' : (line(questionAt) ?? '');
  if (!TAG.test(first) || !QUESTION_MARK.test(first)) return null;

  const headingAt = ids.findIndex(
    (id, i) =>
      i > questionAt &&
      isHeading(blocks.get(id)) &&
      line(i)?.toLowerCase() === ANSWER_HEADING.toLowerCase()
  );
  let end = headingAt < 0 ? questionAt + 1 : headingAt + 1;
  if (headingAt >= 0) {
    while (end < ids.length && !isHeading(blocks.get(ids[end]))) end++;
  }
  return {
    blocks,
    children: children as Y.Array<string>,
    question: first.replace(TAG, ' ').replace(/\s+/g, ' ').trim(),
    questionAt,
    headingAt,
    end,
  };
}

function claimsOf({ blocks, children, headingAt, end }: Section) {
  if (headingAt < 0) return [];
  return children
    .toArray()
    .slice(headingAt + 1, end)
    .flatMap(id => claimOf(id, blocks.get(id)) ?? []);
}

function load(binary: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  return doc;
}

/** The note's question and claims, or null when it isn't a living answer. */
export function readLivingAnswer(binary: Uint8Array): LivingAnswer | null {
  const section = sectionOf(load(binary));
  return section
    ? { question: section.question, claims: claimsOf(section) }
    : null;
}

/** Runs `edit` on the note's section and returns only what it changed. */
function editSection(
  binary: Uint8Array,
  edit: (doc: Y.Doc, section: Section) => number
): { update: Uint8Array | null; changed: number } {
  const doc = load(binary);
  const before = Y.encodeStateVector(doc);
  const section = sectionOf(doc);
  if (!section) return { update: null, changed: 0 };
  const changed = doc.transact(() => edit(doc, section));
  return {
    update: changed ? Y.encodeStateAsUpdate(doc, before) : null,
    changed,
  };
}

/** Takes a claim out. What a person nested under it moves up in its place. */
function removeBlock({ blocks, children }: Section, blockId: string) {
  const at = children.toArray().indexOf(blockId);
  if (at < 0) return;
  const nested = blocks.get(blockId)?.get('sys:children');
  const kids = nested instanceof Y.Array ? (nested.toArray() as string[]) : [];
  children.delete(at, 1);
  if (kids.length) children.insert(at, kids);
  blocks.delete(blockId);
}

/** Fills a text already in the doc: formatting set before that is dropped. */
function writeClaim(text: Y.Text, words: string, cites: string[]) {
  if (text.length) text.delete(0, text.length);
  text.applyDelta([
    { insert: words },
    ...cites.flatMap(pageId => [
      { insert: ' ' },
      {
        insert: ' ',
        attributes: { reference: { type: 'LinkedPage', pageId } },
      },
    ]),
  ]);
}

function addBlock(blocks: Y.Map<Block>, props: Record<string, unknown>) {
  const id = nanoid(10);
  const block = new Y.Map<unknown>();
  const text = new Y.Text();
  block.set('sys:id', id);
  block.set('sys:version', 1);
  block.set('sys:children', new Y.Array<string>());
  for (const [key, value] of Object.entries(props)) block.set(key, value);
  block.set('prop:text', text);
  block.set('prop:collapsed', false);
  blocks.set(id, block);
  return { id, text };
}

/**
 * Removes the claims whose cited notes are all gone, and the links to gone
 * notes from claims that cite others too.
 */
export function dropDeadCitations(
  binary: Uint8Array,
  isLive: (docId: string) => boolean
) {
  let removed = 0;
  const result = editSection(binary, (_doc, section) => {
    let changed = 0;
    for (const claim of claimsOf(section)) {
      if (claim.cites.every(isLive)) continue;
      changed++;
      if (!claim.cites.some(isLive)) {
        removeBlock(section, claim.blockId);
        removed++;
        continue;
      }
      const text = textOf(section.blocks.get(claim.blockId));
      if (!text) continue;
      const ops = text.toDelta() as DeltaOp[];
      let at = text.length;
      for (const op of ops.reverse()) {
        at -= lengthOf(op);
        const cited = citedDoc(op);
        if (cited && !isLive(cited)) text.delete(at, lengthOf(op));
      }
    }
    return changed;
  });
  return { ...result, removed };
}

/**
 * Applies `edits` to the claims, each to its own block. A claim edited or
 * deleted by someone since it was read is left as it is, and a claim the
 * answer already has is not added again. The "Answer" heading is added under
 * the question when the first claim is.
 */
export function editClaims(binary: Uint8Array, edits: ClaimEdit[]) {
  const applied = { append: 0, replace: 0, remove: 0 };
  const result = editSection(binary, (doc, section) => {
    const { blocks, children } = section;
    const claims = new Map(claimsOf(section).map(c => [c.blockId, c]));
    const fresh: Extract<ClaimEdit, { op: 'append' }>[] = [];
    for (const edit of edits) {
      if (edit.op === 'append') {
        const same = [...claims.values(), ...fresh].some(
          claim => claim.text.toLowerCase() === edit.text.toLowerCase()
        );
        if (!same) fresh.push(edit);
        continue;
      }
      const claim = claims.get(edit.blockId);
      if (claim?.text !== edit.was) continue;
      if (edit.op === 'remove') {
        removeBlock(section, edit.blockId);
      } else {
        const text = textOf(blocks.get(edit.blockId));
        if (!text) continue;
        writeClaim(text, edit.text, edit.cites);
      }
      applied[edit.op]++;
    }
    if (fresh.length) {
      // Removing claims has moved the section's end.
      const now = sectionOf(doc) ?? section;
      const added: string[] = [];
      if (now.headingAt < 0) {
        const heading = addBlock(blocks, {
          'sys:flavour': 'notesgraph:paragraph',
          'prop:type': 'h2',
        });
        heading.text.insert(0, ANSWER_HEADING);
        added.push(heading.id);
      }
      for (const claim of fresh) {
        const bullet = addBlock(blocks, {
          'sys:flavour': 'notesgraph:list',
          'prop:type': 'bulleted',
          'prop:checked': false,
          'prop:order': null,
        });
        writeClaim(bullet.text, claim.text, claim.cites);
        added.push(bullet.id);
      }
      // After the last claim, above whatever a person wrote below it.
      const last = claimsOf(now).at(-1)?.blockId;
      const at = last
        ? children.toArray().indexOf(last)
        : Math.max(now.headingAt, now.questionAt);
      children.insert(at + 1, added);
      applied.append = fresh.length;
    }
    return applied.append + applied.replace + applied.remove;
  });
  return { ...result, applied };
}

/** A doc's `livingAnswer` property, or null. */
export function livingAnswerState(
  properties: Uint8Array | null,
  docId: string
): LivingAnswerState | null {
  if (!properties?.byteLength) return null;
  const row = load(properties).getMap(docId);
  if (row.get(DELETED_FLAG) === true) return null;
  const state = row.get('livingAnswer') as Partial<LivingAnswerState> | null;
  return typeof state?.inputHash === 'string'
    ? { inputHash: state.inputHash, failures: Number(state.failures) || 0 }
    : null;
}

/** The update to the doc-properties table that sets `livingAnswer`. */
export function livingAnswerStateUpdate(
  properties: Uint8Array | null,
  docId: string,
  state: LivingAnswerState
): Uint8Array {
  const table = new Y.Doc();
  if (properties?.byteLength) Y.applyUpdate(table, properties);
  const before = Y.encodeStateVector(table);
  const row = table.getMap(docId);
  table.transact(() => {
    if (row.get('id') !== docId) row.set('id', docId);
    row.set('livingAnswer', { ...state });
  });
  return Y.encodeStateAsUpdate(table, before);
}
