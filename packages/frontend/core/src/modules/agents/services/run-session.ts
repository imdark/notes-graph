import { LiveData, Service } from '@notesgraph/infra';
import { Subject } from 'rxjs';

import { type Agent, type AgentKind, agentKind } from '../stores/agents';
import type { AgentContext } from './context';
import {
  AgentAlreadyRunningError,
  type AgentExecutorService,
  type AgentRunOptions,
} from './executor';
import { type AgentBlockRef, lastBlockTouched } from './focus-block';
import type { RemoteQuestion } from './remote-runner';
import {
  type AgentTarget,
  agentTargetBlockIds,
  agentTargetKey,
} from './target';
import type { AgentTaskClaimService } from './task-claim';

/** A run asked for while another was going, waiting its turn. */
export interface QueuedAgentRun {
  id: string;
  agent: Agent;
  target: AgentTarget;
  targetLabel: string;
  /** Which run over the target's task list this is; see `continueList`. */
  pass: number;
  /** What the agent reads instead of the target's text; see `start`. */
  brief?: AgentContext;
}

/**
 * Most runs over one task list before it stops, however many tasks each
 * finishes, so a list that keeps growing can't keep an agent going forever.
 */
const MAX_LIST_PASSES = 10;

/**
 * Most runs one fan-out starts at once, so a long list under a block can't
 * put dozens of agents (and device worktrees) to work in one click.
 */
const MAX_FAN_OUT = 20;

/** A run that has ended for good, for the reader to confirm or undo. */
export interface AgentRunFinished {
  sessionId: string;
  /** The run record, for the name the agent gave it; null if none was made. */
  runId: string | null;
  agentName: string;
  targetLabel: string;
  /** The note the run was on; the Agents panel lives on that note's page. */
  docId: string;
  /** What the agent said, or why it failed. */
  output: string;
  failed: boolean;
  /** Whether {@link AgentRunSessionService.undo} can put the note back. */
  undoable: boolean;
}

export interface AgentRunSession {
  /** This session, for stopping or dismissing it; not the run record. */
  id: string;
  /** The run record, once the executor has made one. */
  runId: string | null;
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  /** Whether the output is an answer to keep or a report on work done. */
  agentKind: AgentKind;
  target: AgentTarget;
  /** What was targeted, in words, for the panel header. */
  targetLabel: string;
  output: string;
  /** Transcript so far — tool calls, results, the answer. */
  log: string;
  /** The device job, for a remote run; what questions are answered against. */
  remoteJobId: string | null;
  /** What the run is waiting for the reader to answer. */
  questions: RemoteQuestion[];
  error: string | null;
  /**
   * The run that holds this run's task, when the server refused this one for
   * it; {@link AgentRunSessionService.startAnyway} starts it beside that run.
   */
  heldBy?: string | null;
  running: boolean;
  /** On the tab's own model, so other on-device runs queue behind it. */
  onDevice: boolean;
  /** The brief it was given, if any; part of what makes it one run. */
  briefText?: string;
  /**
   * The block the run is on: the last one a tool call named, else the block
   * it was started on. What the run card's Show link jumps to.
   */
  focus: AgentBlockRef | null;
}

const targetFocus = (target: AgentTarget): AgentBlockRef | null => {
  switch (target.kind) {
    case 'block':
      return { docId: target.docId, blockId: target.blockId };
    case 'selection':
      return target.blockIds[0]
        ? { docId: target.docId, blockId: target.blockIds[0] }
        : null;
    case 'doc':
      return null;
  }
};

const targetLabel = (target: AgentTarget): string => {
  switch (target.kind) {
    case 'block':
      return 'the selected block';
    case 'selection':
      return `${target.blockIds.length} selected blocks`;
    case 'doc':
      return 'this note';
  }
};

/** The label once the task it is on has been read: the task, by its text. */
const titledLabel = (target: AgentTarget, title: string): string => {
  const more = agentTargetBlockIds(target).length - 1;
  return more > 0 ? `“${title}” and ${more} more` : `“${title}”`;
};

const runKey = (agentId: string, target: AgentTarget) =>
  `${agentId}:${agentTargetKey(target)}`;

/**
 * What makes a run "the same run" for de-duplication: the agent, the
 * target, and, for a run given a brief, the brief. A brief's target only
 * files its record (see start), so two different briefs on one target are
 * two runs: two "Fix with Claude" on pull requests with no task of their
 * own both file under the same note, and must not collapse into one.
 */
const sessionKey = (
  agentId: string,
  target: AgentTarget,
  briefText?: string
) =>
  briefText
    ? `${runKey(agentId, target)}#${briefText}`
    : runKey(agentId, target);

/**
 * The agent runs the reader is looking at.
 *
 * Runs can be started from places that have nowhere to show a result — the
 * slash menu closes the moment it's used — so the runs live here and the
 * Agents side panel renders them. Starting a run from the editor therefore
 * means "start it and open the panel", not "build a second piece of run UI".
 *
 * Runs go side by side: working down a task list means picking the next
 * block while the agent is still on the last one. A device run gets its own
 * worktree and a cloud run is a server request, so those start at once. The
 * exception is the on-device model — one engine in the tab, which can only
 * answer one run at a time — so an on-device run asked for while another is
 * going queues behind it.
 */
export class AgentRunSessionService extends Service {
  constructor(
    private readonly executor: AgentExecutorService,
    private readonly taskClaim: AgentTaskClaimService
  ) {
    super();
  }

  /** Fires once a run — all passes over its task list — has ended. */
  readonly finished$ = new Subject<AgentRunFinished>();

  /** The note as it was before a run first touched it, by {@link runKey}. */
  private readonly snapshots = new Map<string, Uint8Array | null>();
  private readonly taking = new Map<string, Promise<void>>();

  /** Runs going or finished and not yet dismissed, oldest first. */
  readonly sessions$ = new LiveData<AgentRunSession[]>([]);

  /** On-device runs waiting for the one going to end, oldest first. */
  readonly queue$ = new LiveData<QueuedAgentRun[]>([]);

  /** Aborts each running session; cleared once it is stopped or ends. */
  private readonly controllers = new Map<string, AbortController>();
  private nextId = 0;

  /** Whether this agent's runs wait their turn rather than going at once. */
  queues(agent: Agent): boolean {
    return this.executor.harnessFor(agent) === 'on-device';
  }

  /**
   * Whether this tab claims and hands back the tasks of this agent's runs. A
   * device run's job does that on the server — queued when it is asked for,
   * in progress once a device claims it, handed back when it ends however it
   * ends — so a tab that closes, or a run that fails or times out on its
   * device, can't leave tasks stuck; and two writers would race on them:
   * each gives a to-do its first status chip, and the line ends with two.
   * Research handed to the server's runner is such a job too (see
   * {@link place}).
   */
  private claimsHere(agent: Agent): boolean {
    return (
      this.executor.harnessFor(agent) !== 'remote' &&
      !this.onServerRunner.has(agent.id)
    );
  }

  /** The agents whose runs the server's runner takes; see {@link place}. */
  private readonly onServerRunner = new Set<string>();

  /**
   * Find out whether this agent's run is handed to the server's runner,
   * before anything is claimed for it here.
   */
  private async place(agent: Agent): Promise<void> {
    const handed = await this.executor
      .runsOnServerRunner(agent)
      .catch(() => false);
    if (handed) this.onServerRunner.add(agent.id);
    else this.onServerRunner.delete(agent.id);
  }

  /** Whether an on-device run is going, so another would queue. */
  get onDeviceBusy(): boolean {
    return this.sessions$.value.some(
      session => session.running && session.onDevice
    );
  }

  private isPending(
    agent: Agent,
    target: AgentTarget,
    brief?: AgentContext
  ): boolean {
    const key = sessionKey(agent.id, target, brief?.text);
    return (
      this.sessions$.value.some(
        session =>
          session.running &&
          sessionKey(session.agentId, session.target, session.briefText) === key
      ) ||
      this.queue$.value.some(
        run => sessionKey(run.agent.id, run.target, run.brief?.text) === key
      )
    );
  }

  /**
   * Run now, or queue behind the on-device run that's going. Resolves when
   * this run ends; callers that just want the panel to light up can ignore
   * the promise. Asking again for a run already going or queued does nothing.
   *
   * The tasks it is on are marked queued straight away, before any work, so
   * another agent working the same list leaves them alone, and go to in
   * progress once the agent picks the run up. A device run's are claimed by
   * the server around its job instead (see {@link claimsHere}).
   *
   * With a `brief`, the agent reads that instead of the target's text, and
   * the target only places the run's record (see AgentExecutorService.run).
   *
   * A fan-out agent on a block with sub-blocks starts one run per sub-block
   * instead (see {@link fanOut}).
   */
  async start(
    agent: Agent,
    target: AgentTarget,
    brief?: AgentContext
  ): Promise<void> {
    if (agentKind(agent) === 'fan-out' && target.kind !== 'doc' && !brief) {
      const children = await this.fanOut(target);
      if (children.length) {
        await Promise.all(
          children.map(child => this.schedule(agent, child, 1))
        );
        return;
      }
    }
    await this.schedule(agent, target, 1, brief);
  }

  /**
   * The runs a fan-out agent on `target` splits into: one per sub-block (see
   * subBlockIds), at most {@link MAX_FAN_OUT}. Each is an ordinary block run,
   * so it claims, loops and is listed by its own item, and reads the block it
   * came from as the trail above it.
   */
  private async fanOut(target: AgentTarget): Promise<AgentTarget[]> {
    const ids = await this.taskClaim.subBlocks(target).catch(() => []);
    return ids.slice(0, MAX_FAN_OUT).map(blockId => ({
      kind: 'block',
      docId: target.docId,
      blockId,
    }));
  }

  /**
   * Start a run the server refused because another run holds its task (its
   * `heldBy`) anyway, beside that run, in place of the refused run's card.
   */
  async startAnyway(sessionId: string, agent: Agent): Promise<void> {
    const session = this.sessions$.value.find(s => s.id === sessionId);
    if (!session?.heldBy || session.running) return;
    const brief = this.refusedBriefs.get(sessionId);
    this.dismiss(sessionId);
    await this.schedule(agent, session.target, 1, brief, { force: true });
  }

  /** The brief of each run refused for a held task, for startAnyway. */
  private readonly refusedBriefs = new Map<string, AgentContext | undefined>();

  /** {@link start}, for the `pass`th run over the target's task list. */
  private async schedule(
    agent: Agent,
    target: AgentTarget,
    pass: number,
    brief?: AgentContext,
    options?: AgentRunOptions
  ): Promise<void> {
    // Only Research can be handed on; every other run is claimed at once.
    if (this.executor.harnessFor(agent) === 'research') await this.place(agent);
    if (this.isPending(agent, target, brief)) return;
    if (this.claimsHere(agent)) this.claim(target);
    this.name(agent, target, brief);
    if (this.queues(agent) && this.onDeviceBusy) {
      this.queue$.setValue([
        ...this.queue$.value,
        {
          id: `q${++this.nextId}`,
          agent,
          target,
          targetLabel: brief?.label ?? targetLabel(target),
          pass,
          brief,
        },
      ]);
      return;
    }
    await this.runNow(
      agent,
      target,
      brief?.label ?? targetLabel(target),
      pass,
      brief,
      options
    );
  }

  /** Take a run out of the queue before it starts. */
  dequeue(id: string): void {
    const run = this.queue$.value.find(run => run.id === id);
    this.queue$.setValue(this.queue$.value.filter(run => run.id !== id));
    if (run) this.unclaim(run.target);
  }

  private claim(target: AgentTarget): void {
    this.taskClaim.markQueued(target).catch(() => {
      // A run must not fail because its task couldn't be marked.
    });
  }

  /**
   * Label the run — queued or going — by the task it is on, once its text is
   * read, so a list of runs down a task list reads as the tasks themselves.
   */
  private name(agent: Agent, target: AgentTarget, brief?: AgentContext): void {
    // A brief names its own run.
    if (target.kind === 'doc' || brief) return;
    const key = runKey(agent.id, target);
    this.taskClaim
      .titleOf(target)
      .then(title => {
        if (!title) return;
        const targetLabel = titledLabel(target, title);
        this.queue$.setValue(
          this.queue$.value.map(run =>
            runKey(run.agent.id, run.target) === key
              ? { ...run, targetLabel }
              : run
          )
        );
        this.sessions$.setValue(
          this.sessions$.value.map(session =>
            runKey(session.agentId, session.target) === key
              ? { ...session, targetLabel }
              : session
          )
        );
      })
      .catch(() => {
        // The generic label stands.
      });
  }

  /** Whether any agent's run is going or queued on this target. */
  isBusyOn(target: AgentTarget): boolean {
    const key = agentTargetKey(target);
    return (
      this.sessions$.value.some(
        session => session.running && agentTargetKey(session.target) === key
      ) || this.queue$.value.some(run => agentTargetKey(run.target) === key)
    );
  }

  /**
   * Hand back tasks the run never moved on from queued, or from the in
   * progress `started` put them in.
   */
  private unclaim(target: AgentTarget, started?: Promise<string[]>): void {
    this.taskClaim
      .release(target, () => this.isBusyOn(target), started)
      .catch(() => {});
  }

  private runNext(): void {
    const [next, ...rest] = this.queue$.value;
    if (!next) return;
    this.queue$.setValue(rest);
    this.runNow(
      next.agent,
      next.target,
      next.targetLabel,
      next.pass,
      next.brief
    ).catch(console.error);
  }

  private async runNow(
    agent: Agent,
    target: AgentTarget,
    label: string,
    pass: number,
    brief?: AgentContext,
    options?: AgentRunOptions
  ): Promise<void> {
    const id = `s${++this.nextId}`;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const onDevice = this.queues(agent);
    const claims = this.claimsHere(agent);
    // What was left to do as the run started, to tell whether it got any of
    // it done.
    const before = this.taskClaim.unfinished(target).catch((): string[] => []);
    let answered = false;
    // Only the first pass over a list: undoing means back to before any ran.
    this.keepSnapshot(runKey(agent.id, target), target);

    // The last run of this agent on this target has ended; this one takes
    // its place rather than stacking up beside it.
    const key = sessionKey(agent.id, target, brief?.text);
    this.sessions$.setValue([
      ...this.sessions$.value.filter(
        session =>
          sessionKey(session.agentId, session.target, session.briefText) !== key
      ),
      {
        id,
        runId: null,
        agentId: agent.id,
        agentName: agent.name,
        agentEmoji: agent.emoji,
        agentKind: agentKind(agent),
        target,
        targetLabel: label,
        output: '',
        log: '',
        remoteJobId: null,
        questions: [],
        error: null,
        heldBy: null,
        running: true,
        onDevice,
        briefText: brief?.text,
        focus: targetFocus(target),
      },
    ]);

    const patch = (fn: (prev: AgentRunSession) => AgentRunSession) => {
      // A dismissed session's events are stale.
      const sessions = this.sessions$.value;
      const index = sessions.findIndex(session => session.id === id);
      if (index < 0) return;
      const next = sessions.slice();
      next[index] = fn(sessions[index]);
      this.sessions$.setValue(next);
    };

    // Set at the first step: the agent has picked the run up — a device run
    // only once the device takes its job — so its tasks go from queued to in
    // progress. Resolves to the tasks moved, to hand back when the run ends.
    let started: Promise<string[]> | undefined;
    // Whether the output shown is a device run's status, not an answer.
    let showingStatus = false;

    try {
      for await (const event of this.executor.run(
        agent,
        target,
        controller.signal,
        brief,
        options
      )) {
        if (event.type === 'started') {
          patch(prev => ({ ...prev, runId: event.runId }));
        } else if (event.type === 'step' && claims) {
          started ??= this.taskClaim.markStarted(target).catch(() => {
            // A run must not fail because its task couldn't be marked.
            return [];
          });
        } else if (event.type === 'waiting') {
          patch(prev => ({
            ...prev,
            remoteJobId: event.jobId,
            questions: event.questions,
          }));
        } else if (event.type === 'log') {
          patch(prev => {
            const log = prev.log + event.text;
            // A remote log arrives in chunks that can split a line, so look
            // from the start of the line the new text continues.
            const touched = lastBlockTouched(
              log.slice(prev.log.lastIndexOf('\n') + 1),
              target.docId
            );
            return { ...prev, log, focus: touched ?? prev.focus };
          });
        } else if (event.type === 'text') {
          patch(prev => ({ ...prev, output: prev.output + event.delta }));
        } else if (event.type === 'status') {
          // A device run's status stands in for its answer until it has
          // one, and goes once the device is running it.
          showingStatus = !!event.text;
          patch(prev => ({ ...prev, output: event.text }));
        } else if (event.type === 'error') {
          if (event.heldBy) this.refusedBriefs.set(id, brief);
          patch(prev => ({
            ...prev,
            error: event.message,
            heldBy: event.heldBy ?? null,
          }));
        } else if (event.type === 'done') {
          answered = true;
          // A device or cloud run streams only its status ("Queued on
          // cloud…"); its answer comes with `done`, and replaces that.
          if (event.output || showingStatus) {
            patch(prev => ({ ...prev, output: event.output }));
          }
        }
      }
    } catch (err) {
      const message =
        err instanceof AgentAlreadyRunningError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err);
      patch(prev => ({ ...prev, error: message }));
    } finally {
      patch(prev => ({ ...prev, running: false, questions: [] }));
      if (onDevice) this.runNext();
      if (answered && !controller.signal.aborted) {
        // The controller stays registered until the list is settled, so
        // stopping or dismissing the run also stops the next pass.
        this.continueList(
          id,
          controller,
          agent,
          target,
          before,
          pass,
          started,
          brief,
          options
        ).catch(console.error);
      } else {
        this.controllers.delete(id);
        if (claims) this.unclaim(target, started);
        if (controller.signal.aborted) this.keep(id);
        else this.announce(id, agent, target).catch(console.error);
      }
    }
  }

  /** Take the note's state before the first pass; later passes keep it. */
  private keepSnapshot(key: string, target: AgentTarget): void {
    if (this.snapshots.has(key)) return;
    this.snapshots.set(key, null);
    const taking = Promise.resolve()
      .then(() => this.taskClaim.snapshot(target))
      .then(snapshot => void this.snapshots.set(key, snapshot))
      // No snapshot just means the run can't be undone.
      .catch(() => {});
    this.taking.set(key, taking);
  }

  /** Tell the reader a run has ended, unless it was stopped or dismissed. */
  private async announce(
    sessionId: string,
    agent: Agent,
    target: AgentTarget
  ): Promise<void> {
    await this.taking.get(runKey(agent.id, target));
    const session = this.sessions$.value.find(s => s.id === sessionId);
    if (!session) return;
    const key = runKey(agent.id, target);
    this.finished$.next({
      sessionId,
      runId: session.runId,
      agentName: agent.name,
      targetLabel: session.targetLabel,
      docId: target.docId,
      output: session.error ?? session.output,
      failed: !!session.error,
      undoable: !!this.snapshots.get(key),
    });
  }

  private discardSnapshot(key: string): void {
    this.snapshots.delete(key);
    this.taking.delete(key);
  }

  /** The reader accepted a run's work; the snapshot is no longer needed. */
  keep(sessionId: string): void {
    const session = this.sessions$.value.find(s => s.id === sessionId);
    if (session) this.discardSnapshot(runKey(session.agentId, session.target));
  }

  /** Whether this tab still holds the note as it was before the run. */
  canUndo(sessionId: string): boolean {
    const session = this.sessions$.value.find(s => s.id === sessionId);
    return (
      !!session && !!this.snapshots.get(runKey(session.agentId, session.target))
    );
  }

  /** The reader denied a run's work: put the note back as it was before. */
  async undo(sessionId: string): Promise<boolean> {
    const session = this.sessions$.value.find(s => s.id === sessionId);
    if (!session) return false;
    const key = runKey(session.agentId, session.target);
    const snapshot = this.snapshots.get(key);
    if (!snapshot) return false;
    await this.taskClaim.revert(session.target, snapshot);
    this.discardSnapshot(key);
    return true;
  }

  /**
   * Work a task list until it is done: once a run over it ends, run again
   * while tasks are still open and the run just ended finished some. A run
   * that finished none ends the loop, since another would only repeat it;
   * so does stopping or dismissing the run.
   *
   * Tasks the run moved to in progress but didn't finish go back to to-do
   * before the next pass, so it claims them again like the rest.
   */
  private async continueList(
    sessionId: string,
    controller: AbortController,
    agent: Agent,
    target: AgentTarget,
    before: Promise<string[]>,
    pass: number,
    started?: Promise<string[]>,
    brief?: AgentContext,
    options?: AgentRunOptions
  ): Promise<void> {
    let again = false;
    try {
      const [was, left] = await Promise.all([
        before,
        this.taskClaim.unfinished(target, true),
      ]);
      again =
        !controller.signal.aborted &&
        this.sessions$.value.some(session => session.id === sessionId) &&
        left.length > 0 &&
        left.length < was.length &&
        pass < MAX_LIST_PASSES;
    } catch {
      // The list couldn't be read; leave it as the run left it.
    } finally {
      this.controllers.delete(sessionId);
    }
    const claims = this.claimsHere(agent);
    if (again) {
      if (claims)
        await this.taskClaim.handBack(target, started).catch(() => {});
      await this.schedule(agent, target, pass + 1, brief, options);
    } else {
      if (claims) this.unclaim(target, started);
      if (controller.signal.aborted) this.keep(sessionId);
      else this.announce(sessionId, agent, target).catch(console.error);
    }
  }

  /** Stop one run; if it was on-device, the next queued one starts. */
  cancel(id: string): void {
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
  }

  /** {@link cancel}, resolving once the run has wound down. */
  async stop(id: string): Promise<void> {
    this.cancel(id);
    await this.sessions$.waitFor(
      sessions =>
        !sessions.some(session => session.id === id && session.running)
    );
  }

  /** Stop everything: every run going and all that are queued. */
  cancelAll(): void {
    for (const run of this.queue$.value) this.unclaim(run.target);
    this.queue$.setValue([]);
    for (const id of Array.from(this.controllers.keys())) this.cancel(id);
  }

  /** Take a session off the panel, stopping it if it is still going. */
  dismiss(id: string): void {
    this.cancel(id);
    this.keep(id);
    this.refusedBriefs.delete(id);
    this.sessions$.setValue(
      this.sessions$.value.filter(session => session.id !== id)
    );
  }

  clear(): void {
    this.cancelAll();
    this.sessions$.setValue([]);
  }
}
