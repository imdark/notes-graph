import type { VocabularyTerm } from './clean-dictation';

/**
 * What people say to a dictation rather than for it. The recognizer has heard
 * "undo that last line" as "undo the flashlight".
 */
const COMMANDS = [
  'next task',
  'cancel that',
  'scratch that',
  'undo that last line',
];

/** The longest list tried: 437 phrases left ordinary speech as it was. */
const LIMIT = 400;

/** Short terms ("PR", "IT") sound like too many ordinary words to listen for. */
const MIN_LETTERS = 4;

const capitalized = (phrase: string) =>
  phrase.charAt(0).toUpperCase() + phrase.slice(1);

/**
 * Phrases for a recognizer to expect while it listens: the spoken commands
 * and the words the user's notes spell their own way. cleanDictation repairs
 * spellings afterwards; this gives it something closer to repair.
 *
 * The recognizer matches letter case and writes capitals after a pause, so
 * commands are listed both ways. It only spells English.
 */
export function dictationHotwords(
  vocabulary: readonly VocabularyTerm[] = []
): string[] {
  const terms = vocabulary
    .map(({ term }) => term)
    .filter(
      term =>
        /^[a-z'-]+$/i.test(term) &&
        term.replace(/[^a-z]/gi, '').length >= MIN_LETTERS
    );
  return [
    ...COMMANDS.flatMap(command => [command, capitalized(command)]),
    ...terms,
  ].slice(0, LIMIT);
}
