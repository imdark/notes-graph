/**
 * The rules a review quotes, checked against the "Agent rules" note. A run is
 * told (REVIEW_FINDINGS_SENTENCE in agent-rules.ts) to put the rule a finding
 * rests on under it, word for word, as `Agent rule: "..."`, and to label a
 * finding with no such rule OPINION. A model can misremember or invent a rule,
 * so a quote the note doesn't hold is relabelled when the run reports.
 */

/** Put in place of "Agent rule:" on a quote that is not in the note. */
export const NOT_A_RULE = 'OPINION (not a line in the "Agent rules" note):';

const LABEL = /^(.*?)Agent rule:(.*)$/gim;

/** Words before the label: it counts then only with a quote right after it. */
const WORDS = /[\p{L}\p{N}]{2}/u;
const QUOTE_NEXT = /^[\s*_`]*["“]/;

/** Shorter than this, a quote is found in almost any note. */
const MIN_QUOTE_CHARS = 12;

/**
 * Text as it reads: no markdown marks or escapes, straight quotes, single
 * spaces. The words, their case and their punctuation still have to match.
 */
const plain = (text: string) =>
  text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[*_`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * What a label's line may be quoting: from its first quote mark to each later
 * one, since a rule can hold quote marks itself and a note can follow the
 * quote. All of the line when it has no pair.
 */
function quotesIn(line: string): string[] {
  const text = plain(line);
  const marks = [...text.matchAll(/"/g)].map(({ index }) => index);
  if (marks.length < 2) return [text];
  return marks.slice(1).map(end => text.slice(marks[0] + 1, end).trim());
}

/** Whether an answer may quote a rule, so the note is worth reading. */
export const quotesRules = (answer: string) => answer.search(LABEL) !== -1;

/** The answer, with each quote that is in no line of `rules` relabelled. */
export function checkRuleQuotes(answer: string, rules: string): string {
  const lines = rules.split('\n').map(plain);
  return answer.replace(LABEL, (whole, before: string, rest: string) => {
    if (WORDS.test(before) && !QUOTE_NEXT.test(rest)) return whole;
    const found = quotesIn(rest).some(
      quote =>
        quote.length >= MIN_QUOTE_CHARS &&
        lines.some(line => line.includes(quote))
    );
    return found ? whole : `${before}${NOT_A_RULE}${rest}`;
  });
}
