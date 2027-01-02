/**
 * End a run on what its checks said, not on the model saying "done". A run
 * about to stop is sent back when:
 *
 *   - it edited code (or passes a review) and a test, typecheck or lint
 *     command that failed has not passed since;
 *   - it edited code in its checkout and no such command passed after the
 *     last edit;
 *   - it reviews a plan's code and passes it, and no such command passed in
 *     the run at all;
 *   - its last tool call that changes something failed (once only).
 *
 * After MAX_ROUNDS the stop is let through and the run is marked unverified,
 * or fails when it is such a review (run-job.ts). "Not verified: <why>" ends
 * it sooner only when it was already sent back, no check is failing and it
 * passes no work unchecked: that is for checks that can't run here. Adapted from
 * LifeOS's VerificationGate (danielmiessler/LifeOS hooks/VerificationGate.hook.ts).
 *
 * A check left running in the background counts when it ends, with the exit
 * code Claude Code gives it, not when it starts.
 *
 * It also keeps the score of the last mutation check (scripts/mutate.mjs) the
 * run did, for its answer. The score does not send the run back.
 *
 * wf keeps the same rules for runs on a device (workflow/deploy/loop_gate.py).
 */
import { extname, isAbsolute, relative, resolve } from 'node:path';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { type JobFiles, ownFiles } from './agent-user';
import { type Check, checksIn, covers } from './check-command';
import { short } from './narrate';

/** How often a loop (fixing, researching) is sent back before it ends anyway. */
export const MAX_ROUNDS = 3;

const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** Files whose edits need no test run: prose, data and logs. */
const NOT_CODE = new Set([
  '',
  '.md',
  '.mdx',
  '.markdown',
  '.txt',
  '.rst',
  '.csv',
  '.tsv',
  '.log',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
]);

/** Output that says a check failed even though the command exited 0 (a pipe to `tail`). */
const FAILED_OUTPUT =
  /\bFAIL(ED)?\b|\berror TS\d+|\b[1-9]\d* (failed|failing)\b|\bTests?:?\s+[1-9]\d* failed/;

/** Shell commands whose non-zero exit is an answer, not a failure (no match, no file). */
const LOOKUP_COMMAND =
  /^\s*(rg|grep|egrep|fgrep|find|ls|test|\[|which|command -v|git (grep|diff|log|show|status|ls-files|rev-parse|merge-base|cat-file))\b/;

/** NotesGraph and other MCP tools that write something, by the verb they start with. */
const WRITE_VERB =
  /^(create|update|append|link|delete|file|write|upload|set|draw|reply|start|report|move|add|remove|send|post)(_|$)/;

/** A tool's own check: the automation's run_tests / typecheck / lint. */
const CHECK_TOOL = /__(run_tests|typecheck|lint|test)$/;

/** The mutation check, and the score it prints last (scripts/lib/mutate.mjs). */
const MUTATE_COMMAND = /\bmutate\.mjs\b/;
const MUTATE_SCORE = /^mutate: killed \d+ of \d+\b.*$/gm;

/** The last score a mutation check printed, or null when it printed none. */
export const mutationScore = (printed: string) =>
  [...printed.matchAll(MUTATE_SCORE)].at(-1)?.[0].trim() ?? null;

/** The answer the send-back asks for when a check can't run here. */
const NOT_VERIFIED = /\bnot verified\b\W*:/i;

const VERDICT = /^\W*VERDICT:\s*(PASS|FAIL)\b/gim;

/** A plan's check step passing the work: its last verdict, as plans/spec.ts reads it. */
const passesReview = (answer: string) =>
  [...answer.matchAll(VERDICT)].at(-1)?.[1].toUpperCase() === 'PASS';

/** The check never ran: its tool isn't installed here. */
const NOT_INSTALLED = /\bcommand not found\b|\bexit code 127\b/i;

const commandOf = (input: unknown) => {
  const command = (input as { command?: unknown } | null)?.command;
  return typeof command === 'string' ? command : '';
};

const fileOf = (input: unknown) => {
  const fields = (input ?? {}) as {
    file_path?: unknown;
    notebook_path?: unknown;
  };
  const path = fields.file_path ?? fields.notebook_path;
  return typeof path === 'string' ? path : '';
};

const responseText = (response: unknown): string => {
  if (typeof response === 'string') return response;
  if (response && typeof response === 'object') {
    const { stdout, stderr } = response as {
      stdout?: unknown;
      stderr?: unknown;
    };
    if (typeof stdout === 'string' || typeof stderr === 'string') {
      return `${stdout ?? ''}\n${stderr ?? ''}`;
    }
  }
  return JSON.stringify(response ?? '');
};

/** The background task a shell command was left running as, if it was. */
const backgroundTask = (response: unknown) => {
  const id = (response as { backgroundTaskId?: unknown } | null)
    ?.backgroundTaskId;
  return typeof id === 'string' ? id : '';
};

/**
 * What Claude Code said of each background task that ended, by its id. It
 * queues a notice for the model, and the transcript has it whether the run was
 * waiting or at work.
 */
async function endedTasks(
  transcript: string,
  files: JobFiles
): Promise<Map<string, string>> {
  const ended = new Map<string, string>();
  const lines = (await textOf(transcript, files)).split('\n');
  for (const line of lines) {
    if (!line.includes('<task-notification>')) continue;
    let row: { type?: unknown; content?: unknown };
    try {
      row = JSON.parse(line);
    } catch {
      continue; // half written
    }
    if (row.type !== 'queue-operation' || typeof row.content !== 'string') {
      continue;
    }
    const id = /<task-id>([^<]+)<\/task-id>/.exec(row.content)?.[1];
    if (id) ended.set(id, row.content);
  }
  return ended;
}

/** A file the run wrote, whatever its size; nothing when it can't be read. */
const textOf = (path: string, files: JobFiles) =>
  files.read(path, Infinity).then(
    bytes => bytes.toString(),
    () => ''
  );

const TASK_PASSED = /<status>completed<\/status>[\s\S]*\(exit code 0\)/;
const TASK_FAILED = /<status>failed<\/status>/;
const TASK_OUTPUT = /<output-file>([^<]+)<\/output-file>/;

/** The checks a tool call ran: none for most calls. */
function checksOf(tool: string, input: unknown): Check[] {
  if (tool === 'Bash') return checksIn(commandOf(input));
  if (!CHECK_TOOL.test(tool)) return [];
  const targets = Object.values(input ?? {})
    .flat()
    .filter((value): value is string => typeof value === 'string');
  return [{ kind: tool, targets, filters: [], command: tool }];
}

/** A file in the run's checkout whose edit needs a test run. */
export function isCodeFile(path: string, cwd: string): boolean {
  if (!path) return false;
  const full = isAbsolute(path) ? path : resolve(cwd, path);
  const rel = relative(cwd, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false;
  return !NOT_CODE.has(extname(full).toLowerCase());
}

/** Whether a failed call is one that matters to the answer. */
function failureCounts(tool: string, input: unknown): boolean {
  if (tool === 'Bash') return !LOOKUP_COMMAND.test(commandOf(input));
  if (FILE_TOOLS.has(tool)) return true;
  return tool.startsWith('mcp__') && WRITE_VERB.test(tool.split('__').pop()!);
}

export interface GateState {
  editedSinceCheck: string | null;
  lastFailure: { tool: string; error: string } | null;
  /** Whether the run changed code at all. */
  edited: boolean;
  /** Checks that failed and have not passed since. */
  failing: Check[];
  /** Times it was sent back. */
  rounds: number;
  /** Whether it reviews code: a plan step that only reads what others changed. */
  reviews: boolean;
  /** Whether a check has passed in it at all. */
  checked: boolean;
  /** The last mutation check's score line, as it printed it. */
  mutation: string | null;
}

export class VerifyGate {
  /** Why the run ended unverified, once it has; null while it hasn't. */
  unverified: string | null = null;
  /** Out of turns, writing its last answer: nothing is sent back any more. */
  wrappingUp = false;
  /** The last code file edited since a check last passed. */
  private editedSinceCheck: string | null = null;
  private lastFailure: { tool: string; error: string } | null = null;
  private edited = false;
  private failing: Check[] = [];
  private rounds = 0;
  private readonly reviews: boolean;
  private checked: boolean;
  /** The last mutation check's score line: said in the answer, never a send-back. */
  mutation: string | null;
  /** Mutation checks left running in the background, by task. */
  private readonly mutating = new Set<string>();
  /**
   * Checks still running, by task, and whether code was edited meanwhile. Not
   * in the state: they end with the process a suspended run leaves behind.
   */
  private readonly background = new Map<
    string,
    { checks: Check[]; edited: boolean }
  >();

  constructor(
    private readonly cwd: string,
    /** Where a suspended run's gate stood (suspend.ts), or what a new run is. */
    before?: Partial<GateState>,
    /** Reads what the run wrote, as the user the run has. */
    private readonly files: JobFiles = ownFiles
  ) {
    // Partial: a run suspended by an older runner lacks the newer fields.
    this.editedSinceCheck = before?.editedSinceCheck ?? null;
    this.lastFailure = before?.lastFailure ?? null;
    this.edited = before?.edited ?? !!this.editedSinceCheck;
    this.failing = before?.failing ?? [];
    this.rounds = before?.rounds ?? 0;
    this.reviews = before?.reviews ?? false;
    this.checked = before?.checked ?? false;
    this.mutation = before?.mutation ?? null;
  }

  state(): GateState {
    return {
      editedSinceCheck: this.editedSinceCheck,
      lastFailure: this.lastFailure,
      edited: this.edited,
      failing: this.failing,
      rounds: this.rounds,
      reviews: this.reviews,
      checked: this.checked,
      mutation: this.mutation,
    };
  }

  /** Whether `answer` passes code no check of this run has passed on. */
  unbackedPass(answer: string): boolean {
    return this.reviews && !this.checked && passesReview(answer);
  }

  /**
   * Failing checks that count: the run's own once it changed code, and a
   * reviewer's when it passes the work. A run that only reports on failing
   * tests has done its job.
   */
  private red(answer: string): Check[] {
    return this.edited || passesReview(answer) ? this.failing : [];
  }

  /** What is unchecked right now, worded for the model; [] when nothing is. */
  problems(answer = ''): string[] {
    const found = this.red(answer).map(
      check =>
        `\`${short(check.command, 200)}\` failed and has not passed since`
    );
    if (this.editedSinceCheck) {
      found.push(
        `you edited ${this.editedSinceCheck} and no test, typecheck or lint command has passed since your last code edit`
      );
    }
    if (this.unbackedPass(answer)) {
      found.push(
        'your verdict is PASS but no test, typecheck or lint command has passed in this run'
      );
    }
    if (this.lastFailure) {
      found.push(
        `your last ${this.lastFailure.tool} call failed (${short(this.lastFailure.error, 200)})`
      );
    }
    return found;
  }

  private failed(checks: Check[]) {
    this.failing = [
      ...this.failing.filter(old => !checks.some(now => covers(now, old))),
      ...checks,
    ];
  }

  private passed(checks: Check[]) {
    this.editedSinceCheck = null;
    this.checked = true;
    this.failing = this.failing.filter(
      old => !checks.some(now => covers(now, old))
    );
  }

  /** Count the background checks that have ended since the last hook. */
  private async settle(transcript: string) {
    if (!this.background.size && !this.mutating.size) return;
    for (const [task, told] of await endedTasks(transcript, this.files)) {
      if (!this.background.has(task) && !this.mutating.has(task)) continue;
      const output = TASK_OUTPUT.exec(told)?.[1];
      const printed = output ? await textOf(output, this.files) : '';
      if (this.mutating.delete(task)) {
        this.mutation = mutationScore(printed) ?? this.mutation;
      }
      // Taken after the read: a hook running beside this one may have had it.
      const run = this.background.get(task);
      if (!run) continue;
      this.background.delete(task);
      const passed = TASK_PASSED.test(told);
      if (
        (passed && FAILED_OUTPUT.test(printed)) ||
        (TASK_FAILED.test(told) && !NOT_INSTALLED.test(told))
      ) {
        this.failed(run.checks);
      } else if (passed && !run.edited) {
        this.passed(run.checks);
      }
    }
  }

  private readonly afterTool: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    await this.settle(input.transcript_path);
    const { tool_name: tool, tool_input: toolInput } = input;
    const checks = checksOf(tool, toolInput);
    const task = backgroundTask(input.tool_response);
    if (tool === 'Bash' && MUTATE_COMMAND.test(commandOf(toolInput))) {
      if (task) this.mutating.add(task);
      else {
        const score = mutationScore(responseText(input.tool_response));
        this.mutation = score ?? this.mutation;
      }
    }
    if (FILE_TOOLS.has(tool)) {
      const path = fileOf(toolInput);
      if (isCodeFile(path, this.cwd)) {
        this.editedSinceCheck = relative(this.cwd, resolve(this.cwd, path));
        this.edited = true;
        // Each may have read the code before this edit.
        for (const run of this.background.values()) run.edited = true;
      }
    } else if (checks.length && task) {
      this.background.set(task, { checks, edited: false });
    } else if (checks.length) {
      if (FAILED_OUTPUT.test(responseText(input.tool_response))) {
        this.failed(checks);
      } else {
        this.passed(checks);
      }
    }
    // A subagent's calls don't say how the main run's last step went.
    if (!input.agent_id) this.lastFailure = null;
    return {};
  };

  private readonly afterFailure: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUseFailure') return {};
    if (input.is_interrupt) return {};
    await this.settle(input.transcript_path);
    const checks = checksOf(input.tool_name, input.tool_input);
    if (checks.length && !NOT_INSTALLED.test(input.error)) {
      this.failed(checks);
      // Said once, as the failing check, when it counts at all.
      if (this.edited) {
        if (!input.agent_id) this.lastFailure = null;
        return {};
      }
    }
    if (input.agent_id) return {};
    if (!failureCounts(input.tool_name, input.tool_input)) {
      this.lastFailure = null;
      return {};
    }
    // The run was stopped from NotesGraph; that is not the model's to fix.
    if (input.error.startsWith('Stop:')) return {};
    this.lastFailure = { tool: input.tool_name, error: input.error };
    return {};
  };

  private readonly beforeStop: HookCallback = async input => {
    if (input.hook_event_name !== 'Stop') return {};
    // Paused for background work, not done.
    if (input.background_tasks?.length) return {};
    await this.settle(input.transcript_path);
    // An earlier stop may have been turned down by another hook since.
    this.unverified = null;
    const answer = input.last_assistant_message ?? '';
    const problems = this.problems(answer);
    if (!problems.length) return {};
    const summary = problems.join('; ');
    const red = this.red(answer).length > 0;
    const unbacked = this.unbackedPass(answer);
    const cap = red || unbacked || this.editedSinceCheck ? MAX_ROUNDS : 1;
    const cannotCheck =
      !red && !unbacked && this.rounds > 0 && NOT_VERIFIED.test(answer);
    if (this.wrappingUp || this.rounds >= cap || cannotCheck) {
      this.unverified = summary;
      return {};
    }
    this.rounds += 1;
    return {
      decision: 'block',
      reason:
        `Before you stop (round ${this.rounds} of ${cap}): ${summary}. ` +
        (red
          ? 'Fix the cause and run the failed command again, the same way: ' +
            'another check passing does not count for it. Do not weaken or ' +
            'skip a test to get there. If you cannot fix it, your answer ' +
            'must say what still fails.'
          : unbacked
            ? 'Run the checks for this work yourself and wait for them to ' +
              'end. If one fails because of the work, the verdict is FAIL. If ' +
              'none can run here, do not pass the work: say why. Then give ' +
              'your full answer again.'
            : 'Run the tests or typecheck for what you changed and fix what ' +
              "fails, or retry the failed step. If it can't be checked here, " +
              'say so plainly in your answer ("Not verified: <why>") and stop.'),
    };
  };

  hooks(): Options['hooks'] {
    return {
      PostToolUse: [{ hooks: [this.afterTool] }],
      PostToolUseFailure: [{ hooks: [this.afterFailure] }],
      Stop: [{ hooks: [this.beforeStop] }],
    };
  }
}

/** Several hook sets as one: each event runs every set's matchers. */
export function mergeHooks(
  ...sets: Options['hooks'][]
): NonNullable<Options['hooks']> {
  const merged: NonNullable<Options['hooks']> = {};
  for (const set of sets) {
    for (const [event, matchers] of Object.entries(set ?? {})) {
      const key = event as keyof typeof merged;
      merged[key] = [...(merged[key] ?? []), ...(matchers ?? [])];
    }
  }
  return merged;
}
