/**
 * Suspending a run that waits on the person: once a question has been open
 * for `suspendAfterMs` (the server's registry.suspendWaitingMinutes), Claude
 * Code is closed and the job's slot given back. The answer queues the job
 * again, and the claim that follows resumes the same session.
 *
 * What the resume needs stays on the work volume: Claude Code's own session,
 * the job's directory (its checkout as the agent left it), and in that
 * directory `suspended.json`, written here.
 */
import { constants } from 'node:fs';
import { open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

import {
  type AutomationStep,
  type NotesGraphApi,
  NotesGraphError,
  type Question,
} from './api';
import type { Approval, Asked } from './approval-gate';
import { type Placeholders, runSteps, type ShellEnv } from './automation';
import type { RecordedChanges } from './changes';
import type { Lookup, ResearchLoop } from './query-log';
import type { GateState } from './verify-gate';
import { removeJobDir } from './workdir';

/** The question a run was suspended on. */
export interface OpenQuestion {
  id: string;
  kind: 'question' | 'permission';
  text: string;
  /** Whom it was put to, when not simply the person: a role in a plan. */
  to?: string;
  /** For a permission: the call it is about. */
  tool?: ToolCall;
  /** For a push held back: the file versions it is about (push-guard.ts). */
  push?: string[];
  /** The held tool call a yes opens (approval-gate.ts). */
  approves?: Asked;
}

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
}

/** What `suspended.json` holds. */
export interface SuspendedRun {
  version: 1;
  jobId: string;
  workspaceId: string;
  question: OpenQuestion;
  suspendedAt: number;
  sessionId: string | null;
  cwd: string;
  /** The checkout's top folder, for a plan step's branch. */
  top: string | null;
  /** The commit the run's changes count from. */
  base: string | null;
  turns: number;
  /** Whether the run was past its turn limit, writing its final answer. */
  wrappingUp: boolean;
  costUsd: number | null;
  tokens: number | null;
  decisions: number;
  /** Paid tools the person already said yes to. */
  paidApproved?: string[];
  /** A research run's searches and fetches so far. */
  lookups?: Lookup[];
  /** Its rounds of searching again, and the gaps it closed. */
  research?: ResearchLoop;
  /** Gated calls the person approved that have not run (approval-gate.ts). */
  approvals?: Approval[];
  /** File versions the person agreed to push (push-guard.ts). */
  pushes?: string[];
  changes: RecordedChanges;
  gate: GateState;
  /** To clean up after a job that is stopped while suspended. */
  teardown: { steps: AutomationStep[]; values: Placeholders };
}

/** Thrown by runJob: the run is closed, its directory kept, the question open. */
export class RunSuspended extends Error {
  constructor(readonly questionId: string) {
    super('the run is suspended until its question is answered');
  }
}

/**
 * Decides whether a run can be closed while it waits, and remembers on what.
 * It can only when nothing but the waiting call is going on: another tool
 * call, a subagent or a background task would be lost with the process.
 */
export class Suspender {
  /** Set once the run is being closed. */
  question: OpenQuestion | null = null;
  /** The main agent's turns so far, those before a suspension included. */
  turns: number;
  private readonly open = new Set<string>();
  private background = 0;
  private lastMessageId: string | undefined;

  constructor(
    /** How long a question may stay open; null never suspends. */
    readonly afterMs: number | null,
    private readonly close: () => Promise<void>,
    turnsBefore = 0
  ) {
    this.turns = turnsBefore;
  }

  /** Every message the run sends, in order. */
  feed(message: SDKMessage): void {
    const event = message as {
      type: string;
      subtype?: string;
      parent_tool_use_id?: string | null;
      tasks?: unknown[];
      message?: { id?: string; content?: unknown };
    };
    if (
      event.type === 'system' &&
      event.subtype === 'background_tasks_changed'
    ) {
      this.background = event.tasks?.length ?? 0;
      return;
    }
    if (event.type !== 'assistant' && event.type !== 'user') return;
    if (event.type === 'assistant' && !event.parent_tool_use_id) {
      // One turn can arrive as several messages, a content block each.
      const id = event.message?.id;
      if (!id || id !== this.lastMessageId) this.turns += 1;
      this.lastMessageId = id;
    }
    const content = event.message?.content;
    if (!Array.isArray(content)) return;
    for (const part of content as {
      type?: string;
      id?: string;
      tool_use_id?: string;
    }[]) {
      if (part.type === 'tool_use' && part.id) this.open.add(part.id);
      if (part.type === 'tool_result' && part.tool_use_id)
        this.open.delete(part.tool_use_id);
    }
  }

  /** Close the run on `question` if it has waited long enough and can be. */
  suspend(question: OpenQuestion, waitedMs: number, openCalls = 1): boolean {
    if (this.afterMs === null || waitedMs < this.afterMs) return false;
    if (this.question || this.open.size !== openCalls || this.background)
      return false;
    this.question = question;
    this.close().catch(() => {});
    return true;
  }
}

const FILE = 'suspended.json';

export const jobPath = (workRoot: string, jobId: string) =>
  join(workRoot, 'jobs', jobId);

export async function saveSuspended(
  workRoot: string,
  run: SuspendedRun
): Promise<void> {
  const file = join(jobPath(workRoot, run.jobId), FILE);
  // Renamed into place, so a crash mid-write leaves no half a file. Made anew
  // (`wx`): the agent can write here, and might have put a symlink there.
  await rm(`${file}.new`, { recursive: true, force: true });
  await writeFile(`${file}.new`, JSON.stringify(run), {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(`${file}.new`, file);
}

/**
 * A file this process wrote. The agent can write in the same directory, and
 * what this file says is believed (the pushes a person approved, say), so a
 * symlink or another user's file is not read.
 */
async function readOwn(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid?.()) {
      throw new Error(`${path} is not the runner's`);
    }
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

/** The run's saved state; null when it was not suspended here. */
export async function readSuspended(
  workRoot: string,
  jobId: string
): Promise<SuspendedRun | null> {
  try {
    const run = JSON.parse(
      await readOwn(join(jobPath(workRoot, jobId), FILE))
    ) as SuspendedRun;
    return run.version === 1 && run.jobId === jobId ? run : null;
  } catch {
    return null;
  }
}

/** The run is going on: a crash from here starts it over, as any other. */
export const forgetSuspended = (workRoot: string, jobId: string) =>
  rm(join(jobPath(workRoot, jobId), FILE), { force: true });

/** A suspended run that will not go on: its teardown, then its directory. */
export async function discardSuspended(
  workRoot: string,
  jobId: string,
  shellFor: (jobId: string, dir: string) => ShellEnv,
  say: (line: string) => void,
  /** Which of its teardown steps may run (push-guard.ts). */
  stepsFor: (run: SuspendedRun, shell: ShellEnv) => Promise<AutomationStep[]>
): Promise<void> {
  const run = await readSuspended(workRoot, jobId);
  if (!run) return;
  const dir = jobPath(workRoot, jobId);
  const shell = shellFor(jobId, dir);
  shell.env.AGENT_CWD = run.cwd;
  try {
    await runSteps(
      'teardown',
      await stepsFor(run, shell),
      run.teardown.values,
      shell,
      say
    ).catch(() => {});
  } finally {
    shell.close?.();
  }
  await removeJobDir(dir, shell.user);
}

const ENDED = new Set(['done', 'error', 'cancelled', 'moved']);

/**
 * Clean up after jobs that ended while suspended: nobody claims a stopped
 * job again, so nothing else would remove its checkout.
 */
export async function sweepSuspended(
  workRoot: string,
  api: NotesGraphApi,
  shellFor: (jobId: string, dir: string) => ShellEnv,
  log: (line: string) => void,
  stepsFor: Parameters<typeof discardSuspended>[4]
): Promise<void> {
  const ids = await readdir(join(workRoot, 'jobs')).catch(() => []);
  for (const id of ids) {
    const run = await readSuspended(workRoot, id);
    if (!run) continue;
    let ended: boolean;
    try {
      ended = ENDED.has((await api.getJob(run.workspaceId, id)).status);
    } catch (err) {
      ended = err instanceof NotesGraphError && err.status === 404;
    }
    if (!ended) continue;
    await discardSuspended(workRoot, id, shellFor, log, stepsFor);
    log(`removed ${id}: it ended while suspended`);
  }
}

/** Longest tool input repeated to the model; past it the session has it. */
const MAX_INPUT = 20_000;

const howLong = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 2) return 'a moment';
  if (minutes < 120) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
};

/** The question and what came of it, for a run that goes on. */
export function answerNote(open: OpenQuestion, answer: Question): string {
  if (open.push) {
    return (
      `A push was held for the user. ${open.text}\n` +
      `The answer: ${answer.answer ?? '(empty)'}\n` +
      'Nothing has been pushed yet. If they agreed, push again, or just ' +
      'finish if the runner pushes this branch for you. If not, take those ' +
      'changes out or do what they say.'
    );
  }
  if (open.kind === 'question') {
    return (
      `You asked: ${open.text}\n` +
      `The answer: ${answer.answer ?? '(empty)'}\n` +
      "Don't ask it again."
    );
  }
  const name = open.tool?.name ?? 'a tool';
  const json = JSON.stringify(open.tool?.input ?? {});
  const call =
    json.length <= MAX_INPUT ? `${name} with this input:\n${json}` : name;
  if (answer.allowed) {
    return (
      `You asked for permission to call ${call}\n` +
      'The user allowed it, but the call has not run. If you still need it, ' +
      'make the same call with the same input now; it goes through without asking.'
    );
  }
  return (
    `You asked for permission to call ${call}\n` +
    'The user denied this, and the call has not run.' +
    (answer.answer ? ` They said: ${answer.answer}` : '')
  );
}

/** What the run is told first when it goes on. */
export function resumePrompt(
  run: SuspendedRun,
  answer: Question,
  /** The task's own prompt, when the session is gone and the run starts over. */
  startOver?: string
): string {
  const note = answerNote(run.question, answer);
  const paused = howLong(Date.now() - run.suspendedAt);
  if (startOver === undefined) {
    return (
      `This run was closed for ${paused} while your last question waited for ` +
      `an answer. It goes on now where it stopped.\n\n${note}\n\n` +
      'Go on with the task.'
    );
  }
  return (
    `${startOver}\n\n---\nAn earlier session of this run already worked on ` +
    'this. It was closed while a question waited for an answer, and its ' +
    'conversation is lost. The files it changed are still in your working ' +
    'directory, and notes it wrote are in NotesGraph: look at both before ' +
    `redoing anything.\n\n${note}`
  );
}

/** Whether a call is the one the person allowed. Its description may differ. */
export function sameCall(a: ToolCall, b: ToolCall): boolean {
  if (a.name !== b.name) return false;
  if (a.name !== 'Bash') return isDeepStrictEqual(a.input, b.input);
  const { description: _a, ...left } = a.input;
  const { description: _b, ...right } = b.input;
  return isDeepStrictEqual(left, right);
}
