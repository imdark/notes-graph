/**
 * The extraction's reply as edits to single lines of the memory notes:
 * append a line, replace one, or remove one, the line named by the id it was
 * listed under. A line no edit names is not touched, so a reply that leaves a
 * lesson out can't lose it.
 *
 * - An invalid reply (an unknown op, an id that wasn't listed, a missing
 *   text, one line edited twice) changes nothing at all.
 * - Replacing or removing a line takes a quote from the run that contradicts
 *   it. Without one the line stays: a replace becomes an append, a remove is
 *   dropped.
 *
 * Adapted from Hindsight's page refresh (github.com/hindsightai/hindsight,
 * MIT licence): typed block operations from engine/reflect/delta_ops.py, the
 * refutation threshold from engine/reflect/prompts.py.
 */

import { findSecret, maskSecrets } from '../copilot/mcp/secret-guard';
import {
  type FactSource,
  isSaid,
  type LessonFeedback,
  type LessonNote,
  type LessonOp,
  type LessonOutcome,
  LESSONS_ROOT_TITLE,
  MEMORY_ROOT_TITLE,
  type MemoryFact,
  type MemoryOp,
  recallLine,
  withoutCounts,
} from './agent-memory-facts';

const MAX_KNOWN = 6_000;
const MAX_FACT_OPS = 20;
const MAX_LESSON_OPS = 10;
const MAX_FEEDBACK = 20;
const MAX_TITLE = 80;
const MAX_TEXT = 300;
const OUTCOMES = new Set<LessonOutcome>(['applied', 'not_fit', 'corrected']);

/** A line of memory the extraction was shown, by its id: "F3" or "L1". */
export interface KnownLine {
  kind: 'fact' | 'lesson';
  /** The subject or domain: the title of the note the line is in. */
  note: string;
  text: string;
}

export interface KnownMemory {
  facts: string;
  lessons: string;
  lines: Map<string, KnownLine>;
}

/** The last of `rows` that fit in `max` characters, whole rows only. */
function lastFitting<T extends { line: string }>(rows: T[], max: number): T[] {
  let size = 0;
  let from = rows.length;
  while (from > 0 && size + rows[from - 1].line.length + 1 <= max) {
    from--;
    size += rows[from].line.length + 1;
  }
  return rows.slice(from);
}

/**
 * The facts and lessons as the extraction reads them, each line with an id.
 * Only the lines listed can be edited: one cut for length has no id.
 */
export function knownMemory(
  facts: MemoryFact[],
  lessons: LessonNote[] = []
): KnownMemory {
  const lines = new Map<string, KnownLine>();
  const factRows = lastFitting(
    facts.map((fact, i) => ({
      id: `F${i + 1}`,
      fact,
      line: `[F${i + 1}] ${recallLine(fact).slice(2)}`,
    })),
    MAX_KNOWN
  );
  for (const { id, fact } of factRows) {
    lines.set(id, { kind: 'fact', note: fact.subject, text: fact.text });
  }

  const lessonRows = lastFitting(
    lessons
      .flatMap(note => note.lessons.map(lesson => ({ note, lesson })))
      .map(({ note, lesson }, i) => ({
        id: `L${i + 1}`,
        note,
        text: withoutCounts(lesson.text),
        line: `[L${i + 1}] ${withoutCounts(lesson.text)}`,
      })),
    MAX_KNOWN
  );
  const listed: string[] = [];
  let heading: LessonNote | null = null;
  for (const { id, note, text, line } of lessonRows) {
    if (note !== heading) {
      listed.push(`${note.domain} (applies to: ${note.triggers.join(', ')}):`);
      heading = note;
    }
    listed.push(line);
    lines.set(id, { kind: 'lesson', note: note.domain, text });
  }
  return {
    facts: factRows.map(row => row.line).join('\n'),
    lessons: listed.join('\n'),
    lines,
  };
}

export interface MemoryEdits {
  facts: { create: MemoryOp[]; delete: MemoryOp[] };
  lessons: { create: LessonOp[]; remove: { domain: string; lesson: string }[] };
  feedback: LessonFeedback[];
  /** Replaces and removes that quoted nothing in the run against their line. */
  unproven: number;
  /** Facts given as said whose quote is in none of the user's turns. */
  unquoted: number;
}

/** Words only, one space apart, so a quote matches across markup and case. */
export function plain(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** `plain`, with accents off too: "José" is "jose". */
function folded(text: string): string {
  return plain(text.normalize('NFKD').replace(/\p{M}/gu, ''));
}

/**
 * Whether `quote` is in the user's own words word for word ("…" may skip
 * some), after folding case, accents, quote marks and other punctuation.
 * Adapted from Nod's memory-ops (github.com/n8n-io/nod, src/server/memory-ops.ts).
 */
export function quotedFrom(quote: string, words: string): boolean {
  const parts = quote
    .split(/…|\.{3,}/)
    .map(folded)
    .filter(Boolean);
  const all = parts.join(' ');
  if (all.length < (/^[a-z0-9 ]*$/.test(all) ? 6 : 2)) return false;
  const text = ` ${folded(words)} `;
  return parts.every(part => text.includes(` ${part} `));
}

/**
 * What the user themselves wrote in a run: the task they gave, their
 * answers to the agent's questions and the messages they sent mid-run. Not
 * the agent's questions, its answer or anything a tool returned (a page, an
 * email, a file), so a fact the user never stated can't be quoted as theirs.
 */
export function userWords(run: RunInput): string {
  const sent = [...run.log.matchAll(new RegExp(`${SENT.source}(.*)$`, 'gm'))];
  return maskSecrets(
    [
      run.title ?? '',
      run.instructions,
      ...run.questions.map(q => q.answer),
      ...sent.map(match => match[1]),
    ].join('\n\n')
  ).text;
}

/**
 * Whether `evidence` is in the run's record word for word ("…" may skip some)
 * and says something the line itself does not.
 */
export function cites(evidence: string, record: string, line: string): boolean {
  const parts = evidence
    .split(/…|\.{3,}/)
    .map(plain)
    .filter(Boolean);
  const all = parts.join(' ');
  // Too short to be a quote, except in scripts that say much in few letters.
  if (all.length < (/^[a-z0-9 ]*$/.test(all) ? 6 : 2)) return false;
  if (` ${plain(line)} `.includes(` ${all} `)) return false;
  const text = ` ${plain(record)} `;
  return parts.every(part => text.includes(` ${part} `));
}

class InvalidReply extends Error {}

function invalid(where: string, why: string): never {
  throw new InvalidReply(`${where}: ${why}`);
}

function text(value: unknown, max: number, where: string): string {
  if (typeof value !== 'string') invalid(where, 'not a string');
  const line = value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\[[FL]\d+\]\s*/, '')
    .slice(0, max);
  return line || invalid(where, 'empty');
}

function list(value: unknown, where: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) invalid(where, 'not a list');
  value.forEach((item, i) => {
    if (!item || typeof item !== 'object')
      invalid(`${where}[${i}]`, 'not an object');
  });
  return value;
}

/**
 * The extraction's reply as edits, or why it is invalid. An edit that is
 * well formed but may not be kept (it carries a secret, or files under the
 * memory note itself) is left out, with the line it named left as it was.
 *
 * With `words` (the user's turns, `userWords`), what the user said is held
 * to their words:
 * - a fact is said only when its quote is in `words`; otherwise it is kept
 *   as inferred, tentative;
 * - a said line is replaced only by a said fact, and replaced or removed
 *   only on evidence from `words`: what a tool returned can't overwrite or
 *   retire what the user stated.
 */
export function parseReply(
  value: unknown,
  lines: Map<string, KnownLine>,
  record: string,
  words?: string
): { edits: MemoryEdits } | { invalid: string } {
  try {
    return { edits: read(value, lines, record, words) };
  } catch (err) {
    if (err instanceof InvalidReply) return { invalid: err.message };
    throw err;
  }
}

function read(
  value: unknown,
  lines: Map<string, KnownLine>,
  record: string,
  words: string | undefined
): MemoryEdits {
  if (!value || typeof value !== 'object') invalid('reply', 'not an object');
  const reply = value as Record<string, unknown>;
  const edits: MemoryEdits = {
    facts: { create: [], delete: [] },
    lessons: { create: [], remove: [] },
    feedback: [],
    unproven: 0,
    unquoted: 0,
  };
  const edited = new Set<string>();

  const known = (id: unknown, kind: KnownLine['kind'], where: string) => {
    const key = typeof id === 'string' ? id.trim().toUpperCase() : '';
    const line = lines.get(key);
    if (line?.kind !== kind) return invalid(where, 'no such line');
    return { key, line };
  };
  /** The line an op edits; null for an append. */
  const target = (
    item: Record<string, unknown>,
    kind: KnownLine['kind'],
    where: string
  ) => {
    if (item.op === 'append') return null;
    if (item.op !== 'replace' && item.op !== 'remove')
      return invalid(where, 'unknown op');
    const { key, line } = known(item.target, kind, where);
    if (edited.has(key)) return invalid(where, 'line edited twice');
    edited.add(key);
    // A line the user stated is only edited on their own words.
    const guarded = words !== undefined && kind === 'fact' && isSaid(line.text);
    return {
      ...line,
      guarded,
      proven: cites(
        String(item.evidence ?? ''),
        guarded ? words : record,
        line.text
      ),
    };
  };

  list(reply.facts, 'facts').forEach((item, i) => {
    const where = `facts[${i}]`;
    const old = target(item, 'fact', where);
    if (old && !old.proven) edits.unproven++;
    if (old && item.op === 'remove') {
      if (old.proven)
        edits.facts.delete.push({ subject: old.note, fact: old.text });
      return;
    }
    const subject = old?.note ?? text(item.subject, MAX_TITLE, where);
    const fact = text(item.text, MAX_TEXT, where);
    if (item.source !== 'said' && item.source !== 'inferred')
      invalid(where, 'unknown source');
    let source = item.source as FactSource;
    if (
      source === 'said' &&
      words !== undefined &&
      !quotedFrom(String(item.quote ?? ''), words)
    ) {
      source = 'inferred';
      edits.unquoted++;
    }
    if (
      subject.toLowerCase() === MEMORY_ROOT_TITLE.toLowerCase() ||
      findSecret(`${subject}\n${fact}`)
    )
      return;
    // A said line is replaced by a said fact only; anything else is added
    // beside it.
    const replaces = old?.proven && (!old.guarded || source === 'said');
    if (old?.proven && !replaces) edits.unproven++;
    edits.facts.create.push({
      subject,
      fact,
      source,
      ...(replaces ? { replaces: old.text } : {}),
    });
  });

  list(reply.lessons, 'lessons').forEach((item, i) => {
    const where = `lessons[${i}]`;
    const old = target(item, 'lesson', where);
    if (old && !old.proven) edits.unproven++;
    if (old && item.op === 'remove') {
      if (old.proven)
        edits.lessons.remove.push({ domain: old.note, lesson: old.text });
      return;
    }
    const domain = old?.note ?? text(item.domain, MAX_TITLE, where);
    const lesson = text(item.text, MAX_TEXT, where);
    const appliesTo = String(item.appliesTo ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TEXT);
    if (
      domain.toLowerCase() === LESSONS_ROOT_TITLE.toLowerCase() ||
      findSecret(`${domain}\n${lesson}\n${appliesTo}`)
    )
      return;
    edits.lessons.create.push({
      domain,
      lesson,
      appliesTo,
      ...(old?.proven ? { replaces: old.text } : {}),
    });
  });

  list(reply.feedback, 'feedback').forEach((item, i) => {
    const where = `feedback[${i}]`;
    const { line } = known(item.target, 'lesson', where);
    const outcome = item.outcome as LessonOutcome;
    if (!OUTCOMES.has(outcome)) invalid(where, 'unknown outcome');
    edits.feedback.push({ domain: line.note, lesson: line.text, outcome });
  });

  edits.facts.create.splice(MAX_FACT_OPS);
  edits.facts.delete.splice(MAX_FACT_OPS);
  edits.lessons.create.splice(MAX_LESSON_OPS);
  edits.lessons.remove.splice(MAX_LESSON_OPS);
  edits.feedback.splice(MAX_FEEDBACK);
  return edits;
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
/** What the gate reads of the task, and of the final answer. */
const MAX_GATE = 2_000;
const MAX_LOG = 12_000;

type RunInput = Omit<ExtractionInput, 'today' | 'facts' | 'lessons'>;

/** A message the person sent mid-run, as the server writes it in the log. */
const SENT = /^✉ You sent: /m;

/**
 * Whether a run is read without asking the gate, since it plainly may change
 * memory: the person answered a question or sent a message, or the final
 * answer reports on the lessons the run was given.
 */
export function surelyRead(run: RunInput): boolean {
  return (
    run.questions.length > 0 ||
    SENT.test(run.log) ||
    /\blessons?\b/i.test(run.result ?? '')
  );
}

function askedSection(run: RunInput, max = MAX_INSTRUCTIONS): string {
  return `## What the user asked the agent to do\n${
    run.title ? `${run.title}\n\n` : ''
  }${run.instructions.slice(0, max)}`;
}

function answerSection(run: RunInput, max = MAX_RESULT): string {
  return `## The agent's final answer\n${(run.result ?? '').slice(0, max) || '(none)'}`;
}

/**
 * What the gate reads of a run: the start of the task and of the final
 * answer. The transcript is left out, or the gate would cost nearly as
 * much as the extraction it is there to save.
 */
export function gateContent(run: RunInput): string {
  return maskSecrets(
    `${askedSection(run, MAX_GATE)}\n\n${answerSection(run, MAX_GATE)}`
  ).text;
}

/**
 * What a run left to learn from, bounded, with any secret in it blanked: the
 * model has no use for a token, and can't copy one it never saw. The
 * extraction reads it, and a quote used as evidence has to be in it.
 */
export function runRecord(input: RunInput): string {
  const { log } = input;
  const sections = [
    askedSection(input),
    `## The agent's questions and the user's answers\n${
      input.questions.length
        ? input.questions.map(q => `Q: ${q.text}\nA: ${q.answer}`).join('\n\n')
        : '(none)'
    }`,
    answerSection(input),
    `## End of the run's transcript\n${
      (log.length > MAX_LOG ? `…${log.slice(-MAX_LOG)}` : log) || '(empty)'
    }`,
  ];
  return maskSecrets(sections.join('\n\n')).text;
}

/** What the extraction prompt reads: the run, then memory by line id. */
export function extractionContent(input: ExtractionInput): string {
  const known = knownMemory(input.facts, input.lessons);
  const memory =
    `## Facts already in memory\n${known.facts || '(none yet)'}\n\n` +
    `## Lessons already kept\n${known.lessons || '(none yet)'}`;
  return `Today: ${input.today}\n\n${runRecord(input)}\n\n${maskSecrets(memory).text}`;
}

/**
 * Whether the gate's answer lets the extraction be skipped: a plain "no".
 * Anything else, an answer it didn't understand included, means yes.
 */
export function gateSaysNo(value: unknown): boolean {
  return (value as { answer?: unknown } | null)?.answer === 'no';
}
