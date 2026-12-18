/**
 * Editing by voice while dictating: "scratch that" removes the phrase just
 * said, as do "cancel that", "delete that" and "undo that" (each may end in
 * "last line"). Fixed rules on the device; nothing leaves it.
 *
 * A phrase runs back to the latest pause, sentence end, line start, session
 * start or typed edit. Text from before the session and typed text are never
 * removed by voice. The words a command removed are kept until the next
 * removal, so they can be put back.
 */
import {
  applyVocabulary,
  isHesitation,
  removeFillers,
  type VocabularyTerm,
} from './clean-dictation';
import { appendDictation } from './split-tasks';

/** How one surface turns heard words into its text. */
export interface DictationRules {
  /** BCP 47 tag the recognizer listens in. Commands act only for English. */
  lang: string;
  /** Adds finished words after the text. */
  append(text: string, words: string): string;
  /** Runs on a whole utterance before commands are looked for. Default: unchanged. */
  tidy?(utterance: string): string;
  /** Runs on the words between commands. Default: unchanged. */
  respell?(words: string): string;
}

/** What the latest command removed, until restored or replaced. */
export interface RemovedWords {
  /** The removed text, trimmed, without a trailing , ; or :. Shown in the notice. */
  words: string;
  /** Where they were removed: the length of `before`. */
  at: number;
  /** The whole text in front of them right after the removal. */
  before: string;
}

/** Dictated text, and how much of it voice may still remove. */
export interface SpokenText {
  readonly text: string;
  /** Voice never removes text before this offset: text from before the session, and typing. */
  readonly floor: number;
  /** Where each piece of dictated words was added: ascending, each >= floor and < text.length. */
  readonly pauses: readonly number[];
  readonly removed: RemovedWords | null;
}

/**
 * "scratch that", "Scratch, that", "scratch scratch that" (the chat box has
 * no stutter clean-up) and "undo that last line". Whole words only, so
 * "scratched that", "scratch the", "that's" and "I'll do that" are not
 * commands.
 */
const COMMAND =
  /(?<![\p{L}\p{N}'’])(scratch|cancel|delete|undo)(?:[\s,]+\1)*[\s,]+that(?:[\s,]+last[\s,]+line)?(?![\p{L}\p{N}'’])/giu;

/**
 * Words that, said just before "scratch that", make it ordinary speech about
 * scratching: "I need to scratch that", "don't scratch that", "you scratch
 * that". A command is said on its own, never as part of a sentence like these.
 */
const NOT_AFTER = new Set([
  'to',
  'not',
  'never',
  "don't",
  "didn't",
  "doesn't",
  "won't",
  "can't",
  'cannot',
  'do',
  'does',
  'did',
  'will',
  'would',
  'should',
  'could',
  'can',
  'may',
  'might',
  'must',
  'i',
  'you',
  'we',
  'they',
  'he',
  'she',
  'it',
  "i'll",
  "you'll",
  "we'll",
  "they'll",
  "he'll",
  "she'll",
  "i'd",
  "you'd",
  "we'd",
  "let's",
]);

/**
 * Words that, said right after "scratch that", make it ordinary speech:
 * "scratch that itch", "scratch that off the list", "scratch that out". Any
 * other word after it is taken as the speaker carrying on ("scratch that buy
 * eggs").
 */
const NOT_BEFORE = new Set([
  'itch',
  'itches',
  'itchy',
  'off',
  'out',
  'from',
  'away',
  'up',
  'down',
  'on',
  'onto',
  'in',
  'into',
  'of',
]);

const same = (words: string) => words;
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);
const wordKey = (word: string) => word.toLowerCase().replace(/’/g, "'");

/** Whether commands act for this recognizer language: English only. */
export function spokenCommandsOn(lang: string): boolean {
  return /^en(?:-|$)/i.test(lang);
}

export function spokenText(text = ''): SpokenText {
  return { text, floor: text.length, pauses: [], removed: null };
}

/** A new mic session: what is there now is no longer the voice's to remove. */
export function startSession(state: SpokenText): SpokenText {
  if (state.floor === state.text.length && state.pauses.length === 0) {
    return state;
  }
  return { ...state, floor: state.text.length, pauses: [] };
}

/** The user edited the text: all of it is theirs now. */
export function typeText(state: SpokenText, text: string): SpokenText {
  if (text === state.text) return state;
  return { text, floor: text.length, pauses: [], removed: state.removed };
}

/** Applies a finished utterance: its words are added, its commands act. */
export function hear(
  state: SpokenText,
  utterance: string,
  rules: DictationRules
): SpokenText {
  return apply(state, utterance, rules, true);
}

/**
 * The text with the live words applied, nothing kept. A command with nothing
 * after it waits for `final`: the speaker may still be saying "…itch".
 */
export function previewText(
  state: SpokenText,
  partial: string,
  rules: DictationRules,
  { final = false }: { final?: boolean } = {}
): string {
  if (!partial) return state.text;
  return apply(state, partial, rules, final).text;
}

/** What the live line shows: the words tidied and respelled, commands as said. */
export function heardText(partial: string, rules: DictationRules): string {
  const respell = rules.respell ?? same;
  const words = (rules.tidy ?? same)(partial);
  if (!spokenCommandsOn(rules.lang)) return respell(words);
  let out = '';
  let at = 0;
  for (const match of words.matchAll(COMMAND)) {
    out += respell(words.slice(at, match.index)) + match[0];
    at = match.index + match[0].length;
  }
  return out + respell(words.slice(at));
}

/**
 * Puts the latest removed words back where they were, or at the end when the
 * text in front of them has changed since.
 */
export function restoreRemoved(state: SpokenText): SpokenText {
  const removed = state.removed;
  if (!removed) return state;
  const { text, floor } = state;
  const at =
    text.slice(0, removed.at) === removed.before ? removed.at : text.length;
  const head = text.slice(0, at);
  const tail = text.slice(at);
  const lead = head && !/\s$/.test(head) ? ' ' : '';
  const trail =
    !tail.trim() || /^\s/.test(tail) ? '' : head.endsWith('\n') ? '\n' : ' ';
  const inserted = lead + removed.words + trail;
  const next = head + inserted + tail;
  const pauses = state.pauses.map(p => (p >= at ? p + inserted.length : p));
  if (at >= floor) pauses.push(at);
  return {
    text: next,
    floor: floor > at ? floor + inserted.length : floor,
    pauses: ordered(pauses, next.length),
    removed: null,
  };
}

/**
 * Capture and the Dictate tasks sheet: fillers dropped and the workspace's own
 * spellings kept, as cleanDictation does, then added by appendDictation.
 */
export function noteDictationRules(
  lang: string,
  vocabulary: readonly VocabularyTerm[]
): DictationRules {
  return {
    lang,
    append: appendDictation,
    tidy: removeFillers,
    respell: words => applyVocabulary(words, vocabulary),
  };
}

function apply(
  state: SpokenText,
  utterance: string,
  rules: DictationRules,
  final: boolean
): SpokenText {
  const tidied = (rules.tidy ?? same)(utterance);
  if (!spokenCommandsOn(rules.lang)) {
    return addWords(state, tidied, rules, false);
  }
  // The same test as removeFillers' capitalizeSentences: only recognizers
  // that capitalize at all get a capital after a removal.
  const capitalizes = /^\P{L}*\p{Lu}/u.test(utterance);
  const [joined, words] = joinSplitVerb(state, tidied, final);
  const items = splitCommands(words, final);

  let s = joined;
  for (const [i, item] of items.entries()) {
    if (item === COMMAND_RUN) {
      s = removePhrase(s);
      continue;
    }
    const afterCommand = items[i - 1] === COMMAND_RUN;
    let piece = afterCommand ? dropLead(item) : item;
    // "uh, scratch that": a hesitation alone before a command is not a phrase
    // for it to remove.
    if (items[i + 1] === COMMAND_RUN && onlyGlue(piece)) piece = '';
    s = addWords(s, piece, rules, afterCommand && capitalizes);
  }
  return s;
}

/** Marks a run of commands said together in `splitCommands`' result. */
const COMMAND_RUN = Symbol('command run');

/**
 * The utterance as word pieces and runs of commands, in order. Commands with
 * only punctuation or hesitations between them are one run ("Cancel that.
 * Undo that last line."), and a run removes one phrase.
 */
function splitCommands(
  utterance: string,
  final: boolean
): Array<string | typeof COMMAND_RUN> {
  const items: Array<string | typeof COMMAND_RUN> = [];
  let at = 0;
  for (const command of actingCommands(utterance, final)) {
    const gap = utterance.slice(at, command.start);
    if (items.at(-1) !== COMMAND_RUN || !onlyGlue(gap)) {
      items.push(gap, COMMAND_RUN);
    }
    at = command.end;
  }
  items.push(utterance.slice(at));
  return items;
}

/** Nothing but punctuation and hesitations ("uh", "um"). */
function onlyGlue(text: string): boolean {
  return text
    .split(/[\s,.;:!?]+/)
    .filter(Boolean)
    .every(isHesitation);
}

function actingCommands(utterance: string, final: boolean) {
  const found: { start: number; end: number }[] = [];
  for (const match of utterance.matchAll(COMMAND)) {
    const start = match.index;
    const end = start + match[0].length;
    const verb = match[1].toLowerCase();
    if (
      verbFits(verb, utterance.slice(0, start)) &&
      endFits(verb, utterance.slice(end), final)
    ) {
      found.push({ start, end });
    }
  }
  return found;
}

/**
 * Whether what comes before a command verb lets it act. "cancel / delete /
 * undo that" are ordinary wording inside a sentence ("Can you undo that?"),
 * so they act only as a sentence of their own.
 */
function verbFits(verb: string, before: string): boolean {
  if (verb === 'scratch') {
    const last = /([\p{L}\p{N}'’]+)\s*$/u.exec(before)?.[1];
    return !last || !NOT_AFTER.has(wordKey(last));
  }
  const lead = before.trimEnd();
  return !lead || /[.?!,;:]$/.test(lead);
}

/** Whether what comes after a command lets it act. */
function endFits(verb: string, after: string, final: boolean): boolean {
  if (!after.trim()) return final;
  if (verb === 'scratch') {
    const next = /^\s+([\p{L}\p{N}'’]+)/u.exec(after)?.[1];
    return !next || !NOT_BEFORE.has(wordKey(next));
  }
  // "cancel that meeting", "delete that branch": a pause or a sentence end
  // has to follow.
  return /^\s*[.?!]/.test(after);
}

/**
 * "scratch" ‖ "that": a verb the last utterance ended on joins a "that" this
 * one starts with, when together they make a command.
 */
function joinSplitVerb(
  state: SpokenText,
  utterance: string,
  final: boolean
): [SpokenText, string] {
  const unchanged: [SpokenText, string] = [state, utterance];
  if (!/^[^\p{L}\p{N}]*that(?![\p{L}\p{N}'’])/iu.test(utterance)) {
    return unchanged;
  }
  const from = Math.max(state.floor, state.pauses.at(-1) ?? 0);
  const stretch = state.text.slice(from);
  // A recognizer that punctuates may close the utterance on the verb: "Scratch."
  const verb = /(?<![\p{L}\p{N}'’])(scratch|cancel|delete|undo)[\s,.]*$/iu.exec(
    stretch
  );
  if (!verb || !verbFits(verb[1].toLowerCase(), stretch.slice(0, verb.index))) {
    return unchanged;
  }
  const candidate = `${verb[1]} ${utterance.replace(/^[^\p{L}\p{N}]+/u, '')}`;
  if (actingCommands(candidate, final)[0]?.start !== 0) return unchanged;
  const text = state.text.slice(0, from + verb.index).replace(/[ \t]+$/, '');
  return [
    {
      ...state,
      text,
      floor: Math.min(state.floor, text.length),
      pauses: state.pauses.filter(p => p < text.length),
    },
    candidate,
  ];
}

/** What follows a command: its punctuation and hesitations go. */
function dropLead(words: string): string {
  let rest = words;
  for (;;) {
    rest = rest.replace(/^[\s,;:.!?]+/, '');
    const first = /^[\p{L}\p{N}'’]+/u.exec(rest)?.[0];
    if (!first || !isHesitation(first)) return rest;
    rest = rest.slice(first.length);
  }
}

function startsSentence({ text, floor }: SpokenText): boolean {
  return (
    !text.slice(floor).trim() || /[.?!]\s*$/.test(text) || text.endsWith('\n')
  );
}

function addWords(
  state: SpokenText,
  piece: string,
  rules: DictationRules,
  capitalize: boolean
): SpokenText {
  if (!hasWords(piece)) return state;
  const words =
    capitalize && startsSentence(state)
      ? piece.replace(
          /^(\s*)(\p{Ll})/u,
          (_m, space: string, c: string) => space + c.toUpperCase()
        )
      : piece;
  const text = rules.append(state.text, (rules.respell ?? same)(words));
  if (text === state.text) return state;
  // Where the new words start, even when append rewrote the end of the text
  // ("next" ‖ "task" becoming a line break).
  let p = 0;
  while (p < text.length && text[p] === state.text[p]) p++;
  return {
    ...state,
    text,
    floor: Math.min(state.floor, p),
    pauses: ordered([...state.pauses.filter(q => q <= p), p], text.length),
  };
}

/** Removes the last dictated phrase, if voice may remove anything. */
function removePhrase(state: SpokenText): SpokenText {
  const { text, floor } = state;
  const starts = new Set([floor, ...state.pauses]);
  for (const match of text.matchAll(/\n|[.?!]+\s+/g)) {
    starts.add(match.index + match[0].length);
  }
  const from = [...starts]
    .filter(b => b >= floor && b < text.length)
    .sort((a, b) => b - a)
    .find(b => hasWords(text.slice(b)));
  if (from === undefined) return state;

  let kept = text.slice(0, from).replace(/[ \t]+$/, '');
  while (kept.length > floor && /[,;:]$/.test(kept)) kept = kept.slice(0, -1);
  return {
    text: kept,
    floor: Math.min(floor, kept.length),
    pauses: state.pauses.filter(p => p < kept.length),
    removed: {
      words: text
        .slice(from)
        .trim()
        .replace(/[,;:]+$/, ''),
      at: kept.length,
      before: kept,
    },
  };
}

function ordered(offsets: number[], length: number): number[] {
  return [...new Set(offsets)].filter(p => p < length).sort((a, b) => a - b);
}
