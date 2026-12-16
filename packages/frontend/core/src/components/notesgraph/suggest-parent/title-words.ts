// Word characters in any script. \p{M} keeps decomposed accents (u + U+0308)
// inside their word, so "übersicht" never splits into "ber" + "sicht".
const WORD_CHAR = String.raw`\p{L}\p{M}\p{N}`;
const NON_WORD_RUN = new RegExp(`[^${WORD_CHAR}]+`, 'u');

export const normalizeTitle = (title: string) =>
  title.trim().toLowerCase().replace(/\s+/g, ' ');

/** Levenshtein edit distance, capped implicitly by the short titles we compare. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/** Drop a plural "s" so "networks" and "network" compare equal. */
function singularize(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss')
    ? word.slice(0, -1)
    : word;
}

/** Words of a normalized title, singularized — the unit fuzzy matching aligns on. */
export function titleTokens(normalized: string): string[] {
  return normalized.split(NON_WORD_RUN).filter(Boolean).map(singularize);
}

/** Two words are "the same word with a typo" — exact for short words, else ~1 edit per 3 chars. */
function tokensClose(a: string, b: string): boolean {
  if (a === b) return true;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 3) return false; // short words must match exactly
  return editDistance(a, b) <= Math.max(1, Math.floor(maxLen * 0.34));
}

/**
 * Whether two titles are near-duplicates — the same words (in any order, allowing
 * plural/singular) with at most a small typo per word. Conservative on purpose:
 * combine is a destructive-ish offer, so it requires the same word count and a
 * per-word match rather than a loose bag-of-words overlap. Handles the motivating
 * case "Anelizing network" ~ "analyzing networks".
 */
export function titlesAreNearDuplicate(
  aTokens: string[],
  bTokens: string[]
): boolean {
  if (aTokens.length === 0 || aTokens.length !== bTokens.length) return false;
  const remaining = [...bTokens];
  for (const token of aTokens) {
    const idx = remaining.findIndex(other => tokensClose(token, other));
    if (idx === -1) return false;
    remaining.splice(idx, 1);
  }
  return true;
}

// prettier-ignore
const TOPIC_STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'all', 'also', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being',
  'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do',
  'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further',
  'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'him', 'his',
  'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'like', 'make',
  'me', 'more', 'most', 'my', 'need', 'no', 'nor', 'not', 'now', 'of', 'off',
  'on', 'once', 'only', 'or', 'other', 'our', 'out', 'over', 'own', 'same',
  'she', 'should', 'so', 'some', 'still', 'such', 'than', 'that', 'the',
  'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'to', 'todo', 'too', 'under', 'until', 'untitled', 'up', 'us',
  'use', 'used', 'using', 'very', 'was', 'we', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you',
  'your',
]);

const WORD = new RegExp(String.raw`\p{L}[${WORD_CHAR}'’-]*`, 'gu');

const tokenizeWords = (text: string) => text.match(WORD) ?? [];

const isCapitalized = (word: string) => /^\p{Lu}/u.test(word);

/**
 * Heuristic topic extraction from a note's title + indexed body text. Favors
 * capitalized phrases (named things), title words, and recurring terms —
 * cheap, deterministic, and index-backed, so it works offline and on mobile
 * without any model. Candidates whose normalized form fails `isAvailable`
 * (e.g. a doc with that title already exists) are dropped: an existing doc is
 * the parent-suggestion flow's job, a topic is by definition a *new* node.
 */
export function extractTopics(
  title: string,
  body: string,
  isAvailable: (normalized: string) => boolean,
  limit: number
): string[] {
  const scores = new Map<string, { display: string; score: number }>();
  const bump = (display: string, amount: number) => {
    const key = normalizeTitle(display);
    if (key.length < 3 || TOPIC_STOPWORDS.has(key)) return;
    const entry = scores.get(key);
    if (entry) entry.score += amount;
    else scores.set(key, { display, score: amount });
  };

  // Title words are the strongest signal of what the note is "about".
  for (const word of tokenizeWords(title)) {
    if (word.length < 3 || TOPIC_STOPWORDS.has(word.toLowerCase())) continue;
    bump(word[0].toUpperCase() + word.slice(1), 2.5);
  }

  const text = body.slice(0, 4000);
  const unigramCounts = new Map<string, string>();
  const unigramFreq = new Map<string, number>();

  // Split on sentence-ish boundaries so capitalized runs can't span them.
  for (const segment of text.split(/[.!?;:,\n\r()[\]{}"“”|]+/)) {
    const words = tokenizeWords(segment);

    // Capitalized runs read as proper nouns / named topics. A lone
    // capitalized word opening a segment is usually just sentence case, so
    // it doesn't count (recurring ones are caught by the frequency pass).
    let run: string[] = [];
    let runStart = 0;
    const flushRun = (endIndex: number) => {
      if (run.length === 0) return;
      if (run.length > 1 && run.length <= 4) {
        bump(run.join(' '), 3);
      } else if (
        run.length === 1 &&
        run[0].length >= 3 &&
        !(runStart === 0 && endIndex === 1)
      ) {
        bump(run[0], 2);
      }
      run = [];
    };
    for (let i = 0; i < words.length; i++) {
      if (isCapitalized(words[i])) {
        if (run.length === 0) runStart = i;
        run.push(words[i]);
      } else {
        flushRun(i);
      }
    }
    flushRun(words.length);

    // Recurring plain terms (counted across the whole body below).
    for (const word of words) {
      const lower = word.toLowerCase();
      if (word.length < 4 || TOPIC_STOPWORDS.has(lower)) continue;
      unigramFreq.set(lower, (unigramFreq.get(lower) ?? 0) + 1);
      if (!unigramCounts.has(lower)) {
        unigramCounts.set(lower, word[0].toUpperCase() + word.slice(1));
      }
    }
  }

  for (const [lower, count] of unigramFreq) {
    if (count >= 3) {
      const display = unigramCounts.get(lower);
      if (display) bump(display, count * 0.5);
    }
  }

  const fullTitle = normalizeTitle(title);
  const ranked = Array.from(scores.entries())
    // score < 2 is a single weak signal — not enough to suggest on
    .filter(
      ([key, entry]) =>
        entry.score >= 2 && key !== fullTitle && isAvailable(key)
    )
    .sort((a, b) => b[1].score - a[1].score);

  // Suppress overlapping candidates ("VXLAN" vs "VXLAN MTU") — keep the
  // higher-scoring one.
  const picked: string[] = [];
  const out: string[] = [];
  for (const [key, entry] of ranked) {
    if (out.length >= limit) break;
    const words = ` ${key} `;
    if (
      picked.some(p => words.includes(` ${p} `) || ` ${p} `.includes(words))
    ) {
      continue;
    }
    picked.push(key);
    out.push(entry.display);
  }
  return out;
}
