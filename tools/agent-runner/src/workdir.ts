/**
 * A job's own directory under the work root. What goes in it (a worktree of
 * the repo, downloaded sources) is the job's automation; see automation.ts.
 */
import { chmod, chown, mkdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { AgentUser } from './agent-user';

export interface Workdir {
  path: string;
  /** Remove it once the job is over. */
  dispose(): Promise<void>;
}

/**
 * Remove a job's directory. What the agent's user made in it only that user
 * can delete; the directory itself is the runner's to remove.
 */
export async function removeJobDir(
  path: string,
  user?: AgentUser
): Promise<void> {
  if (!user) {
    await rm(path, { recursive: true, force: true });
    return;
  }
  await user.clear(path).catch(() => {});
  await rmdir(path).catch(err => {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  });
}

export async function jobDir(
  root: string,
  jobId: string,
  /** Leave what is in it: a suspended run goes on there. */
  keep = false,
  /** Whom the job runs as, when not the runner itself. */
  user?: AgentUser
): Promise<Workdir> {
  const path = join(root, 'jobs', jobId);
  if (!keep) await removeJobDir(path, user);
  await mkdir(path, { recursive: true });
  if (user && !keep) {
    // The agent's, or git would refuse the checkouts in it; the runner's
    // group, so that it can put suspended.json there.
    await chmod(path, 0o770);
    await chown(path, user.uid, process.getgid!());
  }
  return { path, dispose: () => removeJobDir(path, user) };
}
