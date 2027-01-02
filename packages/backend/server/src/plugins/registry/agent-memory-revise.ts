/**
 * New facts judged against the facts already in an "Agent memory" subject
 * note, so a note keeps one current value per thing instead of every value
 * it was ever told. A model says what each new fact does to each existing
 * one (repeats, changes, ends); the code decides which value is current by
 * the facts' "as of" dates, since facts don't arrive in the order they were
 * stated (an import or a backfill brings old ones late).
 *
 * - repeats: the fact is counted, "(as of 2026-12-26, seen 2 times)".
 * - changes: the later-stated value is current; the other becomes a dated
 *   earlier value under it, "  - earlier: Cosmo is 6 (as of 2025-09-01)",
 *   up to three. An older change never overwrites a newer value.
 * - ends: the fact is rewritten in the past tense, dated, with whatever was
 *   true only because of it.
 *
 * Adapted from Hindsight's consolidation (github.com/hindsightai/hindsight,
 * MIT licence): the verdicts and the ends cascade from
 * engine/consolidation/prompts.py, the time rule and the three earlier
 * states (_MAX_EARLIER_STATES) from consolidator.py.
 */

import {
  factFromLine,
  factKey,
  type FactSource,
  isEarlier,
} from './agent-memory-facts';

const LIST_MARKER = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/;
const SUFFIX =
  /\s*\(as of (\d{4}-\d{2}-\d{2})(?:,\s*(said|inferred))?(?:,\s*seen (\d+) times?)?\)\s*\.?\s*$/i;
const EARLIER = /^earlier:\s*/i;
const MAX_EARLIER = 3;
const MAX_TEXT = 300;

export type Effect = 'unrelated' | 'repeats' | 'changes' | 'ends';
const EFFECTS = new Set<Effect>(['unrelated', 'repeats', 'changes', 'ends']);

/** What the judge said of one new fact, by position in the lists it read. */
export interface FactVerdict {
  fact: number;
  adds: boolean;
  existing: { observation: number; effect: Effect; text?: string }[];
}

interface Stated {
  text: string;
  /** "" when the line has no "(as of …)": a person wrote it. */
  date: string;
  source: FactSource | null;
}

export interface NoteEntry extends Stated {
  line: number;
  /** The line's indent and list marker, kept when it is rewritten. */
  prefix: string;
  seen: number;
  earlier: Stated[];
  earlierLines: number[];
}

function stated(raw: string): Stated & { seen: number } {
  const match = SUFFIX.exec(raw);
  return {
    text: (match ? raw.slice(0, match.index) : raw).trim(),
    date: match?.[1] ?? '',
    source: (match?.[2]?.toLowerCase() as FactSource | undefined) ?? null,
    seen: match?.[3] ? Number(match[3]) : 1,
  };
}

function render(fact: Stated & { seen?: number }): string {
  if (!fact.date) return fact.text;
  const tags = [
    fact.date,
    ...(fact.source ? [fact.source] : []),
    ...((fact.seen ?? 1) > 1 ? [`seen ${fact.seen} times`] : []),
  ];
  return `${fact.text.replace(/[\s.]+$/, '')} (as of ${tags.join(', ')})`;
}

/** A subject note's facts, each with the earlier values listed under it. */
export function noteEntries(markdown: string): NoteEntry[] {
  const entries: NoteEntry[] = [];
  let last: NoteEntry | null = null;
  markdown.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    const bare = trimmed.replace(LIST_MARKER, '');
    if (last && isEarlier(line)) {
      last.earlier.push(stated(bare.replace(EARLIER, '')));
      last.earlierLines.push(index);
      return;
    }
    const text = factFromLine(line);
    if (!text) {
      if (trimmed) last = null;
      return;
    }
    const indent = /^\s*/.exec(line)?.[0] ?? '';
    last = {
      ...stated(text),
      line: index,
      prefix: indent + (LIST_MARKER.exec(trimmed)?.[0] ?? ''),
      earlier: [],
      earlierLines: [],
    };
    entries.push(last);
  });
  return entries;
}

/** The note's fact that says `fact` word for word: a repeat the code sees. */
function exactRepeat(
  entries: NoteEntry[],
  subject: string,
  fact: string
): NoteEntry | undefined {
  const key = factKey(fact, subject);
  return entries.find(entry => factKey(entry.text, subject) === key);
}

/**
 * What the judge reads: the new facts oldest first, less those the note
 * already has word for word, and the note's facts, each with when it was
 * stated. Ids are positions: F1 is `incoming[0]`, O1 is `entries[0]`.
 */
export function judgeContent(
  subject: string,
  incoming: string[],
  entries: NoteEntry[]
): string {
  const when = (fact: Stated) =>
    `(stated ${fact.date || 'at an unknown date'})`;
  const fresh = incoming
    .map((raw, index) => ({ index, ...stated(raw) }))
    .filter(fact => !exactRepeat(entries, subject, fact.text))
    .sort((a, b) => a.date.localeCompare(b.date));
  return [
    `Subject: ${subject}`,
    '',
    '## New facts, oldest first',
    ...fresh.map(fact => `[F${fact.index + 1}] ${fact.text} ${when(fact)}`),
    '',
    '## Existing facts',
    ...entries.map((entry, i) => `[O${i + 1}] ${entry.text} ${when(entry)}`),
  ].join('\n');
}

/** Whether any of `incoming` needs judging: one the note doesn't have word for word. */
export function needsJudging(
  subject: string,
  incoming: string[],
  entries: NoteEntry[]
): boolean {
  return (
    entries.length > 0 &&
    incoming.some(raw => !exactRepeat(entries, subject, stated(raw).text))
  );
}

/**
 * The judge's answer by position, an ended fact's text as one undated line.
 * Null when any of it is invalid (an id that wasn't listed, an unknown
 * effect, an end with no text, one fact judged twice): then no existing fact
 * is touched on its word.
 */
export function parseVerdicts(
  value: unknown,
  incoming: number,
  existing: number
): FactVerdict[] | null {
  const facts = (value as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(facts)) return null;
  const id = (raw: unknown, letter: string, count: number) => {
    const match = new RegExp(`^${letter}(\\d+)$`, 'i').exec(String(raw ?? ''));
    const n = match ? Number(match[1]) - 1 : -1;
    return n >= 0 && n < count ? n : null;
  };
  const verdicts = new Map<number, FactVerdict>();
  for (const item of facts) {
    const fact = id(item?.fact_id, 'F', incoming);
    if (fact === null || verdicts.has(fact)) return null;
    if (!Array.isArray(item.existing)) return null;
    if (item.adds !== 'yes' && item.adds !== 'no') return null;
    const seen = new Set<number>();
    const list: FactVerdict['existing'] = [];
    for (const entry of item.existing) {
      const observation = id(entry?.observation_id, 'O', existing);
      const effect = entry?.effect as Effect;
      if (observation === null || !EFFECTS.has(effect)) return null;
      if (seen.has(observation)) return null;
      seen.add(observation);
      const text = String(entry?.text ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_TEXT)
        .replace(SUFFIX, '')
        .replace(/[\s.]+$/, '');
      if (effect === 'ends' && !text) return null;
      list.push({
        observation,
        effect,
        ...(effect === 'ends' ? { text } : {}),
      });
    }
    verdicts.set(fact, { fact, adds: item.adds === 'yes', existing: list });
  }
  return [...verdicts.values()];
}

/**
 * The verdicts with the extraction's own replacements filled in: a new fact
 * that quoted the run against a line changes that line, unless the judge
 * said what it does to it, or that it changes another. With no judge the
 * replacements are all there is.
 */
export function withReplacements(
  verdicts: FactVerdict[] | null,
  replaces: Map<number, string>,
  entries: NoteEntry[],
  subject: string
): FactVerdict[] | null {
  if (!replaces.size) return verdicts;
  const byFact = new Map((verdicts ?? []).map(v => [v.fact, v]));
  for (const [fact, old] of replaces) {
    const key = factKey(old, subject);
    const observation = entries.findIndex(
      entry => factKey(entry.text, subject) === key
    );
    if (observation < 0) continue;
    const verdict = byFact.get(fact) ?? { fact, adds: false, existing: [] };
    if (
      verdict.existing.some(
        e => e.observation === observation || e.effect === 'changes'
      )
    )
      continue;
    byFact.set(fact, {
      ...verdict,
      existing: [{ observation, effect: 'changes' }, ...verdict.existing],
    });
  }
  return [...byFact.values()];
}

/**
 * The values of `entry` before its current one: newest first, each wording
 * once with its latest date, no more than three.
 */
function keepEarlier(entry: NoteEntry, subject: string): Stated[] {
  const seen = new Set([factKey(entry.text, subject)]);
  return [...entry.earlier]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter(value => {
      const key = factKey(value.text, subject);
      return !seen.has(key) && !!seen.add(key);
    })
    .slice(0, MAX_EARLIER);
}

/**
 * The deletes that may still go ahead once `incoming` has been judged. The
 * extraction words an update as a delete of the old fact and a create of the
 * new, without looking at dates, so a delete is dropped when its fact:
 * - was revised and is in `kept`: it is the current value, counted or with
 *   an older value recorded under it;
 * - was stated later than everything in `incoming`: an older statement is no
 *   reason to delete a newer one, whether or not a judge saw them.
 */
export function allowedDeletes(
  deletes: string[],
  subject: string,
  markdown: string,
  incoming: string[],
  kept: string[]
): string[] {
  const keep = new Set(kept.map(text => factKey(text, subject)));
  if (incoming.length) {
    const newest = incoming
      .map(raw => stated(raw).date)
      .reduce((a, b) => (b > a ? b : a));
    for (const entry of noteEntries(markdown)) {
      if (entry.date > newest) keep.add(factKey(entry.text, subject));
    }
  }
  return deletes.filter(fact => !keep.has(factKey(fact, subject)));
}

/**
 * A subject note with `incoming` (dated fact lines) judged against its
 * facts: repeats counted, changes and ends applied by date, and in `add`
 * the facts still to append. With no verdicts (no judge, or it failed),
 * only word-for-word repeats are counted and the rest are added. `kept` is
 * the text each revised fact now has.
 *
 * Ends that would rewrite more than half of a note (and more than two
 * facts) are refused, like a mass delete, and their fact is added instead.
 * With `keepSaid`, so is a change or an end of a fact the user stated by one
 * they didn't: only their own words overwrite or end what they said.
 */
export function reviseFacts(
  markdown: string,
  subject: string,
  incoming: string[],
  verdicts: FactVerdict[] | null,
  { keepSaid = false }: { keepSaid?: boolean } = {}
): { markdown: string; add: string[]; kept: string[]; revised: number } {
  const entries = noteEntries(markdown);
  const byFact = new Map((verdicts ?? []).map(v => [v.fact, v]));
  const ending = new Set(
    (verdicts ?? []).flatMap(v =>
      v.existing.filter(e => e.effect === 'ends').map(e => e.observation)
    )
  );
  const refuseEnds = ending.size > Math.max(2, entries.length / 2);
  const touched = new Set<NoteEntry>();
  const add: string[] = [];

  const repeat = (entry: NoteEntry, fact: Stated) => {
    entry.seen++;
    if (fact.date > entry.date) entry.date = fact.date;
    if (fact.source === 'said') entry.source = 'said';
    touched.add(entry);
  };
  const replace = (entry: NoteEntry, fact: Stated) => {
    entry.text = fact.text;
    entry.date = fact.date;
    entry.source = fact.source;
    entry.seen = 1;
    touched.add(entry);
  };
  const earlier = (entry: NoteEntry, fact: Stated) => {
    entry.earlier.push(fact);
    entry.earlier = keepEarlier(entry, subject);
    touched.add(entry);
  };

  // Oldest stated first, so a later statement is applied over an earlier one.
  const facts = incoming
    .map((raw, index) => ({ index, raw, ...stated(raw) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const fact of facts) {
    const same = exactRepeat(entries, subject, fact.text);
    if (same) {
      repeat(same, fact);
      continue;
    }
    const verdict = byFact.get(fact.index);
    let absorbed = false;
    let ended = false;
    let changed = false;
    for (const { observation, effect, text } of verdict?.existing ?? []) {
      const entry = entries[observation];
      if (
        keepSaid &&
        entry.source === 'said' &&
        fact.source !== 'said' &&
        (effect === 'changes' || effect === 'ends')
      ) {
        continue;
      }
      if (effect === 'repeats') {
        repeat(entry, fact);
        absorbed = true;
      } else if (effect === 'changes' && !changed) {
        // One fact gives one value; a second "changes" is a misjudgment.
        changed = absorbed = true;
        if (fact.date >= entry.date) {
          const old = {
            text: entry.text,
            date: entry.date,
            source: entry.source,
          };
          replace(entry, fact);
          earlier(entry, old);
        } else {
          earlier(entry, fact);
        }
      } else if (effect === 'ends' && text && !refuseEnds) {
        if (fact.date >= entry.date) {
          replace(entry, { ...fact, text });
          ended = true;
        } else {
          // Stated again after it ended: it holds, and the end is history.
          earlier(entry, fact);
          absorbed = true;
        }
      }
    }
    if (!absorbed && !(ended && verdict?.adds === false)) add.push(fact.raw);
  }

  if (!touched.size) return { markdown, add, kept: [], revised: 0 };
  const lines = markdown.split('\n');
  const at = new Map(entries.map(entry => [entry.line, entry]));
  const ownedBy = new Map(
    entries.flatMap(entry => entry.earlierLines.map(l => [l, entry] as const))
  );
  const out: string[] = [];
  lines.forEach((line, index) => {
    const entry = at.get(index);
    if (entry && touched.has(entry)) {
      const indent = /^\s*/.exec(entry.prefix)?.[0] ?? '';
      out.push(`${entry.prefix}${render(entry)}`);
      for (const value of entry.earlier) {
        out.push(`${indent}  - earlier: ${render(value)}`);
      }
      return;
    }
    // A rewritten fact's earlier values were written out with it.
    const owner = ownedBy.get(index);
    if (owner && touched.has(owner)) return;
    out.push(line);
  });
  return {
    markdown: out.join('\n'),
    add,
    kept: [...touched].map(entry => entry.text),
    revised: touched.size,
  };
}
