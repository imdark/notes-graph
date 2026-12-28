/**
 * The facts in the "Agent memory" notes, as plain data: reading them out of a
 * subject note's markdown, applying an extraction's creates and deletes to
 * one, and choosing which to remind a run of. No I/O, so it is tested on
 * strings; agent-memory.ts does the reading and writing.
 *
 * A fact is a line of a subject note, written the way the agents' own
 * instruction asks (agent-profiles.ts): plainly, and dated, e.g.
 * "- Cosmo is the user's son, 7 years old (as of 2026-10-02)". Anything else
 * a person adds to the note is a fact too: the note is theirs to edit.
 */

import { findSecret, maskSecrets } from '../copilot/mcp/secret-guard';

export const MEMORY_ROOT_TITLE = 'Agent memory';

export interface MemoryFact {
  subject: string;
  text: string;
  /** From "(as of YYYY-MM-DD)", when the line has one. */
  date: string | null;
}

/**
 * Where a fact came from: the user said it (an answer, their own words), or
 * the agent worked it out. Written into the date, "(as of 2026-11-28, said)".
 */
export type FactSource = 'said' | 'inferred';

export interface MemoryOp {
  subject: string;
  fact: string;
  source?: FactSource;
}

export interface MemoryOps {
  create: MemoryOp[];
  delete: MemoryOp[];
}

/**
 * Lessons are the other half of memory: not facts about the user but how
 * they want a kind of task done, e.g. "when planning a trip, pack games for
 * the kids". They live in notes titled with the kind of task ("Trip
 * planning"), linked under "Agent lessons". A run whose task is of that kind
 * is handed every lesson in the note, so it acts on them instead of
 * rediscovering them.
 *
 * A lesson note may say which tasks it is for in an "Applies to:" line,
 * comma-separated, e.g. "Applies to: trip, travel, vacation, flights". The
 * note's title always counts as one of them.
 */
export const LESSONS_ROOT_TITLE = 'Agent lessons';

export interface LessonNote {
  domain: string;
  /** Phrases naming tasks of this kind; the title is the first. */
  triggers: string[];
  lessons: MemoryFact[];
  /** The note's doc, so a run can be pointed at the lessons it wasn't given. */
  docId?: string;
  /** Lessons left out of a recalled note for want of room. */
  omitted?: number;
}

export interface LessonOp {
  domain: string;
  lesson: string;
  /** Comma-separated words for the "Applies to:" line of a new note. */
  appliesTo: string;
}

/**
 * What a run said of a lesson it was given: it acted on it, it did not fit
 * the task, or the user corrected it.
 */
export type LessonOutcome = 'applied' | 'not_fit' | 'corrected';

export interface LessonFeedback {
  domain: string;
  lesson: string;
  outcome: LessonOutcome;
}

const APPLIES_TO = /^applies\s+(?:to|when)\s*:\s*(.*)$/i;
const MAX_LESSON_OPS = 10;
const MAX_FEEDBACK = 20;

/**
 * A lesson note's "## Retired" heading. Lessons below it are kept but not
 * recalled: those that did not fit three times and were never applied.
 */
const RETIRED = /^#{1,6}\s+retired\s*$/i;
const RETIRED_INTRO =
  'Lessons that did not fit three times and were never applied. They are ' +
  'not recalled; move one back above to use it again.';
const RETIRE_AT = 3;

const AS_OF =
  /\s*\(as of (\d{4}-\d{2}-\d{2})(?:,\s*(?:said|inferred))?(?:,\s*seen \d+ times?)?\)\s*\.?\s*$/i;
/**
 * A fact's earlier value, on a line under it (agent-memory-revise.ts): not a
 * fact itself, so it is neither recalled nor merged.
 */
const EARLIER_LINE = /^earlier:/i;
/**
 * A lesson's feedback counts, after its date: "(applied 2, did not fit 1)".
 * Written in the line, like the date, so the person can read and reset them.
 */
const FEEDBACK =
  /\s*\((?:applied|did not fit|corrected) \d+(?:,\s*(?:applied|did not fit|corrected) \d+)*\)\s*\.?\s*$/i;
const COUNT_LABELS: [LessonOutcome, string][] = [
  ['applied', 'applied'],
  ['not_fit', 'did not fit'],
  ['corrected', 'corrected'],
];

/** A lesson line's text without its feedback counts. */
function withoutCounts(text: string): string {
  return text.replace(FEEDBACK, '');
}
const LIST_MARKER = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/;
const STAMP = /^>\s*Edited via MCP by /;
const ONLY_LINK = /^\[[^\]]*\]\([^)]*\)$/;
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;

const MAX_OPS = 20;
const MAX_SUBJECT = 80;
const MAX_FACT = 300;

function oneLine(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** A note line as a fact's text, or null for a line that isn't one. */
export function factFromLine(line: string): string | null {
  const trimmed = line.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('>') ||
    trimmed.startsWith('```') ||
    RULE.test(trimmed)
  ) {
    return null;
  }
  const text = trimmed.replace(LIST_MARKER, '').trim();
  // A line that is only a link files another note; it says nothing itself.
  if (!text || ONLY_LINK.test(text) || isEarlier(line)) return null;
  return text;
}

/** Whether `line` is an earlier value: indented, "earlier: …". */
export function isEarlier(line: string): boolean {
  return (
    /^\s/.test(line) && EARLIER_LINE.test(line.trim().replace(LIST_MARKER, ''))
  );
}

/** Whether the line after `index` is an earlier value of that line's fact. */
function hasEarlier(lines: string[], index: number): boolean {
  return isEarlier(lines[index + 1] ?? '');
}

export function parseFacts(subject: string, markdown: string): MemoryFact[] {
  const facts: MemoryFact[] = [];
  for (const line of markdown.split('\n')) {
    const text = factFromLine(line);
    if (text)
      facts.push({ subject, text, date: AS_OF.exec(text)?.[1] ?? null });
  }
  return facts;
}

/**
 * What two wordings of one fact share: case, date, markup, trailing
 * punctuation and a leading "Subject:" aside. An agent writes "Cosmo: the
 * user's son" into the note titled Cosmo; the extraction says "the user's son".
 */
export function factKey(text: string, subject = ''): string {
  let key = withoutCounts(text.replace(LIST_MARKER, ''))
    .replace(AS_OF, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const prefix = `${subject.trim().toLowerCase()}:`;
  if (subject && key.startsWith(prefix)) key = key.slice(prefix.length).trim();
  return key.replace(/[\s.;,!]+$/, '');
}

/** The ids of the notes a note links to, in order, from its markdown. */
export function linkedDocIds(markdown: string, selfId?: string): string[] {
  const ids = new Set<string>();
  const link = /\]\((?:\/workspace\/[^/)\s]+\/|LinkedPage:)([\w-]+)/g;
  for (const match of markdown.matchAll(link)) {
    if (match[1] !== selfId) ids.add(match[1]);
  }
  return [...ids];
}

/**
 * An extraction's output, made safe to write: trimmed one-line strings,
 * capped, nothing empty, nothing filed under the memory note itself, and
 * nothing that carries a secret (a model can copy a token out of the
 * transcript however the prompt tells it not to).
 */
export function parseExtraction(
  value: unknown
): MemoryOps & { lessons: LessonOp[]; feedback: LessonFeedback[] } {
  const ops = (list: unknown): MemoryOp[] =>
    (Array.isArray(list) ? list : [])
      .map(item => ({
        subject: oneLine(item?.subject, MAX_SUBJECT),
        fact: oneLine(item?.fact, MAX_FACT),
        ...(item?.source === 'said' || item?.source === 'inferred'
          ? { source: item.source as FactSource }
          : {}),
      }))
      .filter(
        op =>
          op.subject &&
          op.fact &&
          op.subject.toLowerCase() !== MEMORY_ROOT_TITLE.toLowerCase() &&
          !findSecret(`${op.subject}\n${op.fact}`)
      )
      .slice(0, MAX_OPS);
  const record = (value ?? {}) as Record<string, unknown>;
  const lessons = (Array.isArray(record.lessons) ? record.lessons : [])
    .map(item => ({
      domain: oneLine(item?.domain, MAX_SUBJECT),
      lesson: oneLine(item?.lesson, MAX_FACT),
      appliesTo: oneLine(item?.appliesTo, MAX_FACT),
    }))
    .filter(
      op =>
        op.domain &&
        op.lesson &&
        op.domain.toLowerCase() !== LESSONS_ROOT_TITLE.toLowerCase() &&
        !findSecret(`${op.domain}\n${op.lesson}\n${op.appliesTo}`)
    )
    .slice(0, MAX_LESSON_OPS);
  const feedback = (Array.isArray(record.feedback) ? record.feedback : [])
    .map(item => ({
      domain: oneLine(item?.domain, MAX_SUBJECT),
      lesson: oneLine(item?.lesson, MAX_FACT),
      outcome: item?.outcome as LessonOutcome,
    }))
    .filter(
      item =>
        item.domain &&
        item.lesson &&
        COUNT_LABELS.some(([outcome]) => outcome === item.outcome)
    )
    .slice(0, MAX_FEEDBACK);
  return {
    create: ops(record.create),
    delete: ops(record.delete),
    lessons,
    feedback,
  };
}

/**
 * A lesson note's "Applies to:" phrases, its title first, and its lessons:
 * those above its "Retired" heading, if it has one.
 */
export function parseLessons(domain: string, markdown: string): LessonNote {
  const triggers = [domain];
  const lessons: MemoryFact[] = [];
  for (const line of markdown.split('\n')) {
    if (RETIRED.test(line.trim())) break;
    const text = factFromLine(line);
    if (!text) continue;
    const applies = APPLIES_TO.exec(text.replace(/[*_]/g, ''));
    if (applies) {
      triggers.push(
        ...applies[1]
          .split(/[,;]/)
          .map(phrase => phrase.trim())
          .filter(Boolean)
      );
      continue;
    }
    lessons.push({
      subject: domain,
      text,
      date: AS_OF.exec(withoutCounts(text))?.[1] ?? null,
    });
  }
  return { domain, triggers, lessons };
}

/** The opening of a new lesson note: its "Applies to:" line, if any. */
export function newLessonNote(appliesTo: string): string {
  const phrases = appliesTo
    .split(/[,;]/)
    .map(phrase => phrase.trim())
    .filter(Boolean);
  return phrases.length ? `Applies to: ${phrases.join(', ')}\n` : '';
}

/** Lesson ops by domain, case-insensitively; the first spelling names it. */
export function groupByDomain(
  ops: LessonOp[]
): Map<string, { domain: string; appliesTo: string; lessons: string[] }> {
  const groups = new Map<
    string,
    { domain: string; appliesTo: string; lessons: string[] }
  >();
  for (const op of ops) {
    const key = op.domain.toLowerCase();
    const group = groups.get(key) ?? {
      domain: op.domain,
      appliesTo: op.appliesTo,
      lessons: [],
    };
    group.lessons.push(op.lesson);
    if (!group.appliesTo) group.appliesTo = op.appliesTo;
    groups.set(key, group);
  }
  return groups;
}

/** Ops by subject, case-insensitively; the first spelling names the note. */
export function groupBySubject(
  ops: MemoryOps
): Map<string, { subject: string; create: string[]; delete: string[] }> {
  const groups = new Map<
    string,
    { subject: string; create: string[]; delete: string[] }
  >();
  const add = (op: MemoryOp, kind: 'create' | 'delete') => {
    const key = op.subject.toLowerCase();
    const group = groups.get(key) ?? {
      subject: op.subject,
      create: [],
      delete: [],
    };
    group[kind].push(op.fact);
    groups.set(key, group);
  };
  ops.delete.forEach(op => add(op, 'delete'));
  ops.create.forEach(op => add(op, 'create'));
  return groups;
}

/**
 * A new fact as written: with where it came from when known, dated the
 * earlier day the extraction gave for it, or today. A day to come (or no real
 * day) is today's: it would outrank whatever is learned next.
 */
export function datedFact(op: MemoryOp, today: string): string {
  const [suffix = '', given] = AS_OF.exec(op.fact) ?? [];
  const date =
    given && given <= today && !Number.isNaN(Date.parse(given)) ? given : today;
  const source = op.source ?? /\b(?:said|inferred)\b/i.exec(suffix)?.[0];
  const text = op.fact.replace(AS_OF, '').replace(/[\s.]+$/, '');
  return `${text} (as of ${date}${source ? `, ${source.toLowerCase()}` : ''})`;
}

/**
 * Whether an extraction's deletes for one note look like erosion rather
 * than correction: two or more facts more deleted than created, or more
 * than half of what the note holds. A correction deletes one wording and
 * creates the next; a model that empties a note is wrong, not tidy.
 * Adapted from LifeOS's MemoryWriter (EROSION_LIMIT = 2).
 */
export function erodes(
  noteFacts: number,
  deletes: number,
  creates: number
): boolean {
  if (deletes === 0) return false;
  return deletes - creates >= 2 || deletes > noteFacts / 2;
}

/** Facts with these many words or fewer are too short to be judged a repeat by overlap. */
const MIN_OVERLAP_WORDS = 4;

/**
 * Whether `a` says nothing that `b` doesn't: the same once dates and markup
 * are set aside, or all of its words are in `b` with `b` the longer.
 */
function coveredBy(a: string, b: string, subject: string): boolean {
  const ka = factKey(a, subject);
  const kb = factKey(b, subject);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (kb.length <= ka.length) return false;
  if (kb.startsWith(ka)) return true;
  const wa = words(ka);
  if (wa.size < MIN_OVERLAP_WORDS) return false;
  const wb = words(kb);
  return [...wa].every(word => wb.has(word));
}

/**
 * A subject note with its repeated facts merged: a fact another line says
 * in full (the same wording with another date, or a shorter version of a
 * longer line) is dropped, keeping the fuller one, and of two equal ones
 * the newer. Nothing is reworded, and no more than half of the note's facts
 * go in one pass, so a bad match can't empty it.
 */
export function consolidateFacts(
  markdown: string,
  subject: string
): { markdown: string; merged: number } {
  return consolidate(markdown, subject, () => true);
}

/**
 * A lesson note consolidated the same way, above its "Retired" heading; its
 * "Applies to:" line is never merged.
 */
export function consolidateLessons(
  markdown: string,
  domain: string
): { markdown: string; merged: number } {
  const lines = markdown.split('\n');
  const end = retiredAt(lines);
  const active = consolidate(
    lines.slice(0, end).join('\n'),
    domain,
    text => !APPLIES_TO.test(text.replace(/[*_]/g, ''))
  );
  if (!active.merged) return { markdown, merged: 0 };
  return {
    markdown: [active.markdown, ...lines.slice(end)].join('\n'),
    merged: active.merged,
  };
}

/** The index of a lesson note's "Retired" heading, or the line count. */
function retiredAt(lines: string[]): number {
  const at = lines.findIndex(line => RETIRED.test(line.trim()));
  return at < 0 ? lines.length : at;
}

function consolidate(
  markdown: string,
  subject: string,
  mergeable: (text: string) => boolean
): { markdown: string; merged: number } {
  const lines = markdown.split('\n');
  const facts = lines
    .map((line, index) => {
      const text = factFromLine(line);
      return text && mergeable(text)
        ? { index, text, date: AS_OF.exec(withoutCounts(text))?.[1] ?? '' }
        : null;
    })
    .filter(
      (fact): fact is { index: number; text: string; date: string } => !!fact
    );
  const drop = new Set<number>();
  // Drops judged by overlap rather than by equal wording: the risky kind.
  let overlaps = 0;
  for (const fact of facts) {
    // A fact with earlier values is a value's history: never merged away.
    if (hasEarlier(lines, fact.index)) continue;
    for (const other of facts) {
      if (other === fact || drop.has(other.index)) continue;
      if (!coveredBy(fact.text, other.text, subject)) continue;
      // Two of the same: the newer stays (the later line on a tie).
      const same = factKey(fact.text, subject) === factKey(other.text, subject);
      if (
        same &&
        (fact.date > other.date ||
          (fact.date === other.date && fact.index > other.index))
      ) {
        continue;
      }
      drop.add(fact.index);
      if (!same) overlaps++;
      break;
    }
  }
  if (!drop.size || overlaps > facts.length / 2) {
    return { markdown, merged: 0 };
  }
  return {
    markdown: lines.filter((_, index) => !drop.has(index)).join('\n'),
    merged: drop.size,
  };
}

/**
 * A subject note's markdown with `remove` taken out and `add` appended, each
 * dated `today`. A fact already there is not added twice, so an update is a
 * delete of the old wording and a create of the new. New lines go below the
 * facts and above a trailing "Edited via MCP" stamp, or a lesson note's
 * "Retired" section. A lesson that is retired counts as there already: it
 * stays retired until the person moves it back.
 */
export function applyMemoryOps(
  markdown: string,
  subject: string,
  ops: { create: string[]; delete: string[] },
  today: string
): { markdown: string; created: number; deleted: number } {
  const drop = new Set(
    ops.delete.map(fact => factKey(fact, subject)).filter(Boolean)
  );
  let deleted = 0;
  // A deleted fact's earlier values go with it.
  let dropping = false;
  const kept = markdown.split('\n').filter(line => {
    if (dropping && isEarlier(line)) return false;
    const fact = factFromLine(line);
    dropping = !!fact && drop.has(factKey(fact, subject));
    if (dropping) deleted++;
    return !dropping;
  });

  const present = new Set(
    kept
      .map(factFromLine)
      .filter((fact): fact is string => !!fact)
      .map(fact => factKey(fact, subject))
  );
  const added: string[] = [];
  for (const raw of ops.create) {
    const fact = oneLine(raw, MAX_FACT);
    const key = factKey(fact, subject);
    if (!key || present.has(key)) continue;
    present.add(key);
    added.push(
      `- ${AS_OF.test(fact) ? fact : `${fact.replace(/[\s.]+$/, '')} (as of ${today})`}`
    );
  }
  if (!added.length && !deleted) return { markdown, created: 0, deleted: 0 };

  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  let at = kept.length;
  let tail: string[];
  const retired = retiredAt(kept);
  if (retired < kept.length) {
    // A lesson note's Retired section stays below its lessons, as it is.
    at = retired;
    tail = kept.slice(retired);
  } else {
    if (at && STAMP.test(kept[at - 1].trim())) at--;
    tail = kept.slice(at).filter(line => line.trim());
  }
  while (at && !kept[at - 1].trim()) at--;
  const head = kept.slice(0, at);
  const last = head[head.length - 1]?.trim() ?? '';
  // Join the list the facts are already in; otherwise start one.
  const gap = head.length && !LIST_MARKER.test(last) ? [''] : [];
  const lines = [
    ...head,
    ...gap,
    ...added,
    ...(tail.length ? ['', ...tail] : []),
  ];
  return { markdown: `${lines.join('\n')}\n`, created: added.length, deleted };
}

/** The lesson line whose key `key` is, or starts (20 characters or more). */
function lessonLine(
  candidates: { index: number; key: string }[],
  key: string
): number | null {
  const exact = candidates.find(c => c.key === key);
  if (exact) return exact.index;
  if (key.length < 20) return null;
  const started = candidates.filter(c => c.key.startsWith(key));
  return started.length === 1 ? started[0].index : null;
}

/**
 * A lesson note with one run's feedback counted on its lesson lines, e.g.
 * "(applied 1, did not fit 2)" after the date. A lesson that reaches three
 * not-fits with no apply moves under the note's "Retired" heading (made if
 * missing), where it is kept but no longer recalled. Only reaching three
 * retires it, so a lesson the person moves back isn't retired again by the
 * next not-fit. A lesson reported twice in one run counts once.
 */
export function applyLessonFeedback(
  markdown: string,
  domain: string,
  feedback: { lesson: string; outcome: LessonOutcome }[]
): { markdown: string; counted: number; retired: number } {
  const lines = markdown.split('\n');
  const end = retiredAt(lines);
  const candidates = lines.slice(0, end).flatMap((line, index) => {
    const text = factFromLine(line);
    return text && !APPLIES_TO.test(text.replace(/[*_]/g, ''))
      ? [{ index, key: factKey(text, domain) }]
      : [];
  });
  const counted = new Set<number>();
  const retiring = new Set<number>();
  for (const { lesson, outcome } of feedback) {
    const index = lessonLine(candidates, factKey(lesson, domain));
    if (index === null || counted.has(index)) continue;
    const text = factFromLine(lines[index]);
    if (!text) continue;
    counted.add(index);
    const counts = new Map<LessonOutcome, number>();
    const found = FEEDBACK.exec(text)?.[0] ?? '';
    for (const [kind, label] of COUNT_LABELS) {
      const n = new RegExp(`${label} (\\d+)`, 'i').exec(found)?.[1];
      if (n) counts.set(kind, Number(n));
    }
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    const summary = COUNT_LABELS.filter(([kind]) => counts.get(kind))
      .map(([kind, label]) => `${label} ${counts.get(kind)}`)
      .join(', ');
    const at = lines[index].lastIndexOf(text);
    lines[index] =
      lines[index].slice(0, at) +
      `${withoutCounts(text)} (${summary})` +
      lines[index].slice(at + text.length);
    if (
      outcome === 'not_fit' &&
      counts.get('not_fit') === RETIRE_AT &&
      !counts.get('applied')
    ) {
      retiring.add(index);
    }
  }
  if (!counted.size) return { markdown, counted: 0, retired: 0 };
  if (!retiring.size) {
    return { markdown: lines.join('\n'), counted: counted.size, retired: 0 };
  }

  const trim = (part: string[]) => {
    const out = [...part];
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out;
  };
  let active = trim(lines.slice(0, end).filter((_, i) => !retiring.has(i)));
  const moved = [...retiring].sort((a, b) => a - b).map(i => lines[i]);
  let section = trim(lines.slice(end));
  // A trailing "Edited via MCP" stamp stays last, below the retired lessons.
  const tail = section.length ? section : active;
  const stamp =
    tail.length && STAMP.test(tail[tail.length - 1].trim())
      ? tail.splice(tail.length - 1)
      : [];
  active = trim(active);
  section = trim(section);
  if (!section.length) section = ['## Retired', '', RETIRED_INTRO];
  const last = section[section.length - 1].trim();
  return {
    markdown: `${[
      ...active,
      '',
      ...section,
      ...(LIST_MARKER.test(last) ? [] : ['']),
      ...moved,
      ...(stamp.length ? ['', ...stamp] : []),
    ].join('\n')}\n`,
    counted: counted.size,
    retired: retiring.size,
  };
}

const STOPWORDS = new Set(
  (
    'the and for with that this from into about what which when where who how ' +
    'are was were been have has had not but you your they them their our out ' +
    'can could should would will just also than then there here some any all ' +
    'one two get got make made like want need find help please user users'
  ).split(' ')
);

function words(text: string): Set<string> {
  const found = new Set<string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length >= 3 && !STOPWORDS.has(word)) found.add(word);
  }
  return found;
}

/**
 * The facts worth handing a run that is about `query`: those sharing words
 * with it (a subject named in the task counts double), then the most recent,
 * up to `max` facts and `maxChars` of text.
 */
export function recallFacts(
  facts: MemoryFact[],
  query: string,
  { max = 20, maxChars = 2000 }: { max?: number; maxChars?: number } = {}
): MemoryFact[] {
  const asked = words(query);
  const scored = facts.map((fact, index) => {
    let score = 0;
    for (const word of words(fact.text)) if (asked.has(word)) score++;
    for (const word of words(fact.subject)) if (asked.has(word)) score += 2;
    return { fact, index, score };
  });
  // Dated facts newest first; undated ones after, later lines first.
  const recent = [...scored].sort(
    (a, b) =>
      (b.fact.date ?? '').localeCompare(a.fact.date ?? '') || b.index - a.index
  );
  const relevant = scored
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index);

  const picked: MemoryFact[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (const { fact } of [...relevant, ...recent]) {
    if (picked.length >= max) break;
    const key = `${fact.subject.toLowerCase()}\n${factKey(fact.text, fact.subject)}`;
    if (seen.has(key)) continue;
    const line = recallLine(fact);
    if (chars + line.length > maxChars) continue;
    seen.add(key);
    chars += line.length + 1;
    picked.push(fact);
  }
  return picked;
}

function recallLine(fact: MemoryFact): string {
  const text = fact.text;
  return text.toLowerCase().startsWith(fact.subject.toLowerCase())
    ? `- ${text}`
    : `- ${fact.subject}: ${text}`;
}

/** The system prompt's section for recalled facts; empty for none. */
export function recallSection(facts: MemoryFact[]): string {
  if (!facts.length) return '';
  return (
    `What you already know about the user, from their "${MEMORY_ROOT_TITLE}" ` +
    `notes. Don't look these up or ask them again; if one turns out wrong or ` +
    `out of date, correct it in its note. There may be more in the notes.\n` +
    `${facts.map(recallLine).join('\n')}\n`
  );
}

/**
 * A word's stem, loosely, so "planning", "plans" and "plan" meet:
 * a plural or -ing/-ed ending off, then a doubled last letter.
 */
function stem(word: string): string {
  let base = word;
  for (const end of ['ing', 'ed', 'es', 's']) {
    if (base.endsWith(end) && base.length - end.length >= 3) {
      base = base.slice(0, -end.length);
      break;
    }
  }
  if (base.length >= 4 && base.at(-1) === base.at(-2)) base = base.slice(0, -1);
  return base;
}

function stems(text: string): Set<string> {
  return new Set([...words(text)].map(stem));
}

/**
 * The lesson notes for a run that is about `query`: those with a trigger
 * phrase all of whose words are in the task, most matching phrases first.
 * Each note comes with all its lessons, since the point is that none is
 * forgotten, up to `maxChars` of text in all. A note too long for that
 * loses its oldest lessons: new ones are appended at the bottom, so lessons
 * are taken from the bottom up and handed over in the note's order. A note
 * that doesn't fit, whole or in part, is still returned with `omitted` set,
 * so the run can be told to read it.
 */
export function recallLessons(
  notes: LessonNote[],
  query: string,
  { maxChars = 2000 }: { maxChars?: number } = {}
): LessonNote[] {
  const asked = stems(query);
  const matched = notes
    .map((note, index) => {
      let score = 0;
      for (const phrase of note.triggers) {
        const needed = stems(phrase);
        if (needed.size && [...needed].every(word => asked.has(word))) score++;
      }
      return { note, index, score };
    })
    .filter(entry => entry.score > 0 && entry.note.lessons.length)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const picked: LessonNote[] = [];
  let chars = 0;
  for (const { note } of matched) {
    const lessons: MemoryFact[] = [];
    let size = note.domain.length + 2;
    for (const lesson of [...note.lessons].reverse()) {
      const line = withoutCounts(lesson.text).length + 3;
      // A lesson too long to fit even alone doesn't keep the older ones out.
      if (note.domain.length + 2 + line > maxChars) continue;
      if (chars + size + line > maxChars) break;
      lessons.unshift(lesson);
      size += line;
    }
    // A smaller note further down may still fit.
    const omitted = note.lessons.length - lessons.length;
    picked.push({ ...note, lessons, ...(omitted ? { omitted } : {}) });
    if (lessons.length) chars += size;
  }
  return picked;
}

/** Notes left out, whole or in part, that the lessons section names. */
const MAX_LESSON_POINTERS = 5;

function lessonPointer(note: LessonNote): string {
  const title = note.domain.slice(0, 80);
  const where = note.docId ? `"${title}" (docId ${note.docId})` : `"${title}"`;
  const count =
    note.omitted === 1 ? '1 more lesson' : `${note.omitted} more lessons`;
  return `- ${count} in ${where}: read it before starting.`;
}

/** The system prompt's section for recalled lessons; empty for none. */
export function lessonsSection(notes: LessonNote[]): string {
  if (!notes.length) return '';
  const given = notes
    .filter(note => note.lessons.length)
    .map(
      note =>
        `${note.domain}:\n${note.lessons.map(l => `- ${withoutCounts(l.text)}`).join('\n')}`
    );
  const short = notes.filter(note => note.omitted);
  const pointers = short.slice(0, MAX_LESSON_POINTERS).map(lessonPointer);
  if (short.length > MAX_LESSON_POINTERS) {
    pointers.push(
      `- ${short.length - MAX_LESSON_POINTERS} more lesson notes matched ` +
        `this task: find them under "${LESSONS_ROOT_TITLE}".`
    );
  }
  const body = [
    ...given,
    ...(pointers.length
      ? [`Not all lessons fit here:\n${pointers.join('\n')}`]
      : []),
  ].join('\n');
  return (
    `Lessons for this kind of task, from the user's "${LESSONS_ROOT_TITLE}" ` +
    `notes: how they want it done, learned on earlier runs. Work each one ` +
    `into what you do, and in your answer say which you applied and which ` +
    `did not fit this time. If the user corrects one or tells you another, ` +
    `update its note.\n${body}\n`
  );
}

/**
 * What may not go into Agent memory even when it is true and durable, one
 * yes/no question each, asked of every proposed fact after the secret scan
 * (adapted from Macro's memory judge). A fact any of them says yes to is
 * dropped.
 */
export const PRIVACY_RULES = [
  [
    'health',
    "Does it reveal a specific person's health: a condition, diagnosis, symptom, medication, disability, pregnancy or mental health?",
  ],
  [
    'governmentId',
    "Does it contain a government or financial identifier: a social security, passport, driver's licence, national ID or tax number, or a bank account or card number?",
  ],
  [
    'compensation',
    "Does it reveal someone's salary, pay, bonus, compensation, debts or net worth?",
  ],
  [
    'privateMessage',
    'Does it quote a private message (an email, chat, text or DM) word for word?',
  ],
  [
    'inferredJobTitle',
    "Is its source inferred, and does it state a person's job title, role or employer?",
  ],
] as const;

/** What the privacy check reads: the rules, then the facts numbered from 1. */
export function privacyContent(facts: MemoryOp[]): string {
  return [
    '## Rules',
    ...PRIVACY_RULES.map(([key, question]) => `- ${key}: ${question}`),
    '',
    '## Facts',
    ...facts.map(
      (op, i) =>
        `${i + 1}. [${op.source ?? 'unknown'}] ${op.subject}: ${op.fact}`
    ),
  ].join('\n');
}

/**
 * Which of `count` facts the privacy check's answer clears, by position;
 * null when the answer doesn't judge every fact on every rule with a yes or
 * no, so the caller can fail closed.
 */
export function privacyCleared(
  value: unknown,
  count: number
): boolean[] | null {
  const verdicts = (value as { verdicts?: unknown } | null)?.verdicts;
  if (!Array.isArray(verdicts)) return null;
  const cleared: (boolean | undefined)[] = Array.from({ length: count });
  for (const verdict of verdicts) {
    const index = (verdict as { index?: unknown })?.index;
    if (!Number.isInteger(index) || (index as number) < 1) continue;
    if ((index as number) > count) continue;
    const answers = PRIVACY_RULES.map(
      ([key]) => (verdict as Record<string, unknown>)[key]
    );
    if (answers.some(answer => typeof answer !== 'boolean')) return null;
    // A fact judged twice is cleared only if both verdicts clear it.
    const at = (index as number) - 1;
    cleared[at] = (cleared[at] ?? true) && answers.every(answer => !answer);
  }
  return cleared.every(c => c !== undefined) ? (cleared as boolean[]) : null;
}

export interface ExtractionInput {
  today: string;
  instructions: string;
  title: string | null;
  questions: { text: string; answer: string }[];
  result: string | null;
  log: string;
  facts: MemoryFact[];
  lessons?: LessonNote[];
}

const MAX_INSTRUCTIONS = 4_000;
const MAX_RESULT = 4_000;
const MAX_LOG = 12_000;
const MAX_KNOWN = 6_000;

/**
 * What the extraction prompt reads about one run, bounded, with any secret
 * in it blanked: the model has no use for a token, and can't copy one it
 * never saw.
 */
export function extractionContent(input: ExtractionInput): string {
  const tail = (text: string, max: number) =>
    text.length > max ? `…${text.slice(text.length - max)}` : text;
  const known = input.facts.map(recallLine).join('\n');
  const sections = [
    `Today: ${input.today}`,
    `## What the user asked the agent to do\n${
      input.title ? `${input.title}\n\n` : ''
    }${input.instructions.slice(0, MAX_INSTRUCTIONS)}`,
    `## The agent's questions and the user's answers\n${
      input.questions.length
        ? input.questions.map(q => `Q: ${q.text}\nA: ${q.answer}`).join('\n\n')
        : '(none)'
    }`,
    `## The agent's final answer\n${(input.result ?? '').slice(0, MAX_RESULT) || '(none)'}`,
    `## End of the run's transcript\n${tail(input.log, MAX_LOG) || '(empty)'}`,
    `## Facts already in memory\n${tail(known, MAX_KNOWN) || '(none yet)'}`,
    `## Lessons already kept\n${
      tail(
        (input.lessons ?? [])
          .map(
            note =>
              `${note.domain} (applies to: ${note.triggers.join(', ')}):\n` +
              note.lessons.map(l => `- ${withoutCounts(l.text)}`).join('\n')
          )
          .join('\n'),
        MAX_KNOWN
      ) || '(none yet)'
    }`,
  ];
  return maskSecrets(sections.join('\n\n')).text;
}
