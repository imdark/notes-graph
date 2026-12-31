/**
 * Ask a person before a run pushes files that run by themselves: a CI
 * workflow, a Claude setting or hook, an MCP server, an editor task. CI or the
 * next computer to open the branch runs those before anyone has read the
 * diff. The cloud twin of wf's push_guard.py, which decides what counts.
 *
 * A run's work leaves here three ways, and each goes through this: the
 * agent's own push, the runner's push of a plan step's branch, and the
 * teardown step that pushes what a run left unpushed. That last one has
 * nobody to ask, so it sends the changes to the run's page as a patch.
 *
 * It asks a question, not a permission: "Allow all" answers permissions. A
 * yes is for the files as they were shown and lasts for the run.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { type AgentUser, ownFiles } from './agent-user';
import type { AutomationStep } from './api';
import type { Git } from './plan-work';
import { ask, JobCancelled, type RunContext } from './run-tools';
import type { PushedFiles, WfRules } from './wf-rules';

export const APPROVE = 'Push it';
export const REFUSE = "Don't push";
export const PATCH_NAME = 'not-pushed.patch';
const MAX_DIFF = 12_000;
/** A person can take days; a suspended run doesn't wait here. */
const HOOK_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

const idsOf = (files: PushedFiles['files']) =>
  Object.entries(files).flatMap(([path, ids]) =>
    ids.map(id => `${path} ${id}`)
  );

const listed = (files: PushedFiles['files']) =>
  Object.entries(files)
    .map(
      ([path, ids]) =>
        `- ${path}${ids.every(id => id === 'deleted') ? ' (deleted)' : ''}`
    )
    .sort()
    .join('\n');

const WHAT =
  'files that run by themselves, in CI or when someone opens the repository';

export class PushGuard {
  private readonly approved: Set<string>;
  private readonly refused = new Set<string>();

  constructor(
    private readonly ctx: RunContext,
    private readonly rules: WfRules,
    private readonly env: Record<string, string | undefined>,
    /** `state()` from before the run was suspended. */
    before: string[] = [],
    /** Whom the job runs as, when not the runner itself. */
    private readonly user?: AgentUser
  ) {
    this.approved = new Set(before);
  }

  /** The job's files, the patch of what was not pushed among them. */
  get files() {
    return this.user?.files ?? ownFiles;
  }

  state(): string[] {
    return [...this.approved];
  }

  /** The person's answer, for the file versions the question was about. */
  answered(ids: string[], answer: string | null | undefined): boolean {
    const yes = answer?.trim() === APPROVE;
    for (const id of ids) (yes ? this.approved : this.refused).add(id);
    return yes;
  }

  /** The files a push would send that nobody said yes to. Throws if unknown. */
  async unapproved(cwd: string, command: string | null): Promise<PushedFiles> {
    const { files, diff } = await this.rules.pushed(
      cwd,
      command,
      this.env,
      this.user?.wrap
    );
    const left = Object.entries(files).filter(
      ([path, ids]) => !ids.every(id => this.approved.has(`${path} ${id}`))
    );
    return { files: Object.fromEntries(left), diff };
  }

  /** Null when the push may go ahead, else why not. Asks when it has to. */
  private async refusal(
    cwd: string,
    command: string | null,
    atEnd = false
  ): Promise<string | null> {
    let found: PushedFiles;
    try {
      found = await this.unapproved(cwd, command);
    } catch (err) {
      // At the end the runner's own push says it, and is held.
      if (atEnd) return null;
      return `Not pushed: what it changes could not be checked (${message(err)}).`;
    }
    const ids = idsOf(found.files);
    if (!ids.length) return null;
    // Told no at the end already, and nothing changed: the run may stop, and
    // the runner's own push is held.
    if (atEnd && ids.every(id => this.refused.has(id))) return null;
    const what = `${WHAT}:\n${listed(found.files)}`;
    let answer: string | null;
    try {
      const reply = await ask(
        this.ctx,
        'question',
        `This push changes ${what}\nPush it?`,
        {
          detail:
            found.diff.length > MAX_DIFF
              ? `${found.diff.slice(0, MAX_DIFF)}\n(cut here; the rest is in the branch)`
              : found.diff || null,
          options: [APPROVE, REFUSE],
        },
        { push: ids, atEnd }
      );
      answer = reply.answer;
    } catch (err) {
      if (atEnd) return null;
      if (err instanceof JobCancelled) {
        return `Not pushed, and stop here: ${err.message}.`;
      }
      return (
        `Not pushed: it changes ${what}\nThat needs the user's yes, and they ` +
        `could not be asked (${message(err)}). Wait a minute and try once ` +
        'more. If it fails again, say in your answer that the push is ' +
        'waiting for them.'
      );
    }
    if (this.answered(ids, answer)) return null;
    return (
      `The user did not approve this push. It changes ${what}\nTheir answer: ` +
      `${answer?.trim() || 'none'}\nTake those changes out, or do what they ` +
      'say, before pushing again.'
    );
  }

  /**
   * `branchPushedFrom`: the checkout of a plan step whose branch the runner
   * pushes when the run is over, so its question comes as the agent ends.
   */
  hooks(branchPushedFrom: string | null): Options['hooks'] {
    const beforeBash: HookCallback = async input => {
      if (input.hook_event_name !== 'PreToolUse' || input.tool_name !== 'Bash')
        return {};
      const command = (input.tool_input as { command?: unknown } | null)
        ?.command;
      if (typeof command !== 'string' || !command) return {};
      const reason = await this.refusal(input.cwd, command);
      if (!reason) return {};
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: reason,
        },
      };
    };
    const beforeStop: HookCallback = async input => {
      if (input.hook_event_name !== 'Stop' || !branchPushedFrom) return {};
      if (input.background_tasks?.length || this.ctx.signal?.aborted) return {};
      const reason = await this.refusal(branchPushedFrom, null, true);
      return reason ? { decision: 'block', reason } : {};
    };
    return {
      PreToolUse: [
        { matcher: 'Bash', hooks: [beforeBash], timeout: HOOK_TIMEOUT_SECONDS },
      ],
      ...(branchPushedFrom
        ? { Stop: [{ hooks: [beforeStop], timeout: HOOK_TIMEOUT_SECONDS }] }
        : {}),
    };
  }

  /** Throws when the runner may not push what is in `cwd` for the run. */
  async mayPush(cwd: string): Promise<void> {
    const { files } = await this.unapproved(cwd, null);
    if (Object.keys(files).length) {
      throw new Error(
        `Not pushed: nobody approved its changes to ${WHAT}:\n${listed(files)}`
      );
    }
  }
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  );

/**
 * The teardown steps to run: without the ones that push when the run's work
 * has files nobody approved. The work goes to the run's page instead, since
 * the checkout is about to be removed.
 */
export async function teardownWithin(
  steps: AutomationStep[],
  folders: string[],
  guard: PushGuard,
  git: Git,
  upload: (name: string, bytes: Uint8Array) => Promise<unknown>,
  say: (line: string) => void
): Promise<AutomationStep[]> {
  const pushing = steps.filter(step => step.run.includes('git push'));
  if (!pushing.length) return steps;
  let held = false;
  for (const folder of new Set(folders)) {
    if (!(await exists(folder))) continue;
    let why: string;
    try {
      const { files } = await guard.unapproved(folder, null);
      if (!Object.keys(files).length) continue;
      why = `nobody approved its changes to ${WHAT}:\n${listed(files)}`;
    } catch (err) {
      why = `what they change could not be checked (${message(err)})`;
    }
    held = true;
    say(`! Work left unpushed was not pushed: ${why}`);
    await git(folder, ['add', '-A']);
    const base = await git(folder, ['merge-base', 'origin/HEAD', 'HEAD']);
    const temp = await guard.files.mkdtemp('not-pushed-');
    const file = join(temp, PATCH_NAME);
    try {
      const made = await git(folder, [
        'diff',
        '--cached',
        '--binary',
        `--output=${file}`,
        base.code === 0 ? base.out : 'HEAD',
      ]);
      if (made.code !== 0) throw new Error(made.out.slice(-300));
      await upload(PATCH_NAME, await guard.files.read(file));
      say(`  It is on this run as ${PATCH_NAME} (git apply).`);
    } catch (err) {
      say(`! It could not be saved to this run either (${message(err)}).`);
    } finally {
      await guard.files.remove(temp);
    }
  }
  return held ? steps.filter(step => !pushing.includes(step)) : steps;
}
