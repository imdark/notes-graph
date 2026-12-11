/**
 * The code side of a plan step. Documents pass between steps as text; code
 * passes as git branches. A step whose role changes code works on a branch
 * of its own, started from the runner's base with the branches of the steps
 * it builds on merged in. When its run ends the conductor checks what it
 * changed against the role's lanes before any later step is given it.
 *
 * `StepWork` rides on the step's job (`work`), and both runners follow it:
 * the cloud runner (tools/agent-runner/src/plan-work.ts) and wf's device
 * runner (workflow/deploy/plan_work.py).
 */
import {
  type AgentStep,
  changesCode,
  codeFrom,
  outsideLane,
  type Plan,
  writablePaths,
} from './spec';

export interface StepWork {
  /**
   * The branch the run's commits go on, pushed when it ends. Null for a
   * step that only reads the code.
   */
  branch: string | null;
  /** Branches merged into the checkout before the agent starts. */
  merge: string[];
  /** Path globs the run may change files under; null for no limit. */
  writablePaths: string[] | null;
  /** Start the branch again from the base, dropping what an earlier attempt left. */
  fresh: boolean;
}

export const stepBranch = (runId: string, stepId: string) =>
  `plan/${runId.slice(0, 8)}/${stepId}`;

/**
 * What a step's job is told about code; null when the step neither changes
 * code nor follows a step that did.
 */
export function stepWork(
  plan: Plan,
  step: AgentStep,
  runId: string,
  rows: { stepId: string; branch: string | null; discard?: boolean }[]
): StepWork | null {
  const role = plan.roles[step.role];
  const merge = codeFrom(plan, step.id)
    .map(from => rows.find(row => row.stepId === from.id)?.branch)
    .filter((branch): branch is string => !!branch);
  const writes = changesCode(role);
  // A role that runs commands but changes nothing is held to that even
  // with no earlier code to merge.
  if (!writes && merge.length === 0 && !role.changesNothing) return null;
  return {
    branch: writes ? stepBranch(runId, step.id) : null,
    merge,
    writablePaths: writes ? writablePaths(plan, role) : [],
    fresh: !!rows.find(row => row.stepId === step.id)?.discard,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The paths a `git diff --numstat` line names. A rename is written
 * "old => new" or "dir/{old => new}/file": both ends count as changed.
 */
export function statPaths(path: string): string[] {
  const braces = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braces) {
    const [, before, from, to, after] = braces;
    return [from, to].map(part =>
      `${before}${part}${after}`.replace(/\/{2,}/g, '/')
    );
  }
  const arrow = path.split(' => ');
  return arrow.length === 2 ? arrow : [path];
}

export interface WorkDone {
  /** Every path the run changed, committed or not. */
  paths: string[];
  commits: number;
}

/** What a run's reported changes say it did to the repo. */
export function workDone(changes: unknown): WorkDone {
  const git = isObject(changes) && isObject(changes.git) ? changes.git : null;
  if (!git) return { paths: [], commits: 0 };
  const stat = Array.isArray(git.stat) ? git.stat : [];
  const paths = stat.flatMap(entry =>
    isObject(entry) && typeof entry.path === 'string'
      ? statPaths(entry.path)
      : []
  );
  return {
    paths: [...new Set(paths)],
    commits: Array.isArray(git.commits) ? git.commits.length : 0,
  };
}

const MAX_NAMED = 20;

/**
 * What is wrong with what a step's run changed, as the agent is told it;
 * null when its work can be handed on.
 */
export function workProblem(work: StepWork, done: WorkDone): string | null {
  if (done.paths.length === 0) return null;
  if (!work.branch) {
    return `This step only reads the code, but its run changed files: ${named(done.paths)}. Change nothing; say what should change in your document.`;
  }
  if (work.writablePaths) {
    const outside = outsideLane(done.paths, work.writablePaths);
    if (outside.length) {
      return `Your run changed files outside the paths you may change (${work.writablePaths.join(', ')}): ${named(outside)}. All of its work was thrown away. Do the step again and stay inside those paths; if the task needs a change elsewhere, say so in your document.`;
    }
  }
  return null;
}

function named(paths: string[]): string {
  const shown = paths.slice(0, MAX_NAMED).join(', ');
  return paths.length > MAX_NAMED
    ? `${shown} and ${paths.length - MAX_NAMED} more`
    : shown;
}
