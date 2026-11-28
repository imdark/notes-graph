/**
 * Runs that went wrong without failing: the runner vanished, the run went
 * silent, or it has run far longer than its agent's runs usually do. They
 * used to be noticed only when someone opened the run (jobs.ts
 * noteLostRunner); a sweep now finds them and tells whoever started them,
 * once, through the push policy (push-policy.ts).
 *
 * It never stops a run: what to do is the person's call. Adapted from
 * LifeOS's running-job scan, which splits lost jobs from runaways and kills
 * nothing (danielmiessler/LifeOS LIFEOS/TOOLS/RunningScan.ts,
 * LIFEOS/VIGIL/Heartbeats.ts).
 */
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { Models } from '../../models';
import { RegistryJobService } from './jobs';
import { AgentPushService } from './push';
import type { Severity } from './push-policy';

/** A running job with nothing written to its log for this long is silent. */
export const SILENT_AFTER_MS = 30 * 60_000;
/** A run this many times its agent's usual length is a runaway... */
export const LONG_FACTOR = 3;
/** ...once past this, so a 2-minute agent's 7-minute run says nothing. */
export const LONG_MIN_MS = 30 * 60_000;
/** The usual length needs this many finished runs of the agent to go on. */
export const LONG_MIN_SAMPLES = 5;
/**
 * A lapsed lease gets this long before the runner counts as gone: a laptop
 * that sleeps for a minute or two picks its run back up.
 */
export const LOST_GRACE_MS = 10 * 60_000;

export interface WatchedJob {
  startedAt: Date | null;
  leaseExpiresAt: Date | null;
  /** The end of the job's log: each line starts with its `[ISO time] ` stamp. */
  tail: string;
  /** An unanswered question or permission: the run is waiting on a person. */
  waiting: boolean;
}

export type Trouble =
  | { kind: 'lost'; since: Date }
  | { kind: 'silent'; since: Date }
  | { kind: 'long'; runningMs: number; usualMs: number };

const STAMP = /\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\] /g;

/** When the log last had something written: its last line stamp, if any. */
export function lastWritten(tail: string): Date | null {
  let last: string | null = null;
  for (const match of tail.matchAll(STAMP)) last = match[1];
  if (!last) return null;
  const at = new Date(last);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The middle of the durations; null for none. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * What is wrong with a running job, if anything; the worst first. `usual`
 * holds how long the agent's recent finished runs took.
 */
export function trouble(
  job: WatchedJob,
  usual: number[],
  now: Date
): Trouble | null {
  const lease = job.leaseExpiresAt;
  if (lease && lease.getTime() + LOST_GRACE_MS < now.getTime()) {
    return { kind: 'lost', since: lease };
  }
  // Waiting on a person is not stuck: the question has its own push.
  if (job.waiting) return null;
  const written = lastWritten(job.tail) ?? job.startedAt;
  if (written && now.getTime() - written.getTime() > SILENT_AFTER_MS) {
    return { kind: 'silent', since: written };
  }
  const usualMs = usual.length >= LONG_MIN_SAMPLES ? median(usual) : null;
  if (job.startedAt && usualMs) {
    const runningMs = now.getTime() - job.startedAt.getTime();
    if (runningMs > LONG_MIN_MS && runningMs > LONG_FACTOR * usualMs) {
      return { kind: 'long', runningMs, usualMs };
    }
  }
  return null;
}

const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
};

/** The push's one line, as the person would read it. */
export function troubleText(found: Trouble, now: Date): string {
  switch (found.kind) {
    case 'lost':
      return `its runner stopped checking in ${minutes(now.getTime() - found.since.getTime())} ago`;
    case 'silent':
      return `nothing in its log for ${minutes(now.getTime() - found.since.getTime())}`;
    case 'long':
      return `running ${minutes(found.runningMs)}, about ${Math.round(found.runningMs / found.usualMs)}× its usual ${minutes(found.usualMs)}`;
  }
}

const SEVERITY: Record<Trouble['kind'], Severity> = {
  lost: 'high',
  silent: 'high',
  long: 'medium',
};

/** Every five minutes: look over the running jobs and tell their starters what's wrong. */
@Injectable()
export class JobWatchCron {
  private readonly logger = new Logger(JobWatchCron.name);

  constructor(
    private readonly models: Models,
    private readonly jobs: RegistryJobService,
    private readonly push: AgentPushService
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(now = new Date()): Promise<number> {
    const running = await this.models.registryJob.listRunningForWatch();
    const usual = new Map<string, number[]>();
    let flagged = 0;
    for (const job of running) {
      try {
        const key = `${job.workspaceId}/${job.agentId}`;
        if (!usual.has(key)) {
          usual.set(
            key,
            await this.models.registryJob.recentDurations(
              job.workspaceId,
              job.agentId
            )
          );
        }
        const found = trouble(job, usual.get(key) ?? [], now);
        if (!found) continue;
        flagged++;
        // Opening the job writes the lost runner into its log, as a viewer would.
        if (found.kind === 'lost') await this.jobs.get(job.workspaceId, job.id);
        if (job.createdBy) {
          await this.push.jobTrouble(
            job.createdBy,
            job,
            found.kind,
            troubleText(found, now),
            SEVERITY[found.kind]
          );
        }
      } catch (err) {
        this.logger.warn(`watching job ${job.id} failed: ${err}`);
      }
    }
    return flagged;
  }
}
