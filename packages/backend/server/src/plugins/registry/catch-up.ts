/**
 * Catching a person up on a run or a plan. Every decision that waits on them
 * comes first, with the pick, the options and what it rests on, so the reply
 * alone is enough to decide; then each thread under one fixed tag, where a
 * thread that found nothing says so (a null result is a finding); then one
 * next move. A plan run is read the same way (plans/catch-up.ts).
 */
import { HANDOFF_KIND } from '../../models/registry-job';
import type { JobDto } from './jobs';
import {
  minutes,
  QUIET_MAX_MS,
  RUN_KIND_NAMES,
  type RunKind,
  runKind,
  sideEffects,
} from './run-progress';

export const THREAD_TAGS = [
  'done',
  'waiting on you',
  'blocked',
  'running',
  'dropped',
] as const;
export type ThreadTag = (typeof THREAD_TAGS)[number];

/** A decision only the person can make. */
export interface Waiting {
  /** What has to be decided, as it was asked. */
  question: string;
  /** The answer the asker recommends; null when it named none. */
  pick: string | null;
  options: string[];
  /** What the decision rests on: the question's detail, the documents to read. */
  evidence: string | null;
  /** The thread it holds up. */
  from: string;
}

export interface Thread {
  name: string;
  tag: ThreadTag;
  detail: string;
}

export interface CatchUp {
  waiting: Waiting[];
  threads: Thread[];
  next: string;
}

/** How agents mark the option they would pick (ask_user's description says so). */
const RECOMMENDED = /\s*\(recommended\)\s*$/i;

export const withoutMark = (option: string) => option.replace(RECOMMENDED, '');

/** The option the asker marked "(Recommended)", without the mark. */
export function pickOf(options: string[]): string | null {
  const marked = options.find(option => RECOMMENDED.test(option));
  return marked === undefined ? null : withoutMark(marked);
}

/** The first line of a text, clipped; null for none. */
export function firstLine(text: string | null | undefined, max = 160) {
  const line = (text ?? '')
    .split('\n')
    .map(part => part.trim())
    .find(Boolean);
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const jobName = (job: JobDto) => job.title?.trim() || job.agentName || job.id;

const openQuestions = (job: JobDto) =>
  (job.questions ?? []).filter(question => !question.answeredAt);

/** Open questions put to the person; a hand-off waits on another run. */
const askingYou = (job: JobDto) =>
  openQuestions(job).filter(question => question.kind !== HANDOFF_KIND);

function waitingOn(job: JobDto): Waiting[] {
  return askingYou(job).map(question => ({
    question: question.text,
    pick: pickOf(question.options),
    options: question.options.map(withoutMark),
    evidence: firstLine(question.detail, 400),
    from: jobName(job),
  }));
}

export interface CatchUpOptions {
  /** How long each kind of run may go without side effects (run-progress.ts). */
  quietLimits?: Record<RunKind, number>;
  now?: Date;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * A run as one thread. Its latest lifecycle record says where it is; whether
 * a running one is stuck comes from what it did.
 */
export function jobThread(job: JobDto, options: CatchUpOptions = {}): Thread {
  const name = jobName(job);
  const thread = (tag: ThreadTag, detail: string) => ({ name, tag, detail });
  const now = options.now ?? new Date();
  const state = job.state ?? job.status;
  switch (state) {
    case 'done':
      return thread(
        'done',
        firstLine(job.result) ?? 'found nothing: it ended without a result'
      );
    case 'error':
    case 'blocked':
      return thread(
        'blocked',
        firstLine(job.error) ?? 'failed, without a reason'
      );
    case 'cancelled':
      return thread('dropped', firstLine(job.error) ?? 'stopped');
    case 'moved':
      return thread('running', `moved; it goes on as run ${job.movedTo}`);
    case 'queued':
      return thread('running', 'queued, not started yet');
    case 'held':
      return thread(
        'running',
        job.runAfter
          ? `held until ${new Date(job.runAfter * 1000).toISOString()}`
          : 'held'
      );
  }
  const open = askingYou(job);
  // The questions are read just before the record, so either can be ahead.
  if (state === 'waiting' || open.length) {
    const since =
      state === 'waiting' && job.stateSince
        ? `, waiting for ${minutes(now.getTime() - job.stateSince * 1000)}`
        : '';
    return thread(
      'waiting on you',
      `${plural(Math.max(open.length, 1), 'question')} open${since}`
    );
  }
  if (openQuestions(job).length) {
    return thread('running', 'waiting on another role to answer its question');
  }
  const kind = runKind(job);
  const quietMs = options.quietLimits?.[kind] ?? QUIET_MAX_MS;
  const lastAt =
    sideEffects(job.log ?? '', kind).lastAt ??
    (job.startedAt ? new Date(job.startedAt * 1000) : null);
  const quietFor = lastAt ? now.getTime() - lastAt.getTime() : 0;
  if (job.log !== undefined && quietFor > quietMs) {
    return thread(
      'blocked',
      `no tool calls, commits, note writes or questions for ${minutes(quietFor)}, past the ${minutes(quietMs)} a ${RUN_KIND_NAMES[kind]} usually takes`
    );
  }
  return thread(
    'running',
    lastAt ? `last did something ${minutes(quietFor)} ago` : 'running'
  );
}

/**
 * One next move: the first decision waiting, else the first blocked thread,
 * else nothing to do while threads run, else read what came back.
 */
export function nextMove(waiting: Waiting[], threads: Thread[]): string {
  if (waiting.length) {
    const more = waiting.length > 1 ? ` (and ${waiting.length - 1} more)` : '';
    return `Decide: ${waiting[0].question}${more}`;
  }
  const blocked = threads.find(thread => thread.tag === 'blocked');
  if (blocked) return `Look at ${blocked.name}: ${blocked.detail}`;
  const running = threads.filter(thread => thread.tag === 'running').length;
  if (running) {
    return `Nothing needs you now; ${plural(running, 'thread is', 'threads are')} still running.`;
  }
  return 'Everything has ended: read the results above.';
}

/**
 * A run and the runs it started (start_agent_run, or a plan's steps), as a
 * catch-up: the run first, then each run it started.
 */
export function jobCatchUp(
  job: JobDto,
  started: JobDto[],
  options: CatchUpOptions = {}
): CatchUp {
  const runs = [job, ...started];
  const waiting = runs.flatMap(waitingOn);
  const threads = runs.map(run => jobThread(run, options));
  return { waiting, threads, next: nextMove(waiting, threads) };
}

export function catchUpText(catchUp: CatchUp): string {
  const lines: string[] = [];
  if (catchUp.waiting.length) {
    lines.push(`Waiting on you (${catchUp.waiting.length}):`);
    catchUp.waiting.forEach((item, i) => {
      lines.push(`${i + 1}. ${item.question}`);
      const pick = `   Pick: ${item.pick ?? 'none given'}`;
      lines.push(
        item.options.length
          ? `${pick} · Options: ${item.options.join(' / ')}`
          : pick
      );
      if (item.evidence) lines.push(`   Evidence: ${item.evidence}`);
      lines.push(`   From: ${item.from}`);
    });
  } else {
    lines.push('Waiting on you: nothing.');
  }
  lines.push('', 'Threads:');
  for (const thread of catchUp.threads) {
    lines.push(`- [${thread.tag}] ${thread.name}: ${thread.detail}`);
  }
  lines.push('', `Next: ${catchUp.next}`);
  return lines.join('\n');
}
