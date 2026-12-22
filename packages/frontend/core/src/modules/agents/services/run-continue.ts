import { UserFriendlyError } from '@notesgraph/error';
import { Service } from '@notesgraph/infra';
import { filter, firstValueFrom, map, race, take, timer } from 'rxjs';

import type { WorkspaceService } from '../../workspace';
import type { AgentRunLogsStore, SavedAskChat } from '../stores/agent-run-logs';
import type { AgentRun, AgentRunsStore } from '../stores/agent-runs';
import type { Agent } from '../stores/agents';
import type { AgentsService } from './agents';
import type { AgentContextService } from './context';
import type { AgentExecutorService } from './executor';
import { forkTranscript } from './question-fork';
import type {
  RemoteAgentRunnerService,
  RemoteJob,
  RemoteSteer,
} from './remote-runner';
import {
  canResume,
  continuationBrief,
  FOLLOW_UP_TRANSCRIPT_CHARS,
  resumeBrief,
  type RunChatContext,
  standInAgent,
} from './run-chat';
import type { AgentRunSessionService } from './run-session';

/** How long to wait for a started run to get its record. */
const RUN_RECORD_WAIT_MS = 15_000;
/** How long the tab following a job can take to notice that it ended. */
const SESSION_END_WAIT_MS = 10_000;
/** Most moves between devices followed to find where a run is now. */
const MAX_MOVES_FOLLOWED = 5;

export interface ContinuedRun {
  /** Goes on in the run's own session on its device, not a rebuilt one. */
  resumed: boolean;
  /**
   * The new run's record once it has one; null when it didn't show in time.
   * Rejects when the run couldn't start.
   */
  started: Promise<string | null>;
}

export type SentToRun =
  /** The run is still going and takes the message on its next step. */
  | { kind: 'sent'; steer: RemoteSteer }
  /** The run had ended, so a new one goes on from it with the message. */
  | { kind: 'continued'; runId: string | null };

const hasEnded = (
  status: RemoteJob['status']
): status is 'done' | 'error' | 'cancelled' =>
  status === 'done' || status === 'error' || status === 'cancelled';

/**
 * Carrying on a run that has ended: its session is over, so a new run picks
 * up from it, in the same session where its device keeps one and otherwise
 * from its transcript. Both the Ask tab and a message to a run that turns out
 * to have ended go through here.
 */
export class RunContinueService extends Service {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly runsStore: AgentRunsStore,
    private readonly logsStore: AgentRunLogsStore,
    private readonly contextService: AgentContextService,
    private readonly executor: AgentExecutorService,
    private readonly sessionService: AgentRunSessionService,
    private readonly remoteRunner: RemoteAgentRunnerService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  private get workspaceId() {
    return this.workspaceService.workspace.id;
  }

  /**
   * The agent that ran it. A device run with no agent row (a subtask from
   * start_agent_run, or an agent deleted since) gets one rebuilt from its
   * job, on the device and model it ran on.
   */
  async agentOf(run: AgentRun): Promise<Agent | null> {
    const saved = this.agentsService.agents$.value.find(
      agent => agent.id === run.agentId
    );
    if (saved) return saved;
    const job = run.remoteJobId
      ? await this.remoteRunner
          .get(this.workspaceId, run.remoteJobId)
          .catch(() => null)
      : null;
    return standInAgent(run, job);
  }

  /**
   * The run's transcript and answer, from the server for a device job and
   * from this browser otherwise. Missing parts are left out: a chat or a
   * follow-up can still go on what there is.
   */
  async recordOf(
    run: AgentRun,
    output?: string,
    limit?: number
  ): Promise<RunChatContext> {
    if (run.remoteJobId) {
      const job = await this.remoteRunner
        .get(this.workspaceId, run.remoteJobId)
        .catch(() => null);
      return {
        transcript: forkTranscript(job?.log ?? '', limit),
        output: output ?? job?.result ?? undefined,
      };
    }
    const log = await this.logsStore.get(run.id).catch(() => undefined);
    return { transcript: forkTranscript(log ?? '', limit), output };
  }

  /** Start a run that goes on from `run`, which has ended, with `message`. */
  async continue(
    ended: AgentRun,
    message: string,
    { chat, output }: { chat?: SavedAskChat['turns']; output?: string } = {}
  ): Promise<ContinuedRun> {
    const run = await this.whereItEnded(ended);
    const agent = await this.agentOf(run);
    if (!agent) {
      throw new Error(
        `${run.agentName} has been deleted, so there is no agent to continue it.`
      );
    }
    const target = this.runsStore.targetOf(run);
    if (!target) {
      throw new Error(
        "Which blocks the run was on wasn't recorded, so it can't be continued. Select them and run the agent with Ctrl/⌘ K."
      );
    }
    // A run on a device whose runner keeps sessions goes on in its own
    // session, on that device, where its worktree is.
    const resumed = canResume(run);
    const [task, record] = await Promise.all([
      // Without it, the earlier run's input stands in.
      this.contextService.build(target).catch(() => null),
      resumed ? null : this.recordOf(run, output, FOLLOW_UP_TRANSCRIPT_CHARS),
    ]);
    const brief = record
      ? continuationBrief(task, run, record, message, chat)
      : resumeBrief(task, run, message, chat);
    const running = this.sessionService.start(
      resumed ? { ...agent, deviceKey: run.deviceKey } : agent,
      target,
      brief
    );
    return {
      resumed,
      started: this.runRecord(agent.id, brief.text, running),
    };
  }

  /**
   * Tell a device run something. One still going takes it on its next step.
   * One that has ended can't, so a new run goes on from it with the message:
   * a run's row can say running after its job has ended, when the tab that
   * started it was closed or hasn't looked since.
   */
  async send(run: AgentRun, message: string): Promise<SentToRun> {
    const jobId = run.remoteJobId;
    if (!jobId) {
      throw new Error('Only a run on a device can be sent a message.');
    }
    if (run.status !== 'running') return this.continueEnded(run, message);
    try {
      return {
        kind: 'sent',
        steer: await this.remoteRunner.steer(this.workspaceId, jobId, message),
      };
    } catch (err) {
      // Only a refusal can mean the run has ended. After a lost answer the
      // message may have arrived, and someone else's run stays theirs.
      if (!(err instanceof UserFriendlyError) || err.status !== 400) throw err;
      const job = await this.currentJob(jobId).catch(() => null);
      if (!job) throw err;
      if (hasEnded(job.status)) {
        this.executor.settleFromJob(run.id, job);
        return this.continueEnded(
          {
            ...run,
            status: job.status,
            error: job.error ?? undefined,
          },
          message
        );
      }
      if (job.id === jobId) throw err;
      return {
        kind: 'sent',
        steer: await this.remoteRunner.steer(this.workspaceId, job.id, message),
      };
    }
  }

  private async continueEnded(
    run: AgentRun,
    message: string
  ): Promise<SentToRun> {
    await this.sessionEnded(run.id);
    const { started } = await this.continue(run, message);
    return { kind: 'continued', runId: await started };
  }

  /**
   * The run with the job and device it ended on. Its row can still name the
   * ones it moved away from, where there is no session to go on in. A run
   * moved while it was queued keeps its job and changes only its device.
   */
  private async whereItEnded(run: AgentRun): Promise<AgentRun> {
    if (!run.remoteJobId) return run;
    const job = await this.currentJob(run.remoteJobId).catch(() => null);
    if (!job) return run;
    return { ...run, remoteJobId: job.id, deviceKey: job.deviceKey };
  }

  /** The job carrying a run now: another one once it moved devices. */
  private async currentJob(jobId: string): Promise<RemoteJob> {
    // Past the end of any transcript: only the status is wanted.
    const read = (id: string) =>
      this.remoteRunner.get(this.workspaceId, id, Number.MAX_SAFE_INTEGER);
    let job = await read(jobId);
    for (let hop = 0; job.status === 'moved' && job.movedTo; hop++) {
      if (hop >= MAX_MOVES_FOLLOWED) break;
      job = await read(job.movedTo);
    }
    return job;
  }

  /**
   * Resolves once this tab has stopped following the run. It polls, so it
   * can be a moment behind the job, and until then the executor refuses
   * another run of the same agent on the same target.
   */
  private async sessionEnded(runId: string): Promise<void> {
    await firstValueFrom(
      race(
        this.sessionService.sessions$.pipe(
          filter(
            sessions =>
              !sessions.some(
                session => session.runId === runId && session.running
              )
          )
        ),
        timer(SESSION_END_WAIT_MS)
      ).pipe(take(1))
    );
  }

  private async runRecord(
    agentId: string,
    briefText: string,
    running: Promise<void>
  ): Promise<string | null> {
    const find = () =>
      this.sessionService.sessions$.value.find(
        session =>
          session.agentId === agentId && session.briefText === briefText
      );
    return firstValueFrom(
      race(
        this.sessionService.sessions$.pipe(
          map(() => find()),
          filter(session => !!session?.running && !!session.runId),
          map(session => session?.runId ?? null)
        ),
        timer(RUN_RECORD_WAIT_MS).pipe(map(() => null)),
        running.then(() => {
          const session = find();
          if (session?.error && !session.runId) throw new Error(session.error);
          return session?.runId ?? null;
        })
      )
    );
  }
}
