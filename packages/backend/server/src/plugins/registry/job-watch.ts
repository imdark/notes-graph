/**
 * Runs that went wrong without failing: the runner vanished, the run went
 * silent or idle, or it has run far longer than its agent's runs usually do.
 * They used to be noticed only when someone opened the run (jobs.ts
 * noteLostRunner); a sweep now finds them and tells whoever started them,
 * once, through the push policy (push-policy.ts).
 *
 * A run is judged by its side effects (run-progress.ts), not by its text: one
 * that keeps writing status lines but calls no tool, commits nothing, writes
 * no note and asks nothing for its kind's quiet limit is idle.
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
import {
  median,
  minutes,
  QUIET_MAX_MS,
  quietLimits,
  RUN_KIND_NAMES,
  type RunKind,
  runKind,
  sideEffects,
} from './run-progress';

export { median };

/** The quiet limit before a kind has past runs to go on (run-progress.ts). */
export const SILENT_AFTER_MS = QUIET_MAX_MS;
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
  /** 'agent' or 'automation', and the agent's model: what kind of run it is. */
  kind?: string | null;
  model?: string | null;
}

export type Trouble =
  | { kind: 'lost'; since: Date }
  | { kind: 'silent'; since: Date }
  | { kind: 'idle'; since: Date; run: RunKind; limitMs: number }
  | { kind: 'long'; runningMs: number; usualMs: number };

const STAMP = /\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\] /g;

function stamps(tail: string): Date[] {
  return [...tail.matchAll(STAMP)]
    .map(match => new Date(match[1]))
    .filter(at => !Number.isNaN(at.getTime()));
}

/** When the log last had something written: its last line stamp, if any. */
export function lastWritten(tail: string): Date | null {
  return stamps(tail).at(-1) ?? null;
}

/**
 * What is wrong with a running job, if anything; the worst first. `usual`
 * holds how long the agent's recent finished runs took; `quietMs` how long
 * a run of its kind may go with no side effects.
 */
export function trouble(
  job: WatchedJob,
  usual: number[],
  now: Date,
  quietMs = SILENT_AFTER_MS
): Trouble | null {
  const lease = job.leaseExpiresAt;
  if (lease && lease.getTime() + LOST_GRACE_MS < now.getTime()) {
    return { kind: 'lost', since: lease };
  }
  // Waiting on a person is not stuck: the question has its own push.
  if (job.waiting) return null;
  const run = runKind(job);
  // With none in the tail, the quiet began no later than the tail's first
  // line: counting from there never makes a run look idle longer than it is.
  const quietSince =
    sideEffects(job.tail, run).lastAt ?? stamps(job.tail)[0] ?? job.startedAt;
  if (quietSince && now.getTime() - quietSince.getTime() > quietMs) {
    const written = lastWritten(job.tail) ?? job.startedAt;
    if (written && now.getTime() - written.getTime() > quietMs) {
      return { kind: 'silent', since: written };
    }
    return { kind: 'idle', since: quietSince, run, limitMs: quietMs };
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

/** The push's one line, as the person would read it. */
export function troubleText(found: Trouble, now: Date): string {
  switch (found.kind) {
    case 'lost':
      return `its runner stopped checking in ${minutes(now.getTime() - found.since.getTime())} ago`;
    case 'silent':
      return `nothing in its log for ${minutes(now.getTime() - found.since.getTime())}`;
    case 'idle':
      return `no tool calls, commits, note writes or questions for ${minutes(now.getTime() - found.since.getTime())}, past the ${minutes(found.limitMs)} a ${RUN_KIND_NAMES[found.run]} usually takes`;
    case 'long':
      return `running ${minutes(found.runningMs)}, about ${Math.round(found.runningMs / found.usualMs)}× its usual ${minutes(found.usualMs)}`;
  }
}

const SEVERITY: Record<Trouble['kind'], Severity> = {
  lost: 'high',
  silent: 'high',
  idle: 'high',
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
    const quiet = new Map<string, Record<RunKind, number>>();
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
        if (!quiet.has(job.workspaceId)) {
          quiet.set(
            job.workspaceId,
            quietLimits(
              await this.models.registryJob.recentRunLengths(job.workspaceId)
            )
          );
        }
        const found = trouble(
          job,
          usual.get(key) ?? [],
          now,
          quiet.get(job.workspaceId)?.[runKind(job)]
        );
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
