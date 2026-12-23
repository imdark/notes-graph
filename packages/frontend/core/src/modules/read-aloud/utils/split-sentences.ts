/*
 * The rules for where a sentence ends are ported from OpenWhispr
 * (src/services/voice/speechChunker.ts), under its MIT licence: see
 * ../licenses/openwhispr-mit.txt.
 */
import { endsWithDateAbbreviation } from './spell-out-dates';

export interface TextRange {
  start: number;
  end: number;
}

/**
 * The longest stretch handed to the voice at once. It makes a stretch whole
 * before any of it can be heard, so this bounds the wait for the first word
 * and after a skip.
 */
const MAX_LENGTH = 220;

// "।" ends a Hindi sentence.
const TERMINATORS = new Set(['.', '!', '?', '…', '।']);
/** What can close after a sentence's last mark: `He said "stop." Then…` */
const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '»']);

/** "Dr. Smith", "J. Smith", "No. 5": the period belongs to the word. */
const ABBREVIATED = /(?:^|[\s("“])(?:Mr|Mrs|Ms|Dr|Prof|St|vs|No|[A-Z])$/;

const isSpace = (char: string | undefined) =>
  char !== undefined && /\s/.test(char);
const isLowercase = (char: string | undefined) =>
  char !== undefined &&
  char !== char.toUpperCase() &&
  char === char.toLowerCase();

/** Where the sentence that begins at `from` ends. */
function sentenceEnd(text: string, from: number): number {
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (char === '\n') return index;
    if (!TERMINATORS.has(char)) continue;
    let end = index + 1;
    while (CLOSERS.has(text[end])) end++;
    if (end < text.length && !isSpace(text[end])) continue;
    if (char === '.') {
      const before = text.slice(from, index);
      const following = text.slice(end).trimStart()[0];
      // "e.g. last week" goes on, and so do a list number ("1. Keep") and a
      // date ("Nov. 19"); a capital or nothing after it ends the sentence.
      if (
        isLowercase(following) ||
        /^\d+$/.test(before) ||
        ABBREVIATED.test(before) ||
        (endsWithDateAbbreviation(before) && /\d/.test(following ?? ''))
      ) {
        continue;
      }
    }
    return end;
  }
  return text.length;
}

/**
 * Where to cut a sentence too long to say in one go: after the last clause
 * that fits, else the last word, else mid-word.
 */
function cutLong(text: string, start: number, end: number): number {
  if (end - start <= MAX_LENGTH) return end;
  const window = text.slice(start, start + MAX_LENGTH);
  // Not so early that a scrap of a clause is said alone.
  const earliest = MAX_LENGTH / 3;
  const clause = Math.max(
    ...[...window.matchAll(/[,;:–—](?=\s)/g)].map(match => match.index + 1),
    -1
  );
  if (clause >= earliest) return start + clause;
  const word = window.lastIndexOf(' ');
  return start + (word >= earliest ? word : MAX_LENGTH);
}

/**
 * The sentences of one block's text, as ranges into it with no space at
 * either end. In order, never overlapping, and nothing but space left out.
 */
export function splitSentences(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let at = 0;
  while (at < text.length) {
    if (isSpace(text[at])) {
      at++;
      continue;
    }
    const end = cutLong(text, at, sentenceEnd(text, at));
    const trimmed = text.slice(at, end).trimEnd().length;
    ranges.push({ start: at, end: at + trimmed });
    at = end;
  }
  return ranges;
}
