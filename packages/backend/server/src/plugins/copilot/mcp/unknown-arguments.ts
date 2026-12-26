/**
 * Arguments a tool's inputSchema doesn't list. zod's plain z.object drops
 * them without a word, so a misspelled optional argument (`targt` for
 * `target`) would run the call as if it was never passed. Kept apart from
 * the provider so the rule can be tested alone.
 */

/**
 * Edits between two names: an insert, a delete, a change or two letters
 * swapped each count one (optimal string alignment).
 */
function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

/** Case and underscores aside, so `docID` and `doc_id` find `docId`. */
const loose = (name: string) => name.toLowerCase().replace(/_/g, '');

/** The valid name `key` most likely meant, when one is close enough. */
export function nearestName(key: string, valid: string[]): string | null {
  const limit = Math.max(1, Math.floor(loose(key).length / 3));
  let best: { name: string; distance: number } | null = null;
  for (const name of valid) {
    const distance = editDistance(loose(key), loose(name));
    if (distance <= limit && (!best || distance < best.distance)) {
      best = { name, distance };
    }
  }
  return best?.name ?? null;
}

/** A key the caller sent, as the one-line error shows it. */
const shown = (key: string) =>
  `'${key.replace(/\s+/g, ' ').slice(0, 60)}${key.length > 60 ? '…' : ''}'`;

/**
 * Why a call's arguments can't be taken, on one line, when it passes a key
 * `inputSchema` doesn't list; null when every key is listed, or when the
 * schema lists none to check against.
 */
export function unknownArgumentsError(
  args: unknown,
  inputSchema: Record<string, unknown>
): string | null {
  const properties = inputSchema.properties;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  if (!properties || typeof properties !== 'object') return null;

  const valid = Object.keys(properties);
  const unknown = Object.keys(args).filter(key => !valid.includes(key));
  if (!unknown.length) return null;

  const guesses = unknown
    .map(key => ({ key, guess: nearestName(key, valid) }))
    .filter(({ guess }) => guess);
  const hint =
    unknown.length === 1
      ? guesses.map(({ guess }) => `did you mean ${guess}?`)
      : guesses.length
        ? [
            `did you mean ${guesses.map(({ key, guess }) => `${guess} for ${shown(key)}`).join(', ')}?`,
          ]
        : [];
  const detail = [
    valid.length
      ? `valid: ${valid.join(', ')}`
      : 'this tool takes no arguments',
    ...hint,
  ].join('; ');
  const names = unknown.map(shown).join(', ');
  return `unknown argument${unknown.length > 1 ? 's' : ''} ${names} (${detail})`;
}
