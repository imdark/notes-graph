import type { AgentRun } from '../stores/agent-runs';
import type { RemoteJob } from './remote-runner';

/**
 * Which device jobs the Agents page should take on as runs, and which of
 * its own runs they are.
 *
 * The page lists the runs this browser recorded. A job started anywhere else
 * (an agent's subtask via start_agent_run, another device, an automation)
 * has no record here, so neither it nor its questions showed. And a run
 * whose start request timed out (the app gives up after 15 seconds; the
 * server can take longer to answer) was recorded as failed with no job id,
 * though the server had queued the job and a device ran it to the end.
 */

/** How far back a job is still taken on. */
export const ADOPT_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;
/** How close a lost run's start and its job's queueing must be. */
const SAME_START_MS = 2 * 60 * 1000;

/** A run that failed to start for want of an answer, with no job of its own. */
export const isLostStart = (run: AgentRun) =>
  run.status === 'error' &&
  !run.remoteJobId &&
  /Network error|timeout after/i.test(run.error ?? '');

/**
 * A run with its job that a network error recorded as failed while its
 * device went on: one slow poll used to end it (see isTransient).
 */
export const isLostFollow = (run: AgentRun) =>
  run.status === 'error' &&
  !!run.remoteJobId &&
  /Network error|timeout after/i.test(run.error ?? '');

export type Adoption =
  /** A lost start: the run is this job; attach it and settle from the job. */
  | { kind: 'reattach'; runId: string; job: RemoteJob }
  /** A lost follow: the run has this job; settle it from how the job went. */
  | { kind: 'resettle'; runId: string; job: RemoteJob }
  /** A job this browser has no run for: record it. */
  | { kind: 'adopt'; job: RemoteJob & { docId: string; createdAt: number } };

export function planAdoptions(
  jobs: RemoteJob[],
  runs: AgentRun[],
  now: number,
  /** Jobs whose runs were deleted here. */
  dismissed: ReadonlySet<string> = new Set()
): Adoption[] {
  const known = new Set(
    runs.map(run => run.remoteJobId).filter((id): id is string => !!id)
  );
  const lost = runs.filter(isLostStart);
  // Still starting in this browser: the job id is on its way back. A chat,
  // a plan's run or an automation's never gets one.
  const starting = runs.filter(
    run => run.status === 'running' && !run.remoteJobId && !run.kind
  );
  const sameStart = (run: AgentRun, job: RemoteJob, queuedAt: number) =>
    run.agentId === job.agentId &&
    run.docId === job.docId &&
    Math.abs(run.startedAt - queuedAt) <= SAME_START_MS;
  const lostFollows = new Map(
    runs
      .filter(isLostFollow)
      .map(run => [run.remoteJobId as string, run] as const)
  );
  const byJob = new Map(
    runs
      .filter(run => !!run.remoteJobId)
      .map(run => [run.remoteJobId as string, run] as const)
  );
  const plan: Adoption[] = [];
  for (const job of jobs) {
    // A moved job goes on as its continuation, which stands for it; a
    // continuation of a run deleted here stays deleted.
    if (job.status === 'moved') continue;
    if (job.movedFrom && dismissed.has(job.movedFrom)) continue;
    // A continuation is the run that had the job it goes on from.
    const movedFrom = job.movedFrom ? byJob.get(job.movedFrom) : undefined;
    if (movedFrom && !known.has(job.id)) {
      plan.push({ kind: 'reattach', runId: movedFrom.id, job });
      continue;
    }
    const lostFollow = lostFollows.get(job.id);
    // Its job failed too: the recorded failure stands.
    if (lostFollow && job.status !== 'error') {
      plan.push({ kind: 'resettle', runId: lostFollow.id, job });
      continue;
    }
    if (known.has(job.id) || dismissed.has(job.id)) continue;
    // A plan's step is taken on like any job, so it can be asked about and
    // continued; its row keeps the plan run, and its work is passed on at the
    // plan's gates rather than under "To review".
    // Health checks and other jobs on no note aren't runs a person started;
    // one an automation queued is, as its creator's, note or not.
    if (!job.docId && !job.startedByAutomation) continue;
    if (!job.createdAt) continue;
    const queuedAt = job.createdAt * 1000;
    if (now - queuedAt > ADOPT_WITHIN_MS) continue;
    if (starting.some(run => sameStart(run, job, queuedAt))) continue;
    const match = lost.find(run => sameStart(run, job, queuedAt));
    if (match) {
      lost.splice(lost.indexOf(match), 1);
      plan.push({ kind: 'reattach', runId: match.id, job });
    } else {
      plan.push({
        kind: 'adopt',
        // '' for an automation's run on no note: its row links no note.
        job: { ...job, docId: job.docId ?? '', createdAt: job.createdAt },
      });
    }
  }
  return plan;
}
