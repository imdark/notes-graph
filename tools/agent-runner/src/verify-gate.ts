/**
 * Send a run back once when it is about to stop on unchecked work:
 *
 *   - it edited code in its checkout and no test, typecheck or lint command
 *     passed after the last edit;
 *   - its last tool call that changes something failed.
 *
 * Runs claim "done" on prompt text alone; this checks the claim against the
 * tool calls that actually happened. The second stop is let through, and the
 * run is marked unverified instead (no one is there to argue with the gate).
 * A run that says plainly it could not verify is not sent back. Adapted from
 * LifeOS's VerificationGate (danielmiessler/LifeOS hooks/VerificationGate.hook.ts);
 * wf's local runner gets the same rules (PERSONAL-380).
 */
import { extname, isAbsolute, relative, resolve } from 'node:path';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { short } from './narrate';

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
  ].join('|')
);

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

/** The final answer owns up to not having checked; no need to send it back. */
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

/** A shell command that runs tests, a typecheck or a linter. */
export const isCheckCommand = (command: string) => CHECK_COMMAND.test(command);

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
  sentBack: boolean;
}

export class VerifyGate {
  /** Why the run ended unverified, once it has; null while it hasn't. */
  unverified: string | null = null;
  /** The last code file edited since a check last passed. */
  private editedSinceCheck: string | null = null;
  private lastFailure: { tool: string; error: string } | null = null;
  private sentBack = false;

  constructor(
    private readonly cwd: string,
    /** Where a suspended run's gate stood (suspend.ts). */
    before?: GateState
  ) {
    if (before) {
      this.editedSinceCheck = before.editedSinceCheck;
      this.lastFailure = before.lastFailure;
      this.sentBack = before.sentBack;
    }
  }

  state(): GateState {
    return {
      editedSinceCheck: this.editedSinceCheck,
      lastFailure: this.lastFailure,
      sentBack: this.sentBack,
    };
  }

  /** What is unchecked right now, worded for the model; [] when nothing is. */
  problems(): string[] {
    const found: string[] = [];
    if (this.editedSinceCheck) {
      found.push(
        `you edited ${this.editedSinceCheck} and no test, typecheck or lint command has passed since your last code edit`
      );
    }
    if (this.lastFailure) {
      found.push(
        `your last ${this.lastFailure.tool} call failed (${short(this.lastFailure.error, 200)})`
      );
    }
    return found;
  }

  private readonly afterTool: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUse') return {};
    const { tool_name: tool, tool_input: toolInput } = input;
    if (FILE_TOOLS.has(tool)) {
      const path = fileOf(toolInput);
      if (isCodeFile(path, this.cwd)) {
        this.editedSinceCheck = relative(this.cwd, resolve(this.cwd, path));
      }
    } else if (tool === 'Bash') {
      if (
        isCheckCommand(commandOf(toolInput)) &&
        !FAILED_OUTPUT.test(responseText(input.tool_response))
      ) {
        this.editedSinceCheck = null;
      }
    } else if (
      CHECK_TOOL.test(tool) &&
      !FAILED_OUTPUT.test(responseText(input.tool_response))
    ) {
      this.editedSinceCheck = null;
    }
    // A subagent's calls don't say how the main run's last step went.
    if (!input.agent_id) this.lastFailure = null;
    return {};
  };

  private readonly afterFailure: HookCallback = async input => {
    if (input.hook_event_name !== 'PostToolUseFailure') return {};
    if (input.is_interrupt || input.agent_id) return {};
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
    const problems = this.problems();
    if (!problems.length) return {};
    const summary = problems.join('; ');
    if (this.sentBack || HONEST.test(input.last_assistant_message ?? '')) {
      this.unverified = summary;
      return {};
    }
    this.sentBack = true;
    return {
      decision: 'block',
      reason:
        `Before you stop: ${summary}. Run the tests or typecheck for what ` +
        'you changed and fix what fails, or retry the failed step. If it ' +
        "can't be checked here, say so plainly in your answer " +
        '("Not verified: <why>") and stop.',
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
