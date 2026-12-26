/*
 * Based on toSpeakableText in OpenWhispr (src/services/voice/speechChunker.ts),
 * under its MIT licence: see ../licenses/openwhispr-mit.txt. Theirs takes
 * Markdown; this takes a block's own text, where links and lists are already
 * formatting rather than characters.
 */
import { spellOutDates } from './spell-out-dates';

/** A web address, without the punctuation of the sentence around it. */
const ADDRESS = /(?:\b[a-z][a-z\d+.-]*:\/\/|\bwww\.)\S*[^\s.,;:!?'"”’)\]]/gi;

/** Emoji, and the invisible characters that join or restyle them. */
const EMOJI =
  /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u{fe0f}|\u{200d}|\u{20e3}/gu;

/**
 * A sentence as it should be said: no web addresses or emoji, dates in full.
 * Empty when nothing in it can be said.
 */
export function speakableText(text: string): string {
  const spoken = spellOutDates(
    text
      .replace(ADDRESS, ' ')
      // © ® and ™ count as pictographs, and are as silent.
      .replace(EMOJI, ' ')
      // Brackets an address was the only thing in.
      .replace(/\(\s*\)|\[\s*\]|<\s*>/g, ' ')
      // "Settings → Profile" is read as a pause between the two.
      .replace(/\s*(?:→|⟶|➔|⇒|->|=>)\s*/g, ', ')
      .replace(/[`*_~|]+/g, match => (match === '_' ? ' ' : ''))
      .replace(/\s+/g, ' ')
      .replace(/ (?=[.,;:!?)])/g, '')
      .trim()
  );
  return /[\p{L}\p{N}]/u.test(spoken) ? spoken : '';
}
