/**
 * What a living answer's refresh gives the model to read, and what it takes
 * back: edits to single claims, each proven by a quote from a note.
 *
 * - An invalid reply (an unknown op, a claim or note that wasn't listed, one
 *   claim edited twice) changes nothing.
 * - Every edit quotes the notes, and the code checks the quote is there. A
 *   claim no quote contradicts stays: absence is not contradiction.
 *
 * Adapted from Hindsight's pages (github.com/hindsightai/hindsight, MIT
 * licence): the standing question and staleness from its mental models, the
 * edit rules from engine/reflect/delta_ops.py and prompts.py. Here the
 * retraction of claims whose notes are gone (reflect/retractions.py) is done
 * in code, before the model is asked.
 */

import { createHash } from 'node:crypto';

import type { AnswerClaim, ClaimEdit } from '../../core/doc/living-answer';
import { findSecret, maskSecrets } from '../copilot/mcp/secret-guard';
import { cites, plain } from '../registry/agent-memory-ops';

/** Notes read for one answer, those it cites first. */
export const MAX_SOURCES = 12;
const MAX_SOURCE_CHARS = 6_000;
const MAX_TOTAL_CHARS = 40_000;
const MAX_QUESTION = 500;
const MAX_CLAIMS_ADDED = 12;
const MAX_CLAIM = 400;
const MAX_TERMS = 6;

/** Words of a question that say nothing about what it is after. */
const STOPWORDS = new Set(
  (
    'a an and any are at be been but by can could did do does for from had ' +
    'has have how i if in into is it its like look me my now of on or our ' +
    'should so that the their them there these they this those to us was we ' +
    'were what when where which who whom whose why will with would you your'
  ).split(' ')
);

/** The words worth searching for in a question, in its order. */
export function questionTerms(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu);
  return [...new Set(words ?? [])]
    .map(word => word.replace(/['’]s$/, ''))
    .filter(word => word.length > 1 && !STOPWORDS.has(word))
    .slice(0, MAX_TERMS);
}

/**
 * The parts of a note that bear on the question, in the note's order: all of
 * a short one; of a long one, the lines naming the most `terms` with the
 * lines around them, "…" where some are left out.
 */
export function excerpt(
  markdown: string,
  terms: string[],
  max = MAX_SOURCE_CHARS
): string {
  const text = markdown.trim();
  if (text.length <= max) return text;
  const lines = text.split('\n').map(line => line.slice(0, max / 4));
  const own = lines.map(line => {
    const words = ` ${plain(line)} `;
    return terms.filter(term => words.includes(` ${plain(term)}`)).length;
  });
  const scored = lines.map((_, index) => ({
    index,
    score: own[index] * 2 + Math.max(own[index - 1] ?? 0, own[index + 1] ?? 0),
  }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const keep = new Set<number>();
  let size = 0;
  for (const { index } of scored) {
    const cost = lines[index].length + 3;
    if (size + cost > max) break;
    keep.add(index);
    size += cost;
  }
  const out: string[] = [];
  let last = -1;
  for (const index of [...keep].sort((a, b) => a - b)) {
    if (index > last + 1) out.push('…');
    out.push(lines[index]);
    last = index;
  }
  if (last < lines.length - 1) out.push('…');
  return out.join('\n');
}

export interface SourceNote {
  docId: string;
  title: string;
  markdown: string;
}

export interface AnswerInput {
  question: string;
  /** What the model reads of each note: N1 is `sources[0]`. */
  sources: { docId: string; title: string; text: string }[];
  /** Changes only when the question or what is read of the notes does. */
  hash: string;
}

/**
 * What an answer is worked out from. `notes` are ranked, those the claims
 * cite taken first; the order they are shown in is not part of the hash.
 */
export function answerInput(
  question: string,
  claims: AnswerClaim[],
  notes: SourceNote[]
): AnswerInput {
  const cited = new Set(claims.flatMap(claim => claim.cites));
  const ranked = [
    ...notes.filter(note => cited.has(note.docId)),
    ...notes.filter(note => !cited.has(note.docId)),
  ].slice(0, MAX_SOURCES);
  const terms = questionTerms(question);
  const sources: AnswerInput['sources'] = [];
  let room = MAX_TOTAL_CHARS;
  for (const { docId, title, markdown } of ranked) {
    const text = excerpt(
      maskSecrets(markdown).text,
      terms,
      Math.min(MAX_SOURCE_CHARS, room)
    );
    if (!text) continue;
    room -= text.length;
    sources.push({ docId, title: maskSecrets(title).text, text });
    if (room < 500) break;
  }
  const asked = question.slice(0, MAX_QUESTION);
  const byId = [...sources].sort((a, b) => (a.docId < b.docId ? -1 : 1));
  const hash = createHash('sha256')
    .update(JSON.stringify([asked, byId.map(s => [s.docId, s.title, s.text])]))
    .digest('base64url')
    .slice(0, 22);
  return { question: asked, sources, hash };
}

/** What the prompt reads: the question, the claims by id, the notes by id. */
export function answerContent(
  { question, sources }: AnswerInput,
  claims: AnswerClaim[],
  today: string
): string {
  const noteId = new Map(sources.map((s, i) => [s.docId, `N${i + 1}`]));
  const listed = claims.map((claim, i) => {
    const from = claim.cites.flatMap(id => noteId.get(id) ?? []);
    return `[C${i + 1}] ${maskSecrets(claim.text).text}${
      from.length ? ` (from ${from.join(', ')})` : ''
    }`;
  });
  return [
    `Today: ${today}`,
    '',
    '## Question',
    question,
    '',
    '## Claims in the answer now',
    ...(listed.length ? listed : ['(none yet)']),
    ...sources.flatMap((source, i) => [
      '',
      `## Note [N${i + 1}]: ${source.title || 'Untitled'}`,
      source.text,
    ]),
  ].join('\n');
}

export const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['append', 'replace', 'remove'] },
          target: { type: 'string' },
          text: { type: 'string' },
          sources: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                note: { type: 'string' },
                quote: { type: 'string' },
              },
              required: ['note', 'quote'],
              additionalProperties: false,
            },
          },
        },
        required: ['op', 'target', 'text', 'sources'],
        additionalProperties: false,
      },
    },
  },
  required: ['edits'],
  additionalProperties: false,
};

class InvalidReply extends Error {}

function invalid(where: string, why: string): never {
  throw new InvalidReply(`${where}: ${why}`);
}

/** The item a reply names by its place in a list: "C2" is `items[1]`. */
function named<T>(id: unknown, letter: string, items: T[]): T | undefined {
  const match = new RegExp(`^\\[?${letter}(\\d+)\\]?$`, 'i').exec(
    String(id ?? '').trim()
  );
  return match ? items[Number(match[1]) - 1] : undefined;
}

export type AnswerReply =
  /** `unproven`: edits left out since no quote in the notes backs them. */
  { edits: ClaimEdit[]; unproven: number } | { invalid: string };

/** The model's reply as edits to the claims, or why it is invalid. */
export function parseAnswerReply(
  value: unknown,
  claims: AnswerClaim[],
  { sources }: AnswerInput
): AnswerReply {
  try {
    return read(value, claims, sources);
  } catch (err) {
    if (err instanceof InvalidReply) return { invalid: err.message };
    throw err;
  }
}

function read(
  value: unknown,
  claims: AnswerClaim[],
  sources: AnswerInput['sources']
): { edits: ClaimEdit[]; unproven: number } {
  const items = (value as { edits?: unknown } | null)?.edits;
  if (!Array.isArray(items)) return invalid('edits', 'not a list');
  const edits: ClaimEdit[] = [];
  const edited = new Set<string>();
  let unproven = 0;
  let added = 0;

  items.forEach((item, i) => {
    const where = `edits[${i}]`;
    const op = item?.op;
    if (op !== 'append' && op !== 'replace' && op !== 'remove')
      return invalid(where, 'unknown op');
    const claim = op === 'append' ? null : named(item.target, 'C', claims);
    if (claim === undefined) return invalid(where, 'no such claim');
    if (claim) {
      if (edited.has(claim.blockId)) return invalid(where, 'edited twice');
      edited.add(claim.blockId);
    }
    if (!Array.isArray(item.sources)) return invalid(where, 'no sources');
    const proven = new Set<string>();
    for (const entry of item.sources) {
      const source = named(entry?.note, 'N', sources);
      if (!source) return invalid(where, 'no such note');
      // For a claim already there, the quote has to say something it doesn't.
      if (cites(String(entry.quote ?? ''), source.text, claim?.text ?? ''))
        proven.add(source.docId);
    }
    const text = String(item.text ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?:\s*[[(]N\d+(?:,\s*N\d+)*[\])])+(?=[.\s]*$)/, '');
    if (op !== 'remove' && !text) return invalid(where, 'empty text');
    if (!proven.size) {
      unproven++;
      return;
    }
    if (claim && op === 'remove') {
      edits.push({ op, blockId: claim.blockId, was: claim.text });
      return;
    }
    // Cut short, a claim could say something else, so it is left out.
    if (text.length > MAX_CLAIM || findSecret(text)) return;
    const cited = [...proven];
    if (claim) {
      const { blockId, text: was } = claim;
      edits.push({ op: 'replace', blockId, was, text, cites: cited });
    } else if (added++ < MAX_CLAIMS_ADDED) {
      edits.push({ op: 'append', text, cites: cited });
    }
  });
  return { edits, unproven };
}
