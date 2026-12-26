import { LiveData, Store } from '@notesgraph/infra';

import type { WorkspaceDBService } from '../../db';
import type { AgentTarget } from '../services/target';
import type { AgentRunLogsStore } from './agent-run-logs';

export type AgentRunStatus = 'running' | 'done' | 'cancelled' | 'error';

export interface AgentRun {
  id: string;
  agentId: string;
  agentName: string;
  targetKind: string;
  docId: string;
  blockId?: string;
  blockIds?: string[];
  /** Absent on runs recorded before runs had titles; show the agent's name. */
  title?: string;
  status: AgentRunStatus;
  startedAt: number;
  durationMs?: number;
  steps?: number;
  summary?: string;
  error?: string;
  /** The device job this run became, when it ran remotely. */
  remoteJobId?: string;
  deviceKey?: string;
  /** Rows recorded before these were kept have none of the four below. */
  harness?: string;
  model?: string;
  folder?: string;
  /** The start of the context the run read, clipped to INPUT_CHARS. */
  input?: string;
  /** What a device or cloud run cost in USD, when its runner reported it. */
  costUsd?: number;
  /** Tokens a device or cloud run used, when its runner reported them. */
  tokens?: number;
  /** Finished, and waiting for the reader to approve it. */
  reviewPending?: boolean;
  /** Queued on the server, waiting for a free job slot on its device. */
  waitingForSlot?: boolean;
  /**
   * 'ask': a chat about the run `parentRunId`, not a run of its own.
   * 'automation': one started on a line, run by the server and followed
   * from it (see LinkedRunsService), not by an agent here.
   */
  kind?: 'ask' | 'automation';
  parentRunId?: string;
  /**
   * On a run taken on from a plan step's job: the plan run, kept on the
   * server, that it is a step of.
   */
  planRunId?: string;
  /** An 'automation' run's automation, and its run of it. */
  automationId?: string;
  automationRunId?: string;
  /** Recorded from a device job this browser didn't start; see adopt. */
  adopted?: boolean;
}

export const isAskRun = (run: AgentRun) => run.kind === 'ask';

/** An automation's run: the server runs it, no agent here. */
export const isLinkedRun = (run: AgentRun) => run.kind === 'automation';

/** What an automation run started on a line is, to record it. */
export interface LinkedRunStart {
  kind: 'automation';
  name: string;
  automationId: string;
  automationRunId: string;
}

/**
 * Rows that repeat another row's device job, each with the row kept in its
 * place.
 *
 * Every open tab and device takes on the jobs it has no row for (see
 * adopt-runs.ts), and rows sync: two of them that look before the other's
 * row arrives each record the job, and the job, with its questions, is
 * listed once per row. The row that started the job is kept over one taken
 * on, then the lowest id, so every device that settles this drops the same
 * rows.
 */
export function duplicateJobRows(runs: AgentRun[]): Map<string, string> {
  const keepers = new Map<string, AgentRun>();
  const better = (a: AgentRun, b: AgentRun) =>
    !!a.adopted !== !!b.adopted ? !a.adopted : a.id < b.id;
  for (const run of runs) {
    if (!run.remoteJobId) continue;
    const kept = keepers.get(run.remoteJobId);
    if (!kept || better(run, kept)) keepers.set(run.remoteJobId, run);
  }
  const dropped = new Map<string, string>();
  for (const run of runs) {
    const kept = run.remoteJobId && keepers.get(run.remoteJobId);
    if (kept && kept.id !== run.id) dropped.set(run.id, kept.id);
  }
  return dropped;
}

/** What a run used, as its runner reported it; absent parts are unknown. */
export interface AgentRunUsage {
  costUsd?: number | null;
  tokens?: number | null;
}

/** A run's cost for run lists: "$0.42", or "<$0.01" for less than a cent. */
export const formatRunCost = (costUsd: number): string =>
  costUsd < 0.01 ? '<$0.01' : `$${costUsd.toFixed(2)}`;

const usagePatch = (usage: AgentRunUsage | undefined) => {
  const patch: { costUsd?: number; tokens?: number } = {};
  if (typeof usage?.costUsd === 'number' && Number.isFinite(usage.costUsd)) {
    patch.costUsd = usage.costUsd;
  }
  if (typeof usage?.tokens === 'number' && Number.isFinite(usage.tokens)) {
    patch.tokens = usage.tokens;
  }
  return patch;
};

/** What a run was set up with, recorded as it learns each part. */
export type AgentRunDetails = Partial<
  Pick<AgentRun, 'harness' | 'model' | 'folder' | 'input'>
>;

/**
 * Newest runs to keep. Runs live in userdata, which syncs — an unbounded
 * history would grow that document forever for no benefit, since a run older
 * than the last few dozen has never once been the one anybody wanted.
 */
const MAX_RUNS = 60;
/**
 * The device jobs of runs deleted here, by hand or by pruning, so the Agents
 * page doesn't take them on again (see adopt-runs.ts). Per browser; the
 * newest are kept.
 */
const DISMISSED_JOBS_KEY = 'notesgraph:agent-runs:dismissed-jobs';
const MAX_DISMISSED = 1000;

const readDismissed = (): string[] => {
  try {
    const list: unknown = JSON.parse(
      globalThis.localStorage?.getItem(DISMISSED_JOBS_KEY) ?? '[]'
    );
    return Array.isArray(list) ? list.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

const writeDismissed = (ids: string[]) => {
  try {
    globalThis.localStorage?.setItem(
      DISMISSED_JOBS_KEY,
      JSON.stringify(ids.slice(-MAX_DISMISSED))
    );
  } catch {
    // Without storage a deleted run's job may come back; nothing worse.
  }
};

/** How much of a result to keep for the run list. */
const SUMMARY_CHARS = 200;

/** How much of a run's input to keep for its details; rows sync. */
const INPUT_CHARS = 1000;

/** Longest run title kept, matching the server's cap on a job's. */
const TITLE_CHARS = 200;

/**
 * Run history, in this user's userdata DB rather than the shared workspace one:
 * runs are per-person and high-volume, and a tool-call history in the shared
 * document would be synced by every collaborator forever.
 */
export class AgentRunsStore extends Store {
  constructor(
    private readonly workspaceDBService: WorkspaceDBService,
    private readonly logsStore: AgentRunLogsStore
  ) {
    super();
  }

  private get table() {
    return this.workspaceDBService.userdataDB$.value.agentRuns;
  }

  watchRuns(): LiveData<AgentRun[]> {
    return this.workspaceDBService.userdataDB$
      .map(db => LiveData.from(db.agentRuns.find$(), []))
      .flat()
      .map(rows => {
        const runs = rows as AgentRun[];
        // Listed once even before dropDuplicateJobs has removed the copies.
        const dropped = duplicateJobRows(runs);
        return runs
          .filter(run => !dropped.has(run.id))
          .sort((a, b) => b.startedAt - a.startedAt);
      });
  }

  watchRunsForDoc(docId: string): LiveData<AgentRun[]> {
    return this.watchRuns().map(runs =>
      runs.filter(run => run.docId === docId)
    );
  }

  start(agent: { id: string; name: string }, target: AgentTarget): string {
    // A new run of the same agent on the same note (the next pass over a task
    // list, or a run again) takes over the earlier run's review.
    for (const run of this.table.find() as AgentRun[]) {
      if (
        run.reviewPending &&
        run.agentId === agent.id &&
        run.docId === target.docId
      ) {
        this.table.update(run.id, { reviewPending: false });
      }
    }
    const row = this.table.create({
      agentId: agent.id,
      agentName: agent.name,
      targetKind: target.kind,
      docId: target.docId,
      blockId: target.kind === 'block' ? target.blockId : undefined,
      blockIds: target.kind === 'selection' ? target.blockIds : undefined,
      status: 'running',
      startedAt: Date.now(),
    });
    this.prune();
    return row.id;
  }

  /**
   * Record an automation run started on `target`, as the server answered
   * its start. It is running until LinkedRunsService settles it.
   */
  startLinked(
    start: LinkedRunStart,
    target: AgentTarget,
    title?: string
  ): string {
    const row = this.table.create({
      agentId: `automation:${start.automationId}`,
      agentName: start.name,
      targetKind: target.kind,
      docId: target.docId,
      blockId: target.kind === 'block' ? target.blockId : undefined,
      blockIds: target.kind === 'selection' ? target.blockIds : undefined,
      title:
        title?.replace(/\s+/g, ' ').trim().slice(0, TITLE_CHARS) || undefined,
      status: 'running',
      startedAt: Date.now(),
      kind: start.kind,
      automationId: start.automationId,
      automationRunId: start.automationRunId,
    });
    this.prune();
    return row.id;
  }

  /**
   * Record a chat about `parent` as it is first asked. It keeps the parent's
   * agent and note, but no blocks: it is about the run, not on them.
   */
  startAsk(parent: AgentRun): string {
    const row = this.table.create({
      agentId: parent.agentId,
      agentName: parent.agentName,
      targetKind: 'ask',
      docId: parent.docId,
      title: `Ask: ${parent.title || parent.agentName}`.slice(0, TITLE_CHARS),
      status: 'running',
      startedAt: Date.now(),
      harness: parent.harness,
      deviceKey: parent.deviceKey,
      kind: 'ask',
      parentRunId: parent.id,
    });
    this.prune();
    return row.id;
  }

  /** The newest chat about `runId`, to show again and go on with. */
  latestAsk(runId: string): AgentRun | undefined {
    return (this.table.find() as AgentRun[])
      .filter(run => run.kind === 'ask' && run.parentRunId === runId)
      .sort((a, b) => b.startedAt - a.startedAt)[0];
  }

  /** A chat asked again: it is answering until `finish` says otherwise. */
  resumeAsk(askId: string): boolean {
    const row = this.table.get(askId);
    if (!row) return false;
    this.table.update(askId, { status: 'running', error: undefined });
    return true;
  }

  watchRun(runId: string): LiveData<AgentRun | undefined> {
    return this.watchRuns().map(runs => runs.find(run => run.id === runId));
  }

  /** Name the run: from its target as it starts, then as the agent calls it. */
  setTitle(runId: string, title: string): void {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, TITLE_CHARS);
    const row = this.table.get(runId);
    if (!clean || !row || row.title === clean) return;
    this.table.update(runId, { title: clean });
  }

  /** Record which device job a remote run became, so its log can be found. */
  /** Every run this browser has recorded, as it stands now. */
  runs(): AgentRun[] {
    return this.table.find() as AgentRun[];
  }

  /**
   * A run recorded as failed because its start went unanswered, though its
   * job was queued: attach the job and count it as running again, so it is
   * settled from the job like any other.
   */
  reattach(runId: string, remoteJobId: string, deviceKey: string): void {
    if (!this.table.get(runId)) return;
    this.table.update(runId, {
      remoteJobId,
      deviceKey,
      status: 'running',
      error: undefined,
      durationMs: undefined,
    });
  }

  /**
   * Record a device job this browser didn't start (another agent's
   * subtask, a run started on another device, an automation's) so it shows
   * on the Agents page with its questions. It starts as running; the caller
   * settles it from the job. Returns the new run's id.
   */
  adopt(job: {
    id: string;
    agentId: string;
    agentName: string;
    deviceKey: string;
    title?: string | null;
    targetKind?: string | null;
    docId: string;
    blockId?: string | null;
    createdAt: number;
    /** For a plan's step: its plan run. */
    planRunId?: string | null;
  }): string {
    const row = this.table.create({
      agentId: job.agentId,
      agentName: job.agentName,
      // An automation's run on no note has nothing to run again on.
      targetKind: job.targetKind || (job.docId ? 'block' : 'automation'),
      docId: job.docId,
      blockId: job.blockId || undefined,
      title: job.title || undefined,
      status: 'running',
      startedAt: job.createdAt * 1000,
      remoteJobId: job.id,
      deviceKey: job.deviceKey,
      adopted: true,
      planRunId: job.planRunId || undefined,
    });
    this.prune();
    return row.id;
  }

  /**
   * Remove the rows that repeat another's device job (see duplicateJobRows).
   * Unlike delete, the job is not dismissed: its kept row still shows it.
   * Chats about a removed row move to the kept one.
   */
  dropDuplicateJobs(): void {
    const runs = this.table.find() as AgentRun[];
    const dropped = duplicateJobRows(runs);
    if (dropped.size === 0) return;
    for (const run of runs) {
      const keeper = run.parentRunId && dropped.get(run.parentRunId);
      if (keeper) this.table.update(run.id, { parentRunId: keeper });
    }
    dropped.forEach((_, id) => this.table.delete(id));
    this.logsStore.delete([...dropped.keys()]).catch(() => {
      // A transcript left behind is harmless; it just isn't reachable.
    });
  }

  attachRemote(runId: string, remoteJobId: string, deviceKey: string): void {
    if (!this.table.get(runId)) return;
    this.table.update(runId, { remoteJobId, deviceKey });
  }

  /** Record what a run was set up with, for its details tab. */
  describe(runId: string, details: AgentRunDetails): void {
    if (!this.table.get(runId)) return;
    const patch = Object.fromEntries(
      Object.entries(details).filter(([, value]) => value !== undefined)
    ) as AgentRunDetails;
    if (patch.input !== undefined) {
      patch.input =
        patch.input.length > INPUT_CHARS
          ? `${patch.input.slice(0, INPUT_CHARS - 1)}…`
          : patch.input;
    }
    if (Object.keys(patch).length) this.table.update(runId, patch);
  }

  /**
   * Record what a run has used so far. Only reported parts are written, and
   * only when they changed: rows sync, and a run is polled every few seconds.
   */
  setUsage(runId: string, usage: AgentRunUsage): void {
    const row = this.table.get(runId);
    if (!row) return;
    const patch = usagePatch(usage);
    if (patch.costUsd === row.costUsd) delete patch.costUsd;
    if (patch.tokens === row.tokens) delete patch.tokens;
    if (Object.keys(patch).length) this.table.update(runId, patch);
  }

  /** Note whether a device run is waiting for a free job slot; see AgentRun. */
  setWaitingForSlot(runId: string, waiting: boolean): void {
    const row = this.table.get(runId);
    if (!row || !!row.waitingForSlot === waiting) return;
    this.table.update(runId, { waitingForSlot: waiting });
  }

  /** Rows that say they are running, whoever is (or was) running them. */
  runningRuns(): AgentRun[] {
    return (this.table.find() as AgentRun[]).filter(
      run => run.status === 'running'
    );
  }

  finish(
    runId: string,
    outcome: (
      | { status: 'done'; steps: number; output: string }
      | { status: 'cancelled'; steps: number }
      | { status: 'error'; steps: number; error: string }
    ) & { usage?: AgentRunUsage },
    /** When it ended, if not now — a run settled after the fact. */
    endedAt = Date.now()
  ): void {
    const row = this.table.get(runId);
    if (!row) return;
    this.table.update(runId, {
      ...usagePatch(outcome.usage),
      status: outcome.status,
      durationMs: Math.max(0, endedAt - row.startedAt),
      steps: outcome.steps,
      summary:
        outcome.status === 'done'
          ? outcome.output.slice(0, SUMMARY_CHARS)
          : undefined,
      error: outcome.status === 'error' ? outcome.error : undefined,
      // A run settled again after the fact keeps the review it had. A chat
      // changed nothing, so there is nothing to review; a plan's steps are
      // reviewed at its gates, and an automation is not an agent's work.
      reviewPending:
        !row.kind &&
        !row.planRunId &&
        outcome.status === 'done' &&
        (row.status === 'running' || row.reviewPending),
    });
  }

  /** Runs that finished and wait for the reader, newest first. */
  watchPendingReview(): LiveData<AgentRun[]> {
    return this.watchRuns().map(runs => runs.filter(run => run.reviewPending));
  }

  /** The reader approved the run, or looked at it and moved on. */
  settleReview(runId: string): void {
    if (!this.table.get(runId)?.reviewPending) return;
    this.table.update(runId, { reviewPending: false });
  }

  /**
   * What the run was pointed at, to run it again. Null for a selection run
   * recorded before its blocks were kept.
   */
  targetOf(run: AgentRun): AgentTarget | null {
    switch (run.targetKind) {
      case 'block':
        return run.blockId
          ? { kind: 'block', docId: run.docId, blockId: run.blockId }
          : null;
      case 'selection':
        return run.blockIds?.length
          ? { kind: 'selection', docId: run.docId, blockIds: run.blockIds }
          : null;
      case 'doc':
        return { kind: 'doc', docId: run.docId };
      default:
        return null;
    }
  }

  /** Remove runs from the history, and their transcripts. */
  /** Device jobs whose runs were deleted here: not to be taken on again. */
  dismissedJobIds(): Set<string> {
    return new Set(readDismissed());
  }

  delete(runIds: string[]): void {
    const jobs = runIds
      .map(id => (this.table.get(id) as AgentRun | null)?.remoteJobId)
      .filter((id): id is string => !!id);
    if (jobs.length) writeDismissed([...readDismissed(), ...jobs]);
    runIds.forEach(id => this.table.delete(id));
    this.logsStore.delete(runIds).catch(() => {
      // A transcript left behind is harmless; it just isn't reachable.
    });
  }

  /** Drop the oldest rows beyond MAX_RUNS, and their transcripts. */
  private prune(): void {
    const rows = this.table.find();
    if (rows.length <= MAX_RUNS) return;
    const dropped = rows
      .slice()
      .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
      .slice(MAX_RUNS);
    this.delete(dropped.map(row => row.id));
  }
}
