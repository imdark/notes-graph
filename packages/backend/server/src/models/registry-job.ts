import { Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import {
  Prisma,
  type RegistryJob,
  type RegistryJobArtifact,
  type RegistryJobQuestion,
} from '@prisma/client';

import { BaseModel } from './base';

/**
 * Terminal states: a job in one of these is never handed out again. A
 * `moved` job goes on as another job (`movedTo`), on another device.
 */
export const JOB_TERMINAL = ['done', 'error', 'cancelled', 'moved'] as const;
export const JOB_STATUSES = ['queued', 'running', ...JOB_TERMINAL] as const;
export const QUESTION_KINDS = ['question', 'permission'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
/**
 * A message the person sent a running job, kept with its questions: `text`
 * is the instruction and `answeredAt` is when the runner took it.
 */
export const STEER_KIND = 'steer';
/**
 * A row of a run's decision log, kept with its questions as steers are:
 * `text` is the decision, `detail` its why, evidence and result as JSON, and
 * `answeredAt` is set when it is written, so nothing ever waits on it. Rows
 * are only added: a later row corrects an earlier one.
 */
export const DECISION_KIND = 'decision';
/**
 * A plan step's question to another role of its plan: a run of that role
 * answers it (`answeredBy` is `job:<its id>`), so it is not put to the
 * person under Needs you. See plans/spec.ts questionRoute.
 */
export const HANDOFF_KIND = 'handoff';

/**
 * Where a job can be moved from: running (its runner is told, or its lease
 * lapsed), or failed (continued from its last checkpoint). A job no runner
 * has taken is pointed at the other device instead; see `retarget`.
 */
export const MOVABLE = ['running', 'error'] as const;

/** Another move, or the job's end, got there first. */
class MoveRaced extends Error {}

/**
 * A report, or another write to the job, from a claim the runner no longer
 * holds: its lease lapsed and the job was claimed again, so the job is
 * someone else's run now.
 */
export class ReportRefused extends Error {
  override name = 'ReportRefused';
  constructor(readonly job: RegistryJob) {
    super(
      `job ${job.id} was claimed again (claim ${job.claimSeq}, by ${job.claimedBy ?? '?'})`
    );
  }
}

/** The job fields an open question is listed with. */
const OPEN_QUESTION_JOB = {
  id: true,
  title: true,
  agentId: true,
  agentName: true,
  deviceKey: true,
  status: true,
  docId: true,
  blockId: true,
  createdAt: true,
} as const;
export type OpenQuestionJob = Pick<RegistryJob, keyof typeof OPEN_QUESTION_JOB>;

export interface CreateRegistryJobInput {
  workspaceId: string;
  deviceKey: string;
  agentId: string;
  agentName: string;
  instructions: string;
  context: string;
  model?: string | null;
  tools?: Prisma.InputJsonValue;
  maxSteps?: number;
  targetKind?: string | null;
  docId?: string | null;
  blockId?: string | null;
  title?: string | null;
  taskIds?: string[];
  /** Skill names the agent chose; null for the model's default set. */
  skills?: string[] | null;
  createdBy?: string | null;
  runAfter?: Date | null;
  maxCostUsd?: number | null;
  access?: string | null;
  /** 'agent' unless given; see `JOB_KINDS`. */
  kind?: JobKind;
  /**
   * 'held' for a job that waits on something before any runner may take it
   * (an automation's prestart hook); 'queued' otherwise.
   */
  status?: 'queued' | 'held';
  payload?: Prisma.InputJsonValue | null;
  /** The ended job this one follows up, in that run's session. */
  continues?: string | null;
  /** The moved job this one goes on from, restored from its checkpoint. */
  movedFrom?: string | null;
  /** The automation whose run queued this agent job. */
  startedByAutomation?: string | null;
  /** The plan run and step this job carries out, and the job it follows. */
  planRunId?: string | null;
  planStepId?: string | null;
  parentJobId?: string | null;
  work?: Prisma.InputJsonValue | null;
  /** Tasks a claim already moved to in progress (carried over by a move). */
  startedTaskIds?: string[];
  /** The route of the run a moved job goes on from. */
  route?: Prisma.InputJsonValue | null;
}

/** Where a job's newest uploaded checkpoint is. */
export interface JobCheckpoint {
  key: string;
  seq: number;
  at: Date;
}

/**
 * What a job carries: an agent run, or an automation's code. A runner claims
 * only the kinds it names, and one that names none gets agent jobs, so a
 * runner from before automations never receives code it can't run.
 */
export const JOB_KINDS = ['agent', 'automation'] as const;
/** Most jobs one listing returns, whatever limit is asked for. */
export const MAX_LISTED_JOBS = 500;
export type JobKind = (typeof JOB_KINDS)[number];

/** The kinds a runner's claim asks for: known names only, agent by default. */
export function parseJobKinds(raw: unknown): JobKind[] {
  const kinds = Array.isArray(raw)
    ? JOB_KINDS.filter(kind => raw.includes(kind))
    : [];
  return kinds.length ? kinds : ['agent'];
}

/**
 * Most transcript text kept per job. Past this the head is dropped: while a
 * run is going, the end is what someone watching needs, and the result field
 * already holds the answer.
 */
export const JOB_LOG_CAP = 200_000;

/**
 * Every transcript line starts with the time the server received it, as
 * `[<ISO time>] `. The device sends plain text; stamping here gives every
 * run's log the same timeline whichever device wrote it. The log viewer in
 * the app parses this exact prefix (modules/agents/services/log-lines.ts).
 */
export const logStamp = (at: Date) => `[${at.toISOString()}] `;

/**
 * Stamp the line starts *inside* an appended chunk. Whether the chunk's first
 * character starts a line depends on the stored log, so that one is decided
 * in SQL where the row is read.
 */
export const stampInnerLines = (text: string, stamp: string) =>
  text.replace(/\n(?=[^\n])/g, `\n${stamp}`);

/**
 * What a lost-contact note carries for one lapsed lease, so the note is
 * written once per lapse and a later report can tell it was written.
 */
export const leaseLapseMarker = (lease: Date) =>
  `lease ran out at ${lease.toISOString()}`;

/** What a back-in-contact line carries, so it is written once per lapse. */
const backInContactMarker = (deviceKey: string, lease: Date) =>
  `Back in contact with ${deviceKey} (${leaseLapseMarker(lease)})`;

/**
 * The transcript line for a runner reporting again on a running job whose
 * log said it had lost contact: a Mac that claimed the run in a Power Nap
 * wake and slept, or a network that came back. Null when the log never said
 * it was lost for this lease, or already says it is back.
 */
export function backInContactNote(
  job: Pick<RegistryJob, 'status' | 'deviceKey' | 'leaseExpiresAt' | 'log'>,
  now = new Date()
): string | null {
  const lease = job.leaseExpiresAt;
  if (job.status !== 'running' || !lease || lease > now) return null;
  if (!job.log.includes(leaseLapseMarker(lease))) return null;
  const marker = backInContactMarker(job.deviceKey, lease);
  if (job.log.includes(marker)) return null;
  const minutes = Math.max(
    1,
    Math.round((now.getTime() - lease.getTime()) / 60_000)
  );
  return (
    `✓ ${marker}: its runner reported again ${minutes} min after its ` +
    `lease ran out, and the run goes on.\n`
  );
}

export interface ReportRegistryJobInput {
  status?: string;
  result?: string | null;
  error?: string | null;
  steps?: number;
  costUsd?: number;
  tokens?: number;
  /** Transcript text produced since the last report, appended to `log`. */
  logAppend?: string;
  tmuxSession?: string | null;
  /** Extends the lease while a long run is still making progress. */
  leaseSeconds?: number;
  /** What the run changed; kept only with the report that ends it. */
  changes?: Prisma.InputJsonValue;
  /**
   * The claim the runner holds (`claimSeq` as its claim returned it). A
   * report from an older claim is refused; an older runner sends none.
   */
  claim?: number;
}

/**
 * Where a run is in its life: its status, or 'waiting' while it is running
 * with a question open to the person.
 */
export interface JobState {
  state: string;
  since: Date;
}

/** An ended run as the router audit reads it (model-router-audit.ts). */
export interface EndedRoutedRun {
  id: string;
  /** The agent kind: 'claude-code', 'workflow', 'research'. */
  agent: string | null;
  title: string | null;
  context: string;
  docId: string | null;
  blockId: string | null;
  continues: string | null;
  planRunId: string | null;
  startedByAutomation: string | null;
  status: string;
  error: string | null;
  steps: number;
  costUsd: number | null;
  rating: string | null;
  createdAt: Date;
  /** What the router chose; null on runs from before it was recorded. */
  route: unknown;
  /** The runner's "Model: opus, effort medium (code task)", if it got there. */
  modelLine: string | null;
  /** The transcript says another model answered than the one routed to. */
  drifted: boolean;
}

/** A running job as the job watch reads it (plugins/registry/job-watch.ts). */
export interface RunningForWatch {
  id: string;
  workspaceId: string;
  deviceKey: string;
  agentId: string;
  agentName: string;
  title: string | null;
  createdBy: string | null;
  docId: string | null;
  blockId: string | null;
  startedAt: Date | null;
  leaseExpiresAt: Date | null;
  tail: string;
  waiting: boolean;
  kind: string;
  model: string | null;
}

/**
 * A job that can be handed to a runner: queued and not held back to a later
 * time, or running on a lease that has lapsed. One whose lapsed lease has a
 * move waiting goes to the device it was moved to, not back to its own.
 */
const claimable = (now: Date): Prisma.RegistryJobWhereInput[] => [
  { status: 'queued', OR: [{ runAfter: null }, { runAfter: { lte: now } }] },
  { status: 'running', leaseExpiresAt: { lt: now }, moveTo: null },
];

@Injectable()
export class RegistryJobModel extends BaseModel {
  async create(input: CreateRegistryJobInput): Promise<RegistryJob> {
    return this.db.registryJob.create({
      data: {
        workspaceId: input.workspaceId,
        deviceKey: input.deviceKey,
        agentId: input.agentId,
        agentName: input.agentName,
        instructions: input.instructions,
        context: input.context,
        model: input.model ?? null,
        tools: input.tools ?? [],
        maxSteps: input.maxSteps ?? 8,
        targetKind: input.targetKind ?? null,
        docId: input.docId ?? null,
        blockId: input.blockId ?? null,
        title: input.title ?? null,
        taskIds: input.taskIds ?? [],
        skills: input.skills ?? Prisma.DbNull,
        createdBy: input.createdBy ?? null,
        runAfter: input.runAfter ?? null,
        maxCostUsd: input.maxCostUsd ?? null,
        access: input.access ?? null,
        kind: input.kind ?? 'agent',
        payload: input.payload ?? Prisma.DbNull,
        continues: input.continues ?? null,
        movedFrom: input.movedFrom ?? null,
        startedByAutomation: input.startedByAutomation ?? null,
        planRunId: input.planRunId ?? null,
        planStepId: input.planStepId ?? null,
        parentJobId: input.parentJobId ?? null,
        work: input.work ?? undefined,
        startedTaskIds: input.startedTaskIds ?? [],
        route: input.route ?? undefined,
        status: input.status ?? 'queued',
      },
    });
  }

  /** Until the transaction ends, only one caller at a time holds `key`. */
  private async lock(key: string) {
    await this.db
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 16))`;
  }

  /**
   * Queue an agent run on its device, unless one already doing the same
   * takes it (`shared`), or `maxWaiting` runs are waiting there already
   * (`full`). One start at a time per device, so neither check goes stale
   * before the row is written.
   */
  @Transactional()
  async createInLine(
    input: CreateRegistryJobInput,
    {
      maxWaiting,
      same,
    }: {
      /** Null for no limit. */
      maxWaiting: number | null;
      /** Whether a live run is already doing this; null to always start one. */
      same: ((job: RegistryJob) => boolean) | null;
    }
  ): Promise<
    | { outcome: 'created' | 'shared'; job: RegistryJob }
    | { outcome: 'full'; waiting: number }
  > {
    const { workspaceId, deviceKey } = input;
    await this.lock(`registry-start:${workspaceId}:${deviceKey}`);
    if (same) {
      const live = await this.db.registryJob.findMany({
        where: {
          workspaceId,
          deviceKey,
          kind: 'agent',
          status: { in: ['held', 'queued', 'running'] },
          agentId: input.agentId,
          docId: input.docId ?? null,
          createdBy: input.createdBy ?? null,
        },
        orderBy: { createdAt: 'asc' },
      });
      const job = live.find(same);
      if (job) return { outcome: 'shared', job };
    }
    if (maxWaiting !== null) {
      const waiting = await this.db.registryJob.count({
        where: {
          workspaceId,
          deviceKey,
          kind: 'agent',
          status: { in: ['held', 'queued'] },
          startedAt: null,
        },
      });
      if (waiting >= maxWaiting) return { outcome: 'full', waiting };
    }
    return { outcome: 'created', job: await this.create(input) };
  }

  /**
   * Agent runs that have waited for a runner since before `cutoff` and never
   * started, oldest first. A run held to a later time (its device's session
   * limit) waits from then. One that has started, here or on the device it
   * was moved from, is never among them.
   */
  private overdue(cutoff: Date): Prisma.RegistryJobWhereInput {
    return {
      kind: 'agent',
      status: 'queued',
      startedAt: null,
      movedFrom: null,
      waitingSince: { lt: cutoff },
      OR: [{ runAfter: null }, { runAfter: { lt: cutoff } }],
    };
  }

  async listOverdue(cutoff: Date, limit = 200) {
    return this.db.registryJob.findMany({
      where: this.overdue(cutoff),
      orderBy: { waitingSince: 'asc' },
      select: { id: true, deviceKey: true },
      take: limit,
    });
  }

  /** Fail a run that is still overdue. Null when a runner got it first. */
  async refuseOverdue(
    id: string,
    cutoff: Date,
    error: string,
    logAppend: string
  ): Promise<RegistryJob | null> {
    const { count } = await this.db.registryJob.updateMany({
      where: { id, ...this.overdue(cutoff) },
      data: { status: 'error', error, finishedAt: new Date() },
    });
    if (!count) return null;
    await this.appendLog(id, logAppend, Prisma.empty, true);
    return this.db.registryJob.findUnique({ where: { id } });
  }

  async get(workspaceId: string, id: string): Promise<RegistryJob | null> {
    const job = await this.db.registryJob.findUnique({ where: { id } });
    // Scope by workspace here rather than trusting the id alone: a uuid from
    // another workspace must read as absent, not as someone else's job.
    return job && job.workspaceId === workspaceId ? job : null;
  }

  /** What a run came from, without its transcript: for walking up a chain. */
  async startLinks(workspaceId: string, id: string) {
    return this.db.registryJob.findFirst({
      where: { id, workspaceId },
      select: {
        parentJobId: true,
        continues: true,
        movedFrom: true,
        planStepId: true,
      },
    });
  }

  async list(
    workspaceId: string,
    filter: {
      deviceKey?: string;
      status?: string;
      agentId?: string;
      kind?: string;
      /** Only runs that ended at or after this. */
      finishedSince?: Date;
      /** Only runs queued at or after this, ended or not. */
      createdSince?: Date;
      /** Only runs queued at or before this: the next page of a long list. */
      createdUntil?: Date;
      /** Only runs on this note. */
      docId?: string;
      /** Only runs whose title or transcript contains this (any case). */
      text?: string;
      /** Only runs this one started. */
      parentJobId?: string;
      limit?: number;
    } = {}
  ): Promise<RegistryJob[]> {
    return this.db.registryJob.findMany({
      where: {
        workspaceId,
        ...(filter.parentJobId ? { parentJobId: filter.parentJobId } : {}),
        ...(filter.deviceKey ? { deviceKey: filter.deviceKey } : {}),
        ...(filter.agentId ? { agentId: filter.agentId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.kind ? { kind: filter.kind } : {}),
        ...(filter.docId ? { docId: filter.docId } : {}),
        ...(filter.finishedSince
          ? { finishedAt: { gte: filter.finishedSince } }
          : {}),
        ...(filter.createdSince || filter.createdUntil
          ? {
              createdAt: {
                gte: filter.createdSince,
                lte: filter.createdUntil,
              },
            }
          : {}),
        ...(filter.text
          ? {
              OR: [
                { title: { contains: filter.text, mode: 'insensitive' } },
                { log: { contains: filter.text, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filter.limit ?? 50, MAX_LISTED_JOBS),
    });
  }

  /**
   * Hand the oldest queued job for a device to one runner.
   *
   * The update is conditional on the row still being claimable, so two
   * runners racing on the same device cannot both win: the loser's
   * updateMany matches nothing and it retries. A job whose lease has expired
   * is claimable again, which is what recovers work from a runner that died
   * mid-run.
   *
   * With `maxJobs`, agent runs are handed out only while fewer than that are
   * held on the device. Claims on it then go one at a time: two runners that
   * both counted the last free slot would otherwise both fill it.
   */
  async claim(
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds = 300,
    kinds: readonly JobKind[] = ['agent'],
    maxJobs: number | null = null
  ): Promise<RegistryJob | null> {
    return maxJobs !== null && kinds.includes('agent')
      ? this.claimWithin(
          maxJobs,
          workspaceId,
          deviceKey,
          runnerId,
          leaseSeconds,
          kinds
        )
      : this.claimOldest(workspaceId, deviceKey, runnerId, leaseSeconds, kinds);
  }

  @Transactional()
  private async claimWithin(
    maxJobs: number,
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds: number,
    kinds: readonly JobKind[]
  ): Promise<RegistryJob | null> {
    await this.lock(`registry-claim:${workspaceId}:${deviceKey}`);
    const full = (await this.countHeld(workspaceId, deviceKey)) >= maxJobs;
    return this.claimOldest(
      workspaceId,
      deviceKey,
      runnerId,
      leaseSeconds,
      full ? kinds.filter(kind => kind !== 'agent') : kinds
    );
  }

  private async claimOldest(
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds: number,
    kinds: readonly JobKind[]
  ): Promise<RegistryJob | null> {
    const now = new Date();
    const candidate = await this.db.registryJob.findFirst({
      where: {
        workspaceId,
        deviceKey,
        kind: { in: [...kinds] },
        OR: claimable(now),
      },
      orderBy: { createdAt: 'asc' },
    });
    if (!candidate) {
      return null;
    }

    const lease = new Date(now.getTime() + leaseSeconds * 1000);
    const { count } = await this.db.registryJob.updateMany({
      where: {
        id: candidate.id,
        // Re-assert the claimable condition; if another runner took it
        // between the read and this write, count comes back 0.
        OR: claimable(now),
      },
      data: {
        status: 'running',
        claimedBy: runnerId,
        claimSeq: { increment: 1 },
        leaseExpiresAt: lease,
        startedAt: candidate.startedAt ?? now,
      },
    });
    if (count === 0) {
      return null;
    }
    return this.db.registryJob.findUnique({ where: { id: candidate.id } });
  }

  /**
   * Jobs of `kinds` on a device a runner holds: running on a live lease. A
   * lapsed lease is no longer held; the job is claimable again (see
   * `claimable`).
   */
  async countHeld(
    workspaceId: string,
    deviceKey: string,
    kinds: readonly JobKind[] = ['agent']
  ): Promise<number> {
    return this.db.registryJob.count({
      where: {
        workspaceId,
        deviceKey,
        kind: { in: [...kinds] },
        status: 'running',
        leaseExpiresAt: { gte: new Date() },
      },
    });
  }

  async report(
    workspaceId: string,
    id: string,
    input: ReportRegistryJobInput
  ): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    if (!job) {
      return null;
    }
    // A cancelled job stays cancelled: the user's decision outranks a report
    // from a runner that had not noticed yet. A moved job goes on elsewhere,
    // so a runner that comes back to it (a laptop waking) is told so and
    // stops, and nothing it reports is taken.
    if (job.status === 'cancelled' || job.status === 'moved') {
      return job;
    }
    if (input.claim !== undefined && input.claim !== job.claimSeq) {
      throw new ReportRefused(job);
    }

    // Every write below holds only while the job is as read: a cancel, or a
    // new claim, landing in between wins, and nothing of this report is kept.
    const asRead = Prisma.sql`AND "claim_seq" = ${job.claimSeq}
      AND "status" = ${job.status}`;

    // Its log said contact was lost; this report is the runner back, so say
    // so before what it sent. Guarded on the lapsed lease, so two reports
    // landing together write it once.
    const back = backInContactNote(job);
    if (back && job.leaseExpiresAt) {
      await this.appendLog(
        id,
        back,
        Prisma.sql`${asRead} AND "lease_expires_at" = ${job.leaseExpiresAt}
          AND POSITION(${backInContactMarker(job.deviceKey, job.leaseExpiresAt)}::text IN "log") = 0`,
        true
      );
    }

    if (input.logAppend) {
      await this.appendLog(id, input.logAppend, asRead);
    }

    const status = input.status ?? job.status;
    const terminal = (JOB_TERMINAL as readonly string[]).includes(status);
    const { count } = await this.db.registryJob.updateMany({
      where: { id, claimSeq: job.claimSeq, status: job.status },
      data: {
        status,
        result: input.result ?? job.result,
        error: input.error ?? job.error,
        steps: input.steps ?? job.steps,
        costUsd: input.costUsd ?? job.costUsd,
        tokens: input.tokens ?? job.tokens,
        tmuxSession: input.tmuxSession ?? job.tmuxSession,
        ...(terminal && input.changes !== undefined
          ? { changes: input.changes }
          : {}),
        // It ended before it could be handed over: nothing is left to move.
        ...(terminal
          ? { moveTo: null, moveAskedAt: null, suspendedOn: null }
          : {}),
        finishedAt: terminal ? new Date() : null,
        // A suspended job has no lease for a late report to renew: with one
        // it would hold a slot again, and lapse into being claimed.
        leaseExpiresAt:
          terminal || job.suspendedOn
            ? null
            : new Date(Date.now() + (input.leaseSeconds ?? 300) * 1000),
      },
    });
    return count
      ? this.db.registryJob.findUnique({ where: { id } })
      : this.afterLostRace(id, input.claim);
  }

  /**
   * A runner's write found the job changed since it read it. Cancelled or
   * moved, the runner is told so and stops; claimed again, its report is
   * refused. Otherwise another report from the same claim got there first.
   */
  private async afterLostRace(
    id: string,
    claim: number | undefined
  ): Promise<RegistryJob | null> {
    const now = await this.db.registryJob.findUnique({ where: { id } });
    if (
      now &&
      claim !== undefined &&
      claim !== now.claimSeq &&
      now.status !== 'cancelled' &&
      now.status !== 'moved'
    ) {
      throw new ReportRefused(now);
    }
    return now;
  }

  /**
   * Put a job that ended without doing its work back in the queue, not to be
   * handed out before `runAfter`. A cancelled job stays cancelled. With
   * `claim`, as for a report: refused when the job was claimed again since.
   */
  async requeue(
    workspaceId: string,
    id: string,
    runAfter: Date,
    logAppend?: string,
    claim?: number
  ): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    // Nor does a moved one: it goes on elsewhere, and its old runner hitting
    // a limit must not bring it back to that device's queue.
    if (!job || job.status === 'cancelled' || job.status === 'moved') {
      return job;
    }
    if (claim !== undefined && claim !== job.claimSeq) {
      throw new ReportRefused(job);
    }
    if (logAppend) {
      await this.appendLog(
        id,
        logAppend,
        Prisma.sql`AND "claim_seq" = ${job.claimSeq} AND "status" = ${job.status}`
      );
    }
    const { count } = await this.db.registryJob.updateMany({
      where: { id, claimSeq: job.claimSeq, status: job.status },
      data: {
        status: 'queued',
        runAfter,
        error: null,
        claimedBy: null,
        leaseExpiresAt: null,
        tmuxSession: null,
        finishedAt: null,
      },
    });
    return count
      ? this.db.registryJob.findUnique({ where: { id } })
      : this.afterLostRace(id, claim);
  }

  /**
   * A held job's wait is over: it is queued for a runner (with what its
   * hooks rewrote) or fails without running. Null when it is no longer held
   * (cancelled meanwhile, or already let go).
   */
  async leaveHeld(
    workspaceId: string,
    id: string,
    to:
      | { status: 'queued'; instructions?: string; context?: string }
      | { status: 'error'; error: string },
    logAppend?: string
  ): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    if (!job || job.status !== 'held') return null;
    const { count } = await this.db.registryJob.updateMany({
      where: { id, status: 'held' },
      data: {
        ...to,
        ...(to.status === 'error'
          ? { finishedAt: new Date() }
          : { finishedAt: null, waitingSince: new Date() }),
      },
    });
    if (!count) return null;
    if (logAppend) await this.appendLog(id, logAppend);
    return this.db.registryJob.findUnique({ where: { id } });
  }

  /**
   * Fail a job that ended as done: what it produced didn't pass a check run
   * after it (an automation's end hook). Null unless it ended done.
   */
  async failAfterEnd(
    workspaceId: string,
    id: string,
    error: string,
    logAppend?: string
  ): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    if (!job || job.status !== 'done') return null;
    if (logAppend) await this.appendLog(id, logAppend);
    return this.db.registryJob.update({
      where: { id },
      data: { status: 'error', error },
    });
  }

  /** Hold every job still queued for a device until at least `runAfter`. */
  async holdQueued(
    workspaceId: string,
    deviceKey: string,
    runAfter: Date
  ): Promise<number> {
    const { count } = await this.db.registryJob.updateMany({
      where: {
        workspaceId,
        deviceKey,
        status: 'queued',
        OR: [{ runAfter: null }, { runAfter: { lt: runAfter } }],
      },
      data: { runAfter },
    });
    return count;
  }

  /**
   * The latest time a device's queue is held to by a session limit, if still
   * ahead. An automation's retry also waits on `runAfter`, but alone: it has
   * not started, where a job put back for the limit has.
   */
  async heldUntil(
    workspaceId: string,
    deviceKey: string
  ): Promise<Date | null> {
    const held = await this.db.registryJob.findFirst({
      where: {
        workspaceId,
        deviceKey,
        status: 'queued',
        runAfter: { gt: new Date() },
        OR: [{ kind: 'agent' }, { startedAt: { not: null } }],
      },
      orderBy: { runAfter: 'desc' },
      select: { runAfter: true },
    });
    return held?.runAfter ?? null;
  }

  /**
   * Lock a job's row for the rest of the transaction, and refuse the write
   * when `claim` is no longer the job's: a runner whose lease lapsed must not
   * write to the run of the one that claimed the job since. The lock makes a
   * claim landing now wait for the write, or the write see that claim. A
   * runner that sends no claim (an older one) is let through.
   *
   * Call it first in a `@Transactional()` write, after only the row of a
   * question that can be answered: `answer` locks that one before the job.
   */
  async holdClaim(id: string, claim: number | undefined): Promise<void> {
    const [row] = await this.db.$queryRaw<{ claimSeq: number }[]>`
      SELECT "claim_seq" AS "claimSeq" FROM "registry_jobs"
      WHERE "id" = ${id}
      FOR UPDATE`;
    if (row && claim !== undefined && claim !== row.claimSeq) {
      throw new ReportRefused(
        await this.db.registryJob.findUniqueOrThrow({ where: { id } })
      );
    }
  }

  /**
   * Rename a job. Separate from `report`, which renews the lease: the agent
   * names its run from inside the job, not as the runner, and must not
   * shorten the lease the runner holds.
   */
  @Transactional()
  async setTitle(
    workspaceId: string,
    id: string,
    title: string,
    claim?: number
  ): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    if (!job) {
      return null;
    }
    await this.holdClaim(id, claim);
    return this.db.registryJob.update({ where: { id }, data: { title } });
  }

  /** Record tasks the claim moved to in progress, beside any it moved before. */
  async addStartedTasks(id: string, taskIds: string[]): Promise<void> {
    if (!taskIds.length) return;
    await this.db.registryJob.update({
      where: { id },
      data: { startedTaskIds: { push: taskIds } },
    });
  }

  /** Record notes or task blocks the run made through MCP (write-targets.ts). */
  async addCreatedTargets(id: string, targets: string[]): Promise<void> {
    if (!targets.length) return;
    await this.db.registryJob.update({
      where: { id },
      data: { createdTargets: { push: targets } },
    });
  }

  /**
   * Of `taskIds` in a doc, those another job still queued or running is on,
   * so a job that ends doesn't hand back tasks a newer run has claimed.
   */
  async tasksClaimedElsewhere(
    workspaceId: string,
    docId: string,
    exceptJobId: string,
    taskIds: string[]
  ): Promise<string[]> {
    if (!taskIds.length) return [];
    const others = await this.db.registryJob.findMany({
      where: {
        workspaceId,
        docId,
        id: { not: exceptJobId },
        status: { in: ['queued', 'running'] },
        taskIds: { hasSome: taskIds },
      },
      select: { taskIds: true },
    });
    const claimed = new Set(others.flatMap(job => job.taskIds));
    return taskIds.filter(id => claimed.has(id));
  }

  /**
   * Append to a job's transcript in one statement, keeping only the last
   * JOB_LOG_CAP characters. Done in SQL rather than read-modify-write so a
   * heartbeat landing alongside a log report cannot lose text; every SET
   * expression sees the pre-update row, so `log_dropped` and `log` agree.
   */
  private async appendLog(
    id: string,
    raw: string,
    /** Extra WHERE condition; the append is skipped when it doesn't hold. */
    guard: Prisma.Sql = Prisma.empty,
    /**
     * Start the chunk on a line of its own, breaking the runner's current
     * line if it is mid-way through one. For text the server writes itself.
     */
    ownLine = false
  ): Promise<number> {
    const stamp = logStamp(new Date());
    const text = stampInnerLines(raw, stamp);
    // The chunk's first character starts a line when the log is empty or
    // ended on a newline; only then does it get a stamp of its own.
    // Decided inside SET, which sees the row as locked for this update, so a
    // concurrent append cannot make the decision stale.
    const lead = Prisma.sql`CASE
      WHEN "log" = '' OR RIGHT("log", 1) = E'\n' THEN ${stamp}::text
      ELSE ${ownLine ? `\n${stamp}` : ''}::text
    END`;
    return this.db.$executeRaw`
      UPDATE "registry_jobs"
      SET "log" = RIGHT("log" || ${lead} || ${text}::text, ${JOB_LOG_CAP}::int),
          "log_dropped" = "log_dropped"
            + GREATEST(0, LENGTH("log") + LENGTH(${lead} || ${text}::text) - ${JOB_LOG_CAP}::int)
      WHERE "id" = ${id} ${guard}`;
  }

  /**
   * Say in a running job's transcript that its runner has gone quiet: the
   * lease it renews with every report ran out. Written once per lapse — only
   * while the row still holds that same lease and the transcript doesn't
   * already carry `marker` — so every viewer polling the job can call this.
   * Returns whether the note was written.
   */
  async noteLeaseLapsed(
    id: string,
    leaseExpiresAt: Date,
    marker: string,
    note: string
  ): Promise<boolean> {
    const written = await this.appendLog(
      id,
      note,
      Prisma.sql`AND "status" = 'running'
        AND "lease_expires_at" = ${leaseExpiresAt}
        AND POSITION(${marker}::text IN "log") = 0`
    );
    return written > 0;
  }

  /**
   * Say in a queued job's transcript that nothing on its device is picking
   * work up. Once per job (the transcript must not already carry `marker`),
   * and only while it is still queued.
   */
  async noteUnclaimed(
    id: string,
    marker: string,
    note: string
  ): Promise<boolean> {
    const written = await this.appendLog(
      id,
      note,
      Prisma.sql`AND "status" = 'queued'
        AND POSITION(${marker}::text IN "log") = 0`
    );
    return written > 0;
  }

  /**
   * Record a question from a running job. The runner then polls for it.
   * `allowedBy` records a permission as already allowed on that person's
   * behalf (the run has "Allow all"), so the runner's first poll finds it
   * answered and the run's questions still show what it did.
   */
  @Transactional()
  async ask(
    jobId: string,
    input: {
      kind: QuestionKind | typeof HANDOFF_KIND;
      text: string;
      detail?: string | null;
      options?: string[];
      /** Blob keys of the job's artifacts to show with it. */
      attachments?: string[];
      allowedBy?: string | null;
      /** Refused on the spot, with this as the answer the runner sees. */
      refused?: string;
    },
    claim?: number
  ): Promise<RegistryJobQuestion> {
    await this.holdClaim(jobId, claim);
    const allowed = input.allowedBy !== undefined;
    return this.db.registryJobQuestion.create({
      data: {
        jobId,
        kind: input.kind,
        text: input.text,
        detail: input.detail ?? null,
        options: input.options ?? [],
        attachments: input.attachments ?? [],
        ...(allowed
          ? {
              allowed: true,
              answeredBy: input.allowedBy,
              answeredAt: new Date(),
            }
          : {}),
        ...(input.refused !== undefined
          ? { allowed: false, answer: input.refused, answeredAt: new Date() }
          : {}),
      },
    });
  }

  /**
   * "Allow all": every later permission in this run is allowed without
   * asking, and any still open alongside the one answered are allowed now.
   */
  @Transactional()
  async allowAllTools(
    jobId: string,
    userId: string,
    /** Open permissions "Allow all" doesn't cover; they stay open. */
    except: string[] = []
  ): Promise<void> {
    // Questions before the job, the order `answer` locks them in (its trigger
    // locks the job): the other way round, the two could deadlock.
    await this.db.registryJobQuestion.updateMany({
      where: {
        jobId,
        kind: 'permission',
        answeredAt: null,
        id: { notIn: except },
      },
      data: { allowed: true, answeredBy: userId, answeredAt: new Date() },
    });
    await this.db.registryJob.update({
      where: { id: jobId },
      data: { allowAllTools: true },
    });
    await this.wake(jobId);
  }

  /**
   * The latest lifecycle record of each of `ids`: the state the run is in and
   * since when. Records are written by the database (see RegistryJobEvent).
   */
  async latestStates(ids: string[]): Promise<Map<string, JobState>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.$queryRaw<(JobState & { jobId: string })[]>`
      SELECT DISTINCT ON ("job_id")
        "job_id" AS "jobId", "to_state" AS "state", "at" AS "since"
      FROM "registry_job_events"
      WHERE "job_id" IN (${Prisma.join(ids)})
      ORDER BY "job_id", "id" DESC`;
    return new Map(
      rows.map(({ jobId, state, since }) => [jobId, { state, since }])
    );
  }

  /**
   * Take a running job off its runner until `questionId` is answered: no
   * lease, so it holds no slot and no runner claims it. False when there is
   * nothing to wait for: the question was answered, or the job is not
   * running. Suspending twice on the same question is one suspension.
   *
   * The question's row is locked first. An answer landing now waits for this
   * to commit and then wakes the job, or commits first and is seen here.
   */
  @Transactional()
  async suspend(
    jobId: string,
    questionId: string,
    note: string,
    claim?: number
  ): Promise<boolean> {
    const [question] = await this.db.$queryRaw<{ answered: boolean }[]>`
      SELECT "answered_at" IS NOT NULL AS "answered"
      FROM "registry_job_questions"
      WHERE "id" = ${questionId} AND "job_id" = ${jobId}
      FOR UPDATE`;
    await this.holdClaim(jobId, claim);
    if (!question || question.answered) return false;
    const { count } = await this.db.registryJob.updateMany({
      where: { id: jobId, status: 'running', suspendedOn: null },
      data: { suspendedOn: questionId, leaseExpiresAt: null },
    });
    if (count) {
      await this.appendLog(jobId, note, Prisma.empty, true);
      return true;
    }
    const job = await this.db.registryJob.findUnique({
      where: { id: jobId },
      select: { status: true, suspendedOn: true },
    });
    return job?.status === 'running' && job.suspendedOn === questionId;
  }

  /** Queue a suspended job again once the question it waits on is answered. */
  private async wake(jobId: string): Promise<void> {
    const woken = await this.db.$executeRaw`
      UPDATE "registry_jobs" j
      SET "status" = 'queued', "suspended_on" = NULL, "claimed_by" = NULL,
        "run_after" = NULL, "updated_at" = NOW()
      WHERE j."id" = ${jobId} AND j."status" = 'running'
        AND EXISTS (
          SELECT 1 FROM "registry_job_questions" q
          WHERE q."id" = j."suspended_on" AND q."answered_at" IS NOT NULL
        )`;
    if (woken) {
      await this.appendLog(
        jobId,
        '▶ Answered: queued to go on from where it stopped.\n',
        Prisma.empty,
        true
      );
    }
  }

  async getQuestion(
    jobId: string,
    questionId: string
  ): Promise<RegistryJobQuestion | null> {
    const question = await this.db.registryJobQuestion.findUnique({
      where: { id: questionId },
    });
    // Same scoping as `get`: a question id under the wrong job is absent.
    return question && question.jobId === jobId ? question : null;
  }

  /**
   * Every question still waiting for an answer across the workspace's jobs
   * that are still going, oldest first, with its job: what "Needs you" is
   * made of, whichever device or tab started the run. Steers aren't
   * questions.
   */
  async openQuestions(
    workspaceId: string,
    limit = 200
  ): Promise<(RegistryJobQuestion & { job: OpenQuestionJob })[]> {
    return this.db.registryJobQuestion.findMany({
      where: {
        answeredAt: null,
        kind: { notIn: [STEER_KIND, HANDOFF_KIND] },
        job: {
          workspaceId,
          status: { in: ['held', 'queued', 'running'] },
        },
      },
      // Not the transcript: a list of questions has no use for megabytes.
      include: { job: { select: OPEN_QUESTION_JOB } },
      orderBy: { createdAt: 'asc' },
      take: Math.min(limit, 500),
    });
  }

  /**
   * Every running job with the end of its log (where the last line stamp
   * is) and whether it waits on an answer: what the job watch looks at.
   */
  async listRunningForWatch(limit = 500): Promise<RunningForWatch[]> {
    return this.db.$queryRaw<RunningForWatch[]>`
      SELECT j."id", j."workspace_id" AS "workspaceId",
        j."device_key" AS "deviceKey", j."agent_id" AS "agentId",
        j."agent_name" AS "agentName", j."title", j."created_by" AS "createdBy",
        j."doc_id" AS "docId", j."block_id" AS "blockId",
        j."started_at" AS "startedAt", j."lease_expires_at" AS "leaseExpiresAt",
        j."kind", j."model",
        RIGHT(j."log", 8000) AS "tail",
        EXISTS (
          SELECT 1 FROM "registry_job_questions" q
          WHERE q."job_id" = j."id" AND q."answered_at" IS NULL
            AND q."kind" <> ${STEER_KIND}
        ) AS "waiting"
      FROM "registry_jobs" j
      WHERE j."status" = 'running'
      ORDER BY j."started_at" ASC NULLS LAST
      LIMIT ${limit}`;
  }

  /** Rate an ended run, or clear its rating with null. */
  async setRating(
    id: string,
    rating: { value: 'up' | 'down'; note: string | null; at: Date } | null
  ): Promise<RegistryJob> {
    return this.db.registryJob.update({
      where: { id },
      data: {
        rating: rating?.value ?? null,
        ratingNote: rating?.note ?? null,
        ratedAt: rating?.at ?? null,
      },
    });
  }

  /** How long an agent's last finished runs took, in ms, newest first. */
  async recentDurations(
    workspaceId: string,
    agentId: string,
    limit = 20
  ): Promise<number[]> {
    const rows = await this.db.registryJob.findMany({
      where: {
        workspaceId,
        agentId,
        status: 'done',
        startedAt: { not: null },
        finishedAt: { not: null },
      },
      select: { startedAt: true, finishedAt: true },
      orderBy: { finishedAt: 'desc' },
      take: limit,
    });
    return rows.flatMap(({ startedAt, finishedAt }) =>
      startedAt && finishedAt
        ? [finishedAt.getTime() - startedAt.getTime()]
        : []
    );
  }

  /**
   * How long the workspace's last finished runs took, in ms, with the kind
   * and model of each: what a kind of run's quiet limit is taken from
   * (run-progress.ts quietLimits).
   */
  async recentRunLengths(
    workspaceId: string,
    limit = 200
  ): Promise<Array<{ kind: string; model: string | null; ms: number }>> {
    const rows = await this.db.registryJob.findMany({
      where: {
        workspaceId,
        status: 'done',
        startedAt: { not: null },
        finishedAt: { not: null },
      },
      select: { kind: true, model: true, startedAt: true, finishedAt: true },
      orderBy: { finishedAt: 'desc' },
      take: limit,
    });
    return rows.flatMap(({ kind, model, startedAt, finishedAt }) =>
      startedAt && finishedAt
        ? [{ kind, model, ms: finishedAt.getTime() - startedAt.getTime() }]
        : []
    );
  }

  async listQuestions(jobId: string): Promise<RegistryJobQuestion[]> {
    return this.db.registryJobQuestion.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Record a file the run sent back; the bytes are already in blob storage. */
  @Transactional()
  async addArtifact(
    input: {
      jobId: string;
      workspaceId: string;
      key: string;
      name: string;
      mime: string;
      size: number;
    },
    claim?: number
  ): Promise<RegistryJobArtifact> {
    await this.holdClaim(input.jobId, claim);
    return this.db.registryJobArtifact.create({ data: input });
  }

  async listArtifacts(jobId: string): Promise<RegistryJobArtifact[]> {
    return this.db.registryJobArtifact.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Of `keys`, those that are this job's artifacts, in the order given. */
  async ownArtifactKeys(jobId: string, keys: string[]): Promise<string[]> {
    if (keys.length === 0) return [];
    const rows = await this.db.registryJobArtifact.findMany({
      where: { jobId, key: { in: keys } },
      select: { key: true },
    });
    const own = new Set(rows.map(row => row.key));
    return keys.filter(key => own.has(key));
  }

  async countArtifacts(jobId: string): Promise<number> {
    return this.db.registryJobArtifact.count({ where: { jobId } });
  }

  /**
   * Answer a question once. Conditional on it still being open, so two tabs
   * answering at the same moment cannot both win and hand the runner one
   * answer while the other person sees theirs as accepted. A job suspended
   * on the question is queued again with it.
   */
  @Transactional()
  async answer(
    jobId: string,
    questionId: string,
    input: { answer?: string | null; allowed?: boolean | null },
    userId: string
  ): Promise<RegistryJobQuestion | null> {
    const { count } = await this.db.registryJobQuestion.updateMany({
      where: { id: questionId, jobId, answeredAt: null },
      data: {
        answer: input.answer ?? null,
        allowed: input.allowed ?? null,
        answeredBy: userId,
        answeredAt: new Date(),
      },
    });
    if (count === 0) {
      return null;
    }
    await this.wake(jobId);
    return this.db.registryJobQuestion.findUnique({
      where: { id: questionId },
    });
  }

  /**
   * Add a row to a run's decision log, and a line for it to the transcript,
   * where the log is later checked against what the run did.
   */
  @Transactional()
  async addDecision(
    jobId: string,
    entry: {
      decision: string;
      why: string;
      evidence: string | null;
      result: string | null;
    },
    claim?: number
  ): Promise<RegistryJobQuestion> {
    await this.holdClaim(jobId, claim);
    const row = await this.db.registryJobQuestion.create({
      data: {
        jobId,
        kind: DECISION_KIND,
        text: entry.decision,
        detail: JSON.stringify({
          why: entry.why,
          evidence: entry.evidence,
          result: entry.result,
        }),
        answeredAt: new Date(),
      },
    });
    const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ');
    await this.appendLog(
      jobId,
      `◆ Decided: ${flat(entry.decision)} (why: ${flat(entry.why)})\n`,
      Prisma.empty,
      true
    );
    return row;
  }

  /** Queue a message for a running job; its runner takes it on its next step. */
  async steer(jobId: string, text: string): Promise<RegistryJobQuestion> {
    return this.db.registryJobQuestion.create({
      data: { jobId, kind: STEER_KIND, text },
    });
  }

  /**
   * Hand a job's waiting messages to its runner, marking them taken in the
   * same statement so two hooks firing at once cannot both deliver one.
   * Each taken message is written into the transcript as its own line.
   */
  @Transactional()
  async takeSteers(
    jobId: string,
    claim?: number
  ): Promise<{ id: string; text: string; createdAt: Date }[]> {
    await this.holdClaim(jobId, claim);
    const taken = await this.db.$queryRaw<
      { id: string; text: string; created_at: Date }[]
    >`
      UPDATE "registry_job_questions"
      SET "answered_at" = NOW()
      WHERE "job_id" = ${jobId} AND "kind" = ${STEER_KIND}
        AND "answered_at" IS NULL
      RETURNING "id", "text", "created_at"`;
    const steers = taken
      .map(row => ({ id: row.id, text: row.text, createdAt: row.created_at }))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (steers.length) {
      const lines = steers
        .map(steer => `✉ You sent: ${steer.text.replace(/\s*\n\s*/g, ' ')}\n`)
        .join('');
      await this.appendLog(jobId, lines, Prisma.empty, true);
    }
    return steers;
  }

  async cancel(workspaceId: string, id: string): Promise<RegistryJob | null> {
    const job = await this.get(workspaceId, id);
    if (!job) {
      return null;
    }
    if ((JOB_TERMINAL as readonly string[]).includes(job.status)) {
      return job; // already finished; nothing to cancel
    }
    return this.db.registryJob.update({
      where: { id },
      data: {
        status: 'cancelled',
        finishedAt: new Date(),
        leaseExpiresAt: null,
        suspendedOn: null,
      },
    });
  }

  /**
   * Keep a checkpoint the runner uploaded, while its job is running. Returns
   * the key of the checkpoint it replaces, for its blob to be dropped, or
   * null when the job has stopped running and the upload is not kept.
   */
  @Transactional()
  async saveCheckpoint(
    id: string,
    checkpoint: JobCheckpoint,
    claim?: number
  ): Promise<{ replaced: string | null } | null> {
    await this.holdClaim(id, claim);
    const job = await this.db.registryJob.findUnique({
      where: { id },
      select: { status: true, checkpointKey: true },
    });
    if (job?.status !== 'running') return null;
    const { count } = await this.db.registryJob.updateMany({
      where: { id, status: 'running' },
      data: {
        checkpointKey: checkpoint.key,
        checkpointSeq: checkpoint.seq,
        checkpointAt: checkpoint.at,
      },
    });
    return count ? { replaced: job.checkpointKey } : null;
  }

  /**
   * Ask a running job's runner to hand the job over to `deviceKey`: it sees
   * `moveTo` in the answer to its next report. Null when the job isn't
   * running (it ended, or was moved meanwhile).
   */
  async askMove(
    id: string,
    deviceKey: string,
    logAppend: string
  ): Promise<RegistryJob | null> {
    const { count } = await this.db.registryJob.updateMany({
      where: { id, status: 'running', movedTo: null },
      data: { moveTo: deviceKey, moveAskedAt: new Date() },
    });
    if (!count) return null;
    await this.appendLog(id, logAppend, Prisma.empty, true);
    return this.db.registryJob.findUnique({ where: { id } });
  }

  /** Ended jobs still holding a checkpoint, that ended before `before`. */
  async endedWithCheckpoint(
    before: Date,
    limit = 100
  ): Promise<Pick<RegistryJob, 'id' | 'workspaceId' | 'checkpointKey'>[]> {
    return this.db.registryJob.findMany({
      where: {
        checkpointKey: { not: null },
        status: { in: [...JOB_TERMINAL] },
        finishedAt: { lt: before },
      },
      select: { id: true, workspaceId: true, checkpointKey: true },
      orderBy: { finishedAt: 'asc' },
      take: limit,
    });
  }

  /** Forget a job's checkpoint once its blob is gone. */
  async clearCheckpoint(id: string, key: string): Promise<void> {
    await this.db.registryJob.updateMany({
      where: { id, checkpointKey: key },
      data: { checkpointKey: null },
    });
  }

  /**
   * Point a job no runner has taken yet at another device. Null when one
   * took it meanwhile.
   */
  async retarget(
    id: string,
    deviceKey: string,
    runAfter: Date | null,
    logAppend: string
  ): Promise<RegistryJob | null> {
    const { count } = await this.db.registryJob.updateMany({
      where: { id, status: { in: ['queued', 'held'] } },
      data: { deviceKey, runAfter, waitingSince: new Date() },
    });
    if (!count) return null;
    await this.appendLog(id, logAppend, Prisma.empty, true);
    return this.db.registryJob.findUnique({ where: { id } });
  }

  /**
   * Running jobs waiting to move to `deviceKey` whose own runner won't hand
   * them over: its lease ran out before `leaseBefore`, or the move was asked
   * for before `askedBefore` and it still hasn't (a runner from before moves
   * keeps reporting without noticing).
   */
  async staleMoves(
    workspaceId: string,
    deviceKey: string,
    { leaseBefore, askedBefore }: { leaseBefore: Date; askedBefore: Date }
  ): Promise<RegistryJob[]> {
    return this.db.registryJob.findMany({
      where: {
        workspaceId,
        moveTo: deviceKey,
        status: 'running',
        OR: [
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lt: leaseBefore } },
          { moveAskedAt: { lt: askedBefore } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
  }

  /**
   * End a job as moved and queue the job it goes on as, in one transaction,
   * so two moves racing (or a move racing the job's end) can't leave two
   * continuations. Null when the job could no longer be moved.
   */
  async moveJob(
    fromId: string,
    next: CreateRegistryJobInput,
    /** The transcript lines for both, once the continuation's id is known. */
    notes: (toId: string) => { from: string; to: string }
  ): Promise<{ from: RegistryJob; to: RegistryJob } | null> {
    try {
      return await this.moveJobOnce(fromId, next, notes);
    } catch (err) {
      if (err instanceof MoveRaced) return null;
      throw err;
    }
  }

  @Transactional()
  private async moveJobOnce(
    fromId: string,
    next: CreateRegistryJobInput,
    notes: (toId: string) => { from: string; to: string }
  ): Promise<{ from: RegistryJob; to: RegistryJob }> {
    const to = await this.create(next);
    const { count } = await this.db.registryJob.updateMany({
      where: { id: fromId, status: { in: [...MOVABLE] }, movedTo: null },
      data: {
        status: 'moved',
        movedTo: to.id,
        moveTo: null,
        moveAskedAt: null,
        finishedAt: new Date(),
        leaseExpiresAt: null,
        suspendedOn: null,
      },
    });
    // Rolls the continuation back with it.
    if (!count) throw new MoveRaced();
    const lines = notes(to.id);
    await this.appendLog(fromId, lines.from, Prisma.empty, true);
    await this.appendLog(to.id, lines.to);
    const [from, queued] = await Promise.all([
      this.db.registryJob.findUniqueOrThrow({ where: { id: fromId } }),
      this.db.registryJob.findUniqueOrThrow({ where: { id: to.id } }),
    ]);
    return { from, to: queued };
  }

  /** What the workspace's runs created since `since` have cost (USD). */
  async spentSince(workspaceId: string, since: Date): Promise<number> {
    const { _sum } = await this.db.registryJob.aggregate({
      where: { workspaceId, createdAt: { gte: since } },
      _sum: { costUsd: true },
    });
    return _sum.costUsd ?? 0;
  }

  /** Runs created since `since` that have ended, newest first, for spend reports. */
  async endedSince(workspaceId: string, since: Date, limit: number) {
    return this.db.registryJob.findMany({
      where: {
        workspaceId,
        createdAt: { gte: since },
        finishedAt: { not: null },
      },
      select: {
        docId: true,
        status: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
        costUsd: true,
        tokens: true,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  /** Keep the route chosen at a run's first claim; a route it has stays. */
  async recordRoute(id: string, route: Prisma.InputJsonValue): Promise<void> {
    await this.db.registryJob.updateMany({
      where: { id, route: { equals: Prisma.DbNull } },
      data: { route },
    });
  }

  /**
   * The Claude runs created since `since` that have ended, newest first, for
   * the router audit. Health checks and other plain commands are left out
   * before the limit, not after: they outnumber the runs several times over.
   * Of each transcript only the runner's two lines about the model are read
   * (the one it started on, and whether its fallback answered instead).
   */
  async routedSince(
    workspaceId: string,
    since: Date,
    limit: number
  ): Promise<EndedRoutedRun[]> {
    return this.db.$queryRaw<EndedRoutedRun[]>`
      SELECT j."id", j."model" AS "agent", j."title", j."context",
        j."doc_id" AS "docId", j."block_id" AS "blockId",
        j."continues", j."plan_run_id" AS "planRunId",
        j."started_by_automation" AS "startedByAutomation",
        j."status", j."error", j."steps", j."cost_usd" AS "costUsd",
        j."rating", j."created_at" AS "createdAt", j."route",
        substring(j."log" from 'Model: [a-z]+, effort [a-z]+[^\n]*')
          AS "modelLine",
        j."log" ~ 'this run was routed to [a-z]+,? but '
          AS "drifted"
      FROM "registry_jobs" j
      WHERE j."workspace_id" = ${workspaceId}
        AND j."kind" = 'agent'
        AND j."model" IS DISTINCT FROM 'command'
        AND j."created_at" >= ${since}
        AND j."finished_at" IS NOT NULL
      ORDER BY j."created_at" DESC
      LIMIT ${limit}`;
  }

  async getBudget(workspaceId: string): Promise<number | null> {
    const row = await this.db.registryAgentBudget.findUnique({
      where: { workspaceId },
    });
    return row?.monthlyUsd ?? null;
  }

  /** Set the monthly budget, or remove it with null. */
  async setBudget(
    workspaceId: string,
    monthlyUsd: number | null,
    userId: string
  ): Promise<void> {
    if (monthlyUsd === null) {
      await this.db.registryAgentBudget.deleteMany({ where: { workspaceId } });
      return;
    }
    await this.db.registryAgentBudget.upsert({
      where: { workspaceId },
      create: { workspaceId, monthlyUsd, updatedBy: userId },
      update: { monthlyUsd, updatedBy: userId },
    });
  }

  /** Each repo's branches as the Deployments screen ships it, by name. */
  async listDeployRepos(workspaceId: string) {
    return this.db.registryDeployRepo.findMany({
      where: { workspaceId },
      orderBy: { repo: 'asc' },
    });
  }

  /** Every workspace's repos, for the release sync that runs for all. */
  async listAllDeployRepos() {
    return this.db.registryDeployRepo.findMany({
      orderBy: [{ workspaceId: 'asc' }, { updatedAt: 'desc' }],
    });
  }

  async setDeployRepo(
    workspaceId: string,
    repo: string,
    branches: {
      baseBranch: string;
      deployBranch: string;
      workflowFile?: string;
    },
    userId: string
  ): Promise<void> {
    await this.db.registryDeployRepo.upsert({
      where: { workspaceId_repo: { workspaceId, repo } },
      create: { workspaceId, repo, ...branches, updatedBy: userId },
      update: { ...branches, updatedBy: userId },
    });
  }

  /**
   * Move a repo's release-sync watermarks: the newest deploy run and the
   * newest merge whose tasks have been brought up to date.
   */
  async setDeploySynced(
    workspaceId: string,
    repo: string,
    synced: { syncedRunId?: bigint | null; syncedMergedAt?: Date | null }
  ): Promise<void> {
    await this.db.registryDeployRepo.updateMany({
      where: { workspaceId, repo },
      data: synced,
    });
  }

  async removeDeployRepo(workspaceId: string, repo: string): Promise<void> {
    await this.db.registryDeployRepo.deleteMany({
      where: { workspaceId, repo },
    });
  }
}
