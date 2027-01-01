/**
 * The code side of a plan step (the server's plugins/plans/work.ts). A job
 * that carries `work` runs on a branch of its own, with the branches of the
 * steps before it merged in, and may change only the paths its role's lanes
 * name. The runner refuses an edit outside them as it is made; the server
 * checks the whole diff again when the run ends, so a change made another
 * way (a shell command) is still caught.
 */
import { execFile } from 'node:child_process';
import { isAbsolute, relative, resolve } from 'node:path';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import { asJob } from './agent-user';
import type { ShellEnv } from './automation';
import { isCodeFile } from './verify-gate';

export interface StepWork {
  /** The branch the run's commits go on; null for a step that only reads. */
  branch: string | null;
  /** Branches merged into the checkout before the agent starts. */
  merge: string[];
  /** Path globs the run may change files under; null for no limit. */
  writablePaths: string[] | null;
  /** Start the branch again, dropping what an earlier attempt left. */
  fresh: boolean;
}

const BRANCH = /^[\w][\w./-]{0,200}$/;
const safeBranch = (value: unknown): value is string =>
  typeof value === 'string' && BRANCH.test(value) && !value.includes('..');

/** A job's `work`, or null when it has none. Throws on one it cannot follow. */
export function workOf(raw: unknown): StepWork | null {
  if (raw === null || raw === undefined) return null;
  const work = raw as Partial<StepWork>;
  const merge = Array.isArray(work.merge) ? work.merge : [];
  const paths = work.writablePaths ?? null;
  if (
    typeof raw !== 'object' ||
    (work.branch !== null && !safeBranch(work.branch)) ||
    !merge.every(safeBranch) ||
    (paths !== null &&
      !(Array.isArray(paths) && paths.every(p => typeof p === 'string')))
  ) {
    throw new Error("The job's plan work is not something this runner reads.");
  }
  return {
    branch: work.branch ?? null,
    merge,
    writablePaths: paths,
    fresh: work.fresh === true,
  };
}

/** A path glob as a pattern: "**" spans folders, "*" and "?" stay in one. */
function globPattern(glob: string): RegExp {
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        pattern += '(?:.*/)?';
        i += 2;
      } else {
        pattern += '.*';
        i += 1;
      }
    } else if (char === '*') {
      pattern += '[^/]*';
    } else if (char === '?') {
      pattern += '[^/]';
    } else {
      pattern += /[\w/-]/.test(char) ? char : `\\${char}`;
    }
  }
  return new RegExp(`^${pattern}$`);
}

export const inLane = (path: string, globs: string[]) =>
  globs.some(glob => globPattern(glob).test(path));

export interface GitResult {
  code: number;
  out: string;
}
export type Git = (cwd: string, args: string[]) => Promise<GitResult>;

const GIT_TIMEOUT_MS = 300_000;
// Merges and the commit of leftovers are the runner's, not the agent's.
const AS_RUNNER = [
  '-c',
  'user.name=NotesGraph plan',
  '-c',
  'user.email=plan@notesgraph.invalid',
];

/** Git in a job's folder, as whoever the job runs as. */
export function gitFor(shell: Pick<ShellEnv, 'env' | 'user'>): Git {
  return (cwd, gitArgs) =>
    new Promise(done => {
      const { command, args, env } = asJob(shell, 'git', gitArgs);
      execFile(
        command,
        args,
        { cwd, env, timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const code =
            err && typeof (err as { code?: unknown }).code === 'number'
              ? ((err as { code?: number }).code as number)
              : err
                ? 1
                : 0;
          done({ code, out: `${stdout}${stderr}`.trim() });
        }
      );
    });
}

const remoteRef = (branch: string) => `refs/remotes/origin/${branch}`;
const fetchBranch = (git: Git, cwd: string, branch: string) =>
  git(cwd, ['fetch', 'origin', `+refs/heads/${branch}:${remoteRef(branch)}`]);

/**
 * Put the checkout where the step starts: on its branch, with the earlier
 * steps' branches merged. Returns the repo's top folder. Throws, in words
 * for the person, when the step cannot start.
 */
export async function prepareWork(
  cwd: string,
  work: StepWork,
  git: Git,
  say: (line: string) => void
): Promise<string> {
  const top = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0 || !top.out) {
    throw new Error(
      'This plan step works on code, but the runner has no checkout of the repo here.'
    );
  }
  if (work.branch) {
    const had = (await fetchBranch(git, cwd, work.branch)).code === 0;
    const from = had && !work.fresh ? [remoteRef(work.branch)] : [];
    const made = await git(cwd, ['checkout', '-B', work.branch, ...from]);
    if (made.code !== 0) {
      throw new Error(
        `Couldn't start the branch ${work.branch}: ${made.out.slice(-300)}`
      );
    }
    say(
      from.length
        ? `  On ${work.branch}, going on from its earlier work.`
        : `  On a new branch, ${work.branch}.`
    );
  }
  for (const branch of work.merge) {
    if ((await fetchBranch(git, cwd, branch)).code !== 0) {
      throw new Error(
        `Couldn't fetch ${branch}, the work of a step before this one.`
      );
    }
    const merged = await git(cwd, [
      ...AS_RUNNER,
      'merge',
      '--no-edit',
      remoteRef(branch),
    ]);
    if (merged.code !== 0) {
      await git(cwd, ['merge', '--abort']);
      throw new Error(
        `The work of the steps before this one doesn't merge: ${branch} conflicts with the rest. ${merged.out.slice(-300)}`
      );
    }
    say(`  Merged ${branch}.`);
  }
  return top.out.split('\n')[0];
}

/**
 * Whether the work merged into the checkout since `from` changed code, not
 * only prose. When git can't say, it did.
 */
export async function mergedCode(
  cwd: string,
  top: string,
  from: string | undefined,
  git: Git
): Promise<boolean> {
  if (!from) return true;
  // -z: a name with an accent in it would come quoted otherwise.
  const changed = await git(cwd, [
    'diff',
    '--name-only',
    '-z',
    `${from}...HEAD`,
  ]);
  if (changed.code !== 0) return true;
  return changed.out.split('\0').some(path => isCodeFile(path, top));
}

/**
 * Commit what the agent left uncommitted, so the branch holds all of the
 * step's work. Before the run's changes are collected: they count commits.
 */
export async function commitLeftovers(
  cwd: string,
  work: StepWork,
  git: Git,
  say: (line: string) => void
): Promise<void> {
  if (!work.branch) return;
  await git(cwd, ['add', '-A']);
  if ((await git(cwd, ['diff', '--cached', '--quiet'])).code === 0) return;
  const made = await git(cwd, [
    ...AS_RUNNER,
    'commit',
    '--no-verify',
    '-m',
    `${work.branch}: work left uncommitted`,
  ]);
  if (made.code === 0) say('  Committed what the agent left uncommitted.');
}

/** Push the step's branch, replacing an earlier attempt's. Throws when it fails. */
export async function pushWork(
  cwd: string,
  work: StepWork,
  git: Git,
  say: (line: string) => void
): Promise<void> {
  if (!work.branch) return;
  const pushed = await git(cwd, [
    'push',
    '--force',
    'origin',
    `HEAD:refs/heads/${work.branch}`,
  ]);
  if (pushed.code !== 0) {
    throw new Error(
      `Couldn't push ${work.branch}, so the next step can't get this work: ${pushed.out.slice(-300)}`
    );
  }
  say(`  Pushed ${work.branch}.`);
}

const EDIT_TOOLS = 'Edit|Write|MultiEdit|NotebookEdit';

/** Why an edit of `file` is refused, or null when the step may make it. */
export function refusal(
  file: string,
  cwd: string,
  top: string,
  work: StepWork
): string | null {
  if (work.writablePaths === null) return null;
  const path = relative(top, isAbsolute(file) ? file : resolve(cwd, file));
  // Outside the repo (the job's own folder, a temp file): not the plan's.
  if (!path || path.startsWith('..') || isAbsolute(path)) return null;
  const posix = path.split('\\').join('/');
  if (inLane(posix, work.writablePaths)) return null;
  return work.writablePaths.length
    ? `${posix} is outside the paths this step may change (${work.writablePaths.join(', ')}). Don't change it another way either: the whole step is rejected if you do. If the task needs this change, say so in your document.`
    : `This step only reads the code: it may not change ${posix}. Say what should change in your document.`;
}

/** Hooks that refuse an edit outside the step's paths before it is made. */
export function laneHooks(
  cwd: string,
  top: string,
  work: StepWork
): Options['hooks'] {
  if (work.writablePaths === null) return {};
  const beforeEdit: HookCallback = async input => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    const file = args.file_path ?? args.notebook_path;
    if (typeof file !== 'string' || !file) return {};
    const reason = refusal(file, cwd, top, work);
    if (!reason) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
  };
  return { PreToolUse: [{ matcher: EDIT_TOOLS, hooks: [beforeEdit] }] };
}
