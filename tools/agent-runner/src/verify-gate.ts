/**
 * When a run's loop may end: when its check passes, or after MAX_SEND_BACKS
 * rounds, and never because the model says it is done. A run that stops is
 * sent back while
 *
 *   - it edited code and no test, typecheck or lint command passed after the
 *     last edit, or one of them failed the last time it ran (a fix loop);
 *   - it passes a plan step's work with "VERDICT: PASS" and its own checks
 *     failed, or none ran (a review loop; the plan caps the rounds of fixes);
 *   - its gap ledger leaves out lookups that came back empty (a research
 *     loop, see GapCheck).
 *
 * All three share one count. Out of rounds, the run ends marked unverified,
 * and a PASS its checks don't back fails the run.
 *
 * A failed last write is not a loop: it is sent back once, and not at all
 * when the answer owns up to it, since retrying a write can do it twice.
 *
 * This checks the tool calls that happened. It does not see an edit made by
 * a shell command. Adapted from LifeOS's VerificationGate
 * (danielmiessler/LifeOS hooks/VerificationGate.hook.ts).
 */
import { extname, isAbsolute, relative, resolve } from 'node:path';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { short } from './narrate';

/** How often a run is sent back before it ends unverified. */
export const MAX_SEND_BACKS = 3;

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

/** A shell command that runs tests, a typecheck or a linter. */
const CHECK_COMMAND = new RegExp(
  [
    String.raw`\b(vitest|jest|mocha|ava|playwright|cypress|pytest|tox|nox|phpunit|rspec|ruff|mypy|pyright|eslint|biome|oxlint|tsc|vue-tsc|svelte-check|clippy)\b`,
    String.raw`\b(typecheck|check-syntax|run-tests?)(\.sh)?\b`,
    String.raw`\blint\.sh\b`,
    String.raw`\b(npm|yarn|pnpm|bun)( run)? (test|lint|check|typecheck|verify)\b`,
    String.raw`\b(cargo|go|swift|dotnet|mvn|deno) (test|check|vet|build)\b`,
    String.raw`\bgradlew? \S*(test|check|lint|assemble|compile)`,
    String.raw`\bmake (test|check|lint)\b`,
    String.raw`\bnode --test\b`,
    String.raw`\bpython3? -m (pytest|unittest|py_compile|mypy)\b`,
    String.raw`\bxcodebuild\b.*\btest\b`,
  ].join('|'),
  'g'
);

/** Commands that can name a test tool without running it. */
const NOT_A_RUN =
  /^\s*(cat|head|tail|tee|less|echo|printf|git|gh|cd|export|mkdir|sed|awk|jq|cp|mv|rm|touch|ps|kill|pkill|pgrep|brew|pip3?|(npm|yarn|pnpm|bun) (i|install|add|info|ls|list|view|why|remove))\b|\s--(version|help)\b/;

/** Output that says a check passed, for one read back after it ran in the background. */
const PASSED_OUTPUT = /\b[1-9]\d* pass(ed|ing)?\b|\b0 errors\b|\bno errors\b/i;

/** Output that says a check failed even though the command exited 0 (a pipe to `tail`). */
const FAILED_OUTPUT =
  /\bFAIL(ED)?\b|\berror TS\d+|\b[1-9]\d* (failed|failing)\b|\bTests?:?\s+[1-9]\d* failed|(^|")exit code [1-9]/;

/** The check itself is missing here, which says nothing about the code. */
const NEVER_RAN =
  /command not found|could not determine executable|No module named '?(pytest|mypy|ruff|tox|nox)\b/;

/** Shell commands whose non-zero exit is an answer, not a failure (no match, no file). */
const LOOKUP_COMMAND =
  /^\s*(rg|grep|egrep|fgrep|find|ls|test|\[|which|command -v|git (grep|diff|log|show|status|ls-files|rev-parse|merge-base|cat-file))\b/;

/** NotesGraph and other MCP tools that write something, by the verb they start with. */
const WRITE_VERB =
  /^(create|update|append|link|delete|file|write|upload|set|draw|reply|start|report|move|add|remove|send|post)(_|$)/;

/** A tool's own check: the automation's run_tests / typecheck / lint. */
const CHECK_TOOL = /__(run_tests|typecheck|lint|test)$/;

/** A plan check's verdict that the work passes (the server's readVerdict). */
const VERDICT = /^\W*VERDICT:\s*(PASS|FAIL)\W*$/gim;
const passesWork = (answer: string) =>
  [...answer.matchAll(VERDICT)].at(-1)?.[1].toUpperCase() === 'PASS';

/** The final answer owns up to a failed write; no need to send it back. */
const HONEST =
  /\b(not (yet )?(verified|tested|measured|checked)|unverified|untested|(could not|couldn't|did not|didn't|cannot|can't|wasn't able to) (run|test|verify|check|measure|typecheck))\b/i;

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

/**
 * The checks a shell command runs, by name ("vitest", "yarn test"); [] when
 * it runs none. A name in a quoted argument, a here-document or a lookup
 * (`rg vitest`) is not a run.
 */
export function checksIn(command: string): string[] {
  const bare = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, ' ')
    .replace(
      /(\b(?:ba|z|da)?sh\s+-\w*c\s+)?("(?:[^"\\]|\\.)*"|'[^']*')/g,
      (_, shell: string | undefined, quoted: string) => {
        const inside = quoted.slice(1, -1);
        if (shell) return `; ${inside} ;`;
        return /^[^\s;|&]+$/.test(inside) ? inside : '_';
      }
    );
  const names = bare
    .split(/&&|[;|\n]/)
    .filter(part => !LOOKUP_COMMAND.test(part) && !NOT_A_RUN.test(part))
    .flatMap(part => part.match(CHECK_COMMAND) ?? []);
  return [
    ...new Set(
      names.map(name => name.replace(' run ', ' ').replace(/^python3? -m /, ''))
    ),
  ];
}

/** A shell command that runs tests, a typecheck or a linter. */
export const isCheckCommand = (command: string) => checksIn(command).length > 0;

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

/** The checks a tool call runs, by name; [] when it runs none. */
function checksOf(tool: string, input: unknown): string[] {
  if (tool === 'Bash') return checksIn(commandOf(input));
  const own = CHECK_TOOL.exec(tool)?.[1];
  return own ? [own] : [];
}

export interface GateState {
  editedSinceCheck: string | null;
  lastFailure: { tool: string; error: string } | null;
  /** Rounds used. A run suspended before they were counted saved a boolean. */
  sentBack: number | boolean;
  edited?: boolean;
  passedOnce?: boolean;
  failing?: string[];
  reviews?: boolean;
}

export interface GateOptions {
  /** Where a suspended run's gate stood (suspend.ts). */
  before?: GateState;
  /** The run judges a plan's code: a PASS has to rest on checks it ran. */
  reviews?: boolean;
  /** What a research run's gap ledger leaves out, given its final answer. */
  gaps?: (answer: string) => string | null;
  /** Tells the person when the run is sent back. */
  say?: (line: string) => void;
}

export class VerifyGate {
  /** Why the run ended unverified, once it has; null while it hasn't. */
  unverified: string | null = null;
  /** The run ended on a PASS that its own checks don't back. */
  unbackedPass = false;
  /** The last code file edited since a check last passed. */
  private editedSinceCheck: string | null = null;
  private lastFailure: { tool: string; error: string } | null = null;
  private edited = false;
  private passedOnce = false;
  /** Checks that failed the last time they ran. */
  private readonly failing: Set<string>;
  /** Checks started in the background, by task, until their output is read. */
  private readonly background = new Map<string, string[]>();
  private rounds: number;
  private readonly reviews: boolean;
  private ending = false;

  constructor(
    private readonly cwd: string,
    private readonly options: GateOptions = {}
  ) {
    const { before } = options;
    this.editedSinceCheck = before?.editedSinceCheck ?? null;
    this.lastFailure = before?.lastFailure ?? null;
    this.edited = before?.edited ?? !!before?.editedSinceCheck;
    this.passedOnce = before?.passedOnce ?? false;
    this.failing = new Set(before?.failing);
    this.rounds = Number(before?.sentBack ?? 0);
    this.reviews = before?.reviews ?? options.reviews ?? false;
  }

  state(): GateState {
    return {
      editedSinceCheck: this.editedSinceCheck,
      lastFailure: this.lastFailure,
      sentBack: this.rounds,
      edited: this.edited,
      passedOnce: this.passedOnce,
      failing: [...this.failing],
      reviews: this.reviews,
    };
  }

  /** The run is past its turn limit, writing its answer: no more rounds. */
  endRounds() {
    this.ending = true;
  }

  /** What keeps the loop going, worded for the model; [] when it may end. */
  private openChecks(answer: string): string[] {
    const found: string[] = [];
    const passes = this.reviews && passesWork(answer);
    if (this.editedSinceCheck) {
      found.push(
        `you edited ${this.editedSinceCheck} and no test, typecheck or lint command has passed since your last code edit`
      );
    }
    if (this.failing.size && (this.edited || passes)) {
      found.push(
        `${[...this.failing].join(', ')} failed the last time you ran it`
      );
    } else if (passes && !this.passedOnce) {
      found.push(
        'your verdict is PASS but no test, typecheck or lint command has passed in this run'
      );
    }
    const gaps = this.options.gaps?.(answer);
    if (gaps) found.push(gaps);
    return found;
  }

  private settle(checks: string[], passed: boolean) {
    for (const check of checks) {
      if (passed) this.failing.delete(check);
      else this.failing.add(check);
    }
    if (passed) {
      this.editedSinceCheck = null;
      this.passedOnce = true;
    }
  }

  private readonly afterTool: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    const { tool_name: tool, tool_input: toolInput } = input;
    // A subagent's calls don't say how the main run's last step went.
    if (!input.agent_id) this.lastFailure = null;
    if (FILE_TOOLS.has(tool)) {
      const path = fileOf(toolInput);
      if (isCodeFile(path, this.cwd)) {
        this.editedSinceCheck = relative(this.cwd, resolve(this.cwd, path));
        this.edited = true;
        // What is still running checks the code from before this edit.
        this.background.clear();
      }
      return {};
    }
    const output = responseText(input.tool_response);
    const failed = FAILED_OUTPUT.test(output);
    const checks = checksOf(tool, toolInput);
    if (checks.length) {
      const { backgroundTaskId, interrupted } = (input.tool_response ?? {}) as {
        backgroundTaskId?: unknown;
        interrupted?: unknown;
      };
      if (typeof backgroundTaskId === 'string') {
        this.background.set(backgroundTaskId, checks);
      } else if (!interrupted) {
        this.settle(checks, !failed);
      }
      return {};
    }
    const asked = JSON.stringify(toolInput ?? '');
    for (const [task, started] of this.background) {
      if (!asked.includes(task)) continue;
      // Half-written output says neither: wait for the next read.
      if (!failed && !PASSED_OUTPUT.test(output)) continue;
      this.settle(started, !failed);
      this.background.delete(task);
    }
    return {};
  };

  private readonly afterFailure: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUseFailure') return {};
    if (input.is_interrupt) return {};
    // The run was stopped from NotesGraph; that is not the model's to fix.
    if (input.error.startsWith('Stop:')) return {};
    if (!NEVER_RAN.test(input.error)) {
      this.settle(checksOf(input.tool_name, input.tool_input), false);
    }
    if (input.agent_id) return {};
    this.lastFailure = failureCounts(input.tool_name, input.tool_input)
      ? { tool: input.tool_name, error: input.error }
      : null;
    return {};
  };

  private readonly beforeStop: HookCallback = async input => {
    if (input.hook_event_name !== 'Stop') return {};
    // Something still runs in the background: the run may only be waiting for
    // it, so it is not sent back. It may also end here (a dev server left
    // on), so what is open is noted; the next stop judges afresh.
    const waiting = !!input.background_tasks?.length;
    this.unverified = null;
    this.unbackedPass = false;
    const answer = input.last_assistant_message ?? '';
    const open = this.openChecks(answer);
    const failure = this.lastFailure
      ? `your last ${this.lastFailure.tool} call failed (${short(this.lastFailure.error, 200)})`
      : null;
    if (!open.length && !failure) return {};
    const summary = (open.length ? open : [failure]).join('; ');
    const letGo = open.length
      ? this.rounds >= MAX_SEND_BACKS
      : this.rounds > 0 || HONEST.test(answer);
    if (waiting || this.ending || letGo) {
      this.unverified = summary;
      this.unbackedPass = !!open.length && this.reviews && passesWork(answer);
      return {};
    }
    this.rounds += 1;
    this.options.say?.(
      `  Sent back to work (${this.rounds} of ${MAX_SEND_BACKS}): ${summary}`
    );
    return { decision: 'block', reason: this.reason(summary, open.length > 0) };
  };

  private reason(summary: string, loop: boolean): string {
    if (!loop) {
      return (
        `Before you stop: ${summary}. Retry the failed step, or say plainly ` +
        'in your answer what could not be done and why, and stop.'
      );
    }
    const how = [
      ...(this.options.gaps
        ? [
            'For a gap, look again, or give it a line in the gap ledger with ' +
              'its query or its number in the query log ("#3", "#3-#9") and why ' +
              'it stands.',
          ]
        : []),
      ...(this.reviews
        ? [
            'Run the checks yourself, in the foreground. If one fails because ' +
              'of the work, the verdict is FAIL.',
          ]
        : [
            'For code, run the tests or typecheck for what you changed, in the ' +
              'foreground, and fix what fails.',
          ]),
      'If a check also fails without the change, run it on only the files the change touches.',
    ];
    return (
      `Before you stop: ${summary}. ${how.join(' ')} This is decided by what ` +
      `your tool calls show, not by what you say (round ${this.rounds} of ` +
      `${MAX_SEND_BACKS}). Your last message is the run's answer, so give it ` +
      'again in full when you stop.'
    );
  }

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
