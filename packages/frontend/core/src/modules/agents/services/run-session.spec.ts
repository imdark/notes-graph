/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { describe, expect, test } from 'vitest';

import type { Agent } from '../stores/agents';
import { type AgentEvent, AgentExecutorService } from './executor';
import { type AgentRunFinished, AgentRunSessionService } from './run-session';
import type { AgentTarget } from './target';
import { AgentTaskClaimService } from './task-claim';

const agent = { id: 'a1', name: 'Worker' } as Agent;
const remote = {
  id: 'a2',
  name: 'Device worker',
  harness: 'remote',
} as Agent;
const cloud = { id: 'a3', name: 'Cloud worker', harness: 'cloud' } as Agent;
/** Research on a server with no model of its own: its runner takes the run. */
const handedOn = { id: 'a5', name: 'Research', harness: 'research' } as Agent;
const research = { id: 'a6', name: 'Research', harness: 'research' } as Agent;
const fanOut = {
  id: 'a4',
  name: 'Fan-out',
  harness: 'cloud',
  kind: 'fan-out',
} as Agent;
const block = (blockId: string): AgentTarget => ({
  kind: 'block',
  docId: 'doc',
  blockId,
});

/**
 * An executor whose runs stay open until the test ends them, recording which
 * block each run was on and whether it was aborted.
 */
const fakeExecutor = () => {
  const runs: {
    agentId: string;
    blockId: string;
    signal: AbortSignal;
    /** End the run; with `answered`, as a run that gave its answer. */
    finish: (answered?: boolean) => void;
  }[] = [];
  const executor = {
    harnessFor: (a: Agent) => a.harness ?? 'on-device',
    runsOnServerRunner: async (a: Agent) => a.id === handedOn.id,
    async *run(
      a: Agent,
      target: AgentTarget,
      signal: AbortSignal
    ): AsyncIterable<AgentEvent> {
      let finish!: (answered?: boolean) => void;
      const ended = new Promise<boolean>(
        resolve => (finish = answered => resolve(!!answered))
      );
      signal.addEventListener('abort', () => finish());
      runs.push({
        agentId: a.id,
        blockId: target.kind === 'block' ? target.blockId : '',
        signal,
        finish,
      });
      yield { type: 'started', runId: `run-${runs.length}` };
      if (await ended) yield { type: 'done', output: 'ok' };
    },
  };
  const { calls, claimedAgain, reverted, claim, open, children } = fakeClaim();
  const framework = new Framework();
  framework.service(AgentExecutorService, executor as any);
  framework.service(AgentTaskClaimService, claim as any);
  framework.service(AgentRunSessionService, [
    AgentExecutorService,
    AgentTaskClaimService,
  ]);
  return {
    runs,
    calls,
    claimedAgain,
    reverted,
    open,
    children,
    sessions: framework.provider().get(AgentRunSessionService),
  };
};

/**
 * Records what was claimed and handed back, without touching a doc. `open`
 * is the target's unfinished tasks, which a test sets as a run "does" them.
 */
const fakeClaim = () => {
  const calls: { op: 'claim' | 'start' | 'release'; target: AgentTarget }[] =
    [];
  const claimedAgain: (() => boolean)[] = [];
  const open = { ids: [] as string[] };
  /** Each block's sub-blocks, for a fan-out run to split into. */
  const children: Record<string, string[]> = {};
  const started: Promise<string[]>[] = [];
  const handedBack: string[][] = [];
  const reverted: Uint8Array[] = [];
  const claim = {
    snapshot: async () => new Uint8Array([1]),
    revert: async (_target: AgentTarget, snapshot: Uint8Array) => {
      reverted.push(snapshot);
    },
    unfinished: async () => [...open.ids],
    markQueued: async (target: AgentTarget) => {
      calls.push({ op: 'claim', target });
    },
    markStarted: async (target: AgentTarget) => {
      calls.push({ op: 'start', target });
      return target.kind === 'block' ? [target.blockId] : [];
    },
    release: async (
      target: AgentTarget,
      again: () => boolean,
      moved: Promise<string[]> = Promise.resolve([])
    ) => {
      calls.push({ op: 'release', target });
      claimedAgain.push(again);
      started.push(moved);
    },
    handBack: async (
      _target: AgentTarget,
      moved: Promise<string[]> = Promise.resolve([])
    ) => {
      handedBack.push(await moved);
    },
    subBlocks: async (target: AgentTarget) =>
      target.kind === 'block' ? (children[target.blockId] ?? []) : [],
    titleOf: async (target: AgentTarget) =>
      target.kind === 'block' ? `Task ${target.blockId}` : null,
  };
  return {
    calls,
    claimedAgain,
    started,
    handedBack,
    reverted,
    claim,
    open,
    children,
  };
};

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('AgentRunSessionService', () => {
  test('a fan-out agent starts one run per sub-block, side by side', async () => {
    const { runs, children, sessions } = fakeExecutor();
    children.list = ['a', 'b', 'c'];

    void sessions.start(fanOut, block('list'));
    await tick();
    await tick();

    expect(runs.map(run => run.blockId)).toEqual(['a', 'b', 'c']);
    expect(
      sessions.sessions$.value.map(session => session.targetLabel)
    ).toEqual(['“Task a”', '“Task b”', '“Task c”']);
    expect(sessions.sessions$.value.every(s => s.running)).toBe(true);
  });

  test('a fan-out agent on a block with no sub-blocks works the block', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(fanOut, block('leaf'));
    await tick();

    expect(runs.map(run => run.blockId)).toEqual(['leaf']);
  });

  test('other agents run on the block, not its sub-blocks', async () => {
    const { runs, children, sessions } = fakeExecutor();
    children.list = ['a', 'b'];

    void sessions.start(cloud, block('list'));
    await tick();

    expect(runs.map(run => run.blockId)).toEqual(['list']);
  });

  test('announces a finished run, and undo puts the note back', async () => {
    const { runs, reverted, sessions } = fakeExecutor();
    const finished: AgentRunFinished[] = [];
    sessions.finished$.subscribe(done => finished.push(done));

    void sessions.start(agent, block('b1'));
    await tick();
    runs[0].finish();
    await tick();

    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({
      output: '',
      failed: false,
      undoable: true,
    });
    await expect(sessions.undo(finished[0].sessionId)).resolves.toBe(true);
    expect(reverted).toEqual([new Uint8Array([1])]);
    // The snapshot is spent.
    await expect(sessions.undo(finished[0].sessionId)).resolves.toBe(false);
  });

  test("a cloud run's answer replaces its queued status", async () => {
    const executor = {
      harnessFor: (a: Agent) => a.harness ?? 'on-device',
      async *run(): AsyncIterable<AgentEvent> {
        yield { type: 'started', runId: 'run-1' };
        yield { type: 'text', delta: 'Queued on cloud…\n' };
        yield { type: 'done', output: 'The answer.' };
      },
    };
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, fakeClaim().claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);
    const finished: AgentRunFinished[] = [];
    sessions.finished$.subscribe(done => finished.push(done));

    void sessions.start(cloud, block('b1'));
    await tick();
    await tick();

    expect(sessions.sessions$.value[0].output).toBe('The answer.');
    expect(finished[0]).toMatchObject({ output: 'The answer.' });
  });

  test('a device run shows its queue status only until the device runs it', async () => {
    let release = () => {};
    const running = new Promise<void>(resolve => (release = resolve));
    let finish = () => {};
    const ended = new Promise<void>(resolve => (finish = resolve));
    const executor = {
      harnessFor: (a: Agent) => a.harness ?? 'on-device',
      async *run(): AsyncIterable<AgentEvent> {
        yield { type: 'started', runId: 'run-1' };
        yield { type: 'status', text: 'Queued on laptop…' };
        yield { type: 'status', text: 'Waiting for a free job slot on laptop' };
        await running;
        yield { type: 'status', text: '' };
        yield { type: 'step', index: 0 };
        await ended;
        yield { type: 'done', output: '' };
      },
    };
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, fakeClaim().claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);

    void sessions.start(remote, block('b1'));
    await tick();
    expect(sessions.sessions$.value[0].output).toBe(
      'Waiting for a free job slot on laptop'
    );

    release();
    await tick();
    expect(sessions.sessions$.value[0]).toMatchObject({
      running: true,
      output: '',
    });

    finish();
    await tick();
    expect(sessions.sessions$.value[0].output).toBe('');
  });

  test('a stopped run is not announced', async () => {
    const { runs, sessions } = fakeExecutor();
    const finished: AgentRunFinished[] = [];
    sessions.finished$.subscribe(done => finished.push(done));

    void sessions.start(agent, block('b1'));
    await tick();
    sessions.cancel(sessions.sessions$.value[0].id);
    await tick();

    expect(runs[0].signal.aborted).toBe(true);
    expect(finished).toEqual([]);
  });

  test('device and cloud runs go side by side', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(remote, block('b1'));
    void sessions.start(remote, block('b2'));
    void sessions.start(cloud, block('b3'));
    void sessions.start(agent, block('b4'));
    await tick();

    expect(runs.map(r => r.blockId)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(sessions.queue$.value).toEqual([]);
    expect(sessions.sessions$.value.map(s => s.running)).toEqual([
      true,
      true,
      true,
      true,
    ]);

    // Ending one leaves the others going.
    runs[1].finish();
    await tick();
    expect(
      sessions.sessions$.value.filter(s => s.running).map(s => s.target)
    ).toEqual([block('b1'), block('b3'), block('b4')]);
  });

  test('stopping one run leaves the others going', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(remote, block('b1'));
    void sessions.start(remote, block('b2'));
    await tick();
    sessions.cancel(sessions.sessions$.value[0].id);
    await tick();

    expect(runs.map(r => r.signal.aborted)).toEqual([true, false]);
  });

  test('once stop resolves, the same agent can be started on it again', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(cloud, block('b1'));
    await tick();
    await sessions.stop(sessions.sessions$.value[0].id);
    void sessions.start(cloud, block('b1'));
    await tick();

    expect(runs.map(r => r.signal.aborted)).toEqual([true, false]);
    expect(sessions.sessions$.value.filter(s => s.running)).toHaveLength(1);
  });

  test('an on-device run asked for while one is going queues', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b2'));
    await tick();

    expect(runs.map(r => r.blockId)).toEqual(['b1']);
    expect(runs[0].signal.aborted).toBe(false);
    expect(sessions.queue$.value.map(r => r.target)).toEqual([block('b2')]);

    runs[0].finish();
    await tick();

    expect(runs.map(r => r.blockId)).toEqual(['b1', 'b2']);
    expect(sessions.queue$.value).toEqual([]);
    const last = sessions.sessions$.value.at(-1);
    expect(last?.target).toEqual(block('b2'));
    expect(last?.running).toBe(true);
  });

  test('runs and queued runs are labelled by the task they are on', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    void sessions.start(agent, block('b2'));
    void sessions.start(agent, {
      kind: 'selection',
      docId: 'doc',
      blockIds: ['b3', 'b4', 'b5'],
    });
    await tick();

    expect(sessions.sessions$.value[0].targetLabel).toBe('“Task b1”');
    expect(sessions.queue$.value.map(r => r.targetLabel)).toEqual([
      '“Task b2”',
      '3 selected blocks',
    ]);

    // The label it had while queued carries over once it starts.
    runs[0].finish();
    await tick();
    expect(sessions.sessions$.value.at(-1)?.targetLabel).toBe('“Task b2”');
  });

  test('asking again for a running or queued run does nothing', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b1'));
    void sessions.start(agent, block('b2'));
    void sessions.start(agent, block('b2'));
    void sessions.start(remote, block('b3'));
    void sessions.start(remote, block('b3'));
    await tick();

    expect(runs).toHaveLength(2);
    expect(sessions.queue$.value).toHaveLength(1);
  });

  test('two different briefs on one target are two runs, side by side', async () => {
    const { runs, sessions } = fakeExecutor();
    const doc = { kind: 'doc' as const, docId: 'doc' };
    const brief = (n: number) => ({
      title: 'Merge 1 pull request',
      label: '1 pull request',
      text: `# Merge 1 pull request\n\n- pull request: …/pull/${n}`,
    });

    void sessions.start(remote, doc, brief(378));
    void sessions.start(remote, doc, brief(379));
    // The same brief again is the same run, and still does nothing.
    void sessions.start(remote, doc, brief(379));
    await tick();

    expect(runs).toHaveLength(2);
    expect(sessions.sessions$.value.filter(s => s.running)).toHaveLength(2);
  });

  test('stop ends the on-device run and the next queued one starts', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b2'));
    sessions.cancel(sessions.sessions$.value[0].id);
    await tick();

    expect(runs[0].signal.aborted).toBe(true);
    expect(runs.map(r => r.blockId)).toEqual(['b1', 'b2']);
  });

  test('stop all ends every run and drops the queue', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    void sessions.start(remote, block('b2'));
    await tick();
    void sessions.start(agent, block('b3'));
    sessions.cancelAll();
    await tick();

    expect(runs).toHaveLength(2);
    expect(runs.every(r => r.signal.aborted)).toBe(true);
    expect(sessions.queue$.value).toEqual([]);
    expect(sessions.sessions$.value.some(s => s.running)).toBe(false);
  });

  test('running again on the same target replaces the finished session', async () => {
    const { runs, sessions } = fakeExecutor();

    void sessions.start(remote, block('b1'));
    await tick();
    runs[0].finish();
    await tick();
    void sessions.start(remote, block('b1'));
    await tick();

    expect(sessions.sessions$.value).toHaveLength(1);
    expect(sessions.sessions$.value[0].running).toBe(true);
  });

  test('the focus follows the block the log says the agent is on', async () => {
    const log: string[] = [];
    let next!: () => void;
    const executor = {
      harnessFor: (a: Agent) => a.harness ?? 'on-device',
      async *run(): AsyncIterable<AgentEvent> {
        yield { type: 'started', runId: 'run-1' };
        while (log.length) {
          await new Promise<void>(resolve => (next = resolve));
          yield { type: 'log', text: log.shift() as string };
        }
      },
    };
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, fakeClaim().claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);
    // A remote log can arrive cut mid-line.
    log.push('→ update_task  {"docId": "doc", "blo', 'ckId": "t2"}\n');

    void sessions.start(agent, { kind: 'doc', docId: 'doc' });
    await tick();
    expect(sessions.sessions$.value[0]?.focus).toBeNull();

    next();
    await tick();
    expect(sessions.sessions$.value[0]?.focus).toBeNull();

    next();
    await tick();
    expect(sessions.sessions$.value[0]?.focus).toEqual({
      docId: 'doc',
      blockId: 't2',
    });
  });

  test('a block run starts focused on its block', async () => {
    const { sessions } = fakeExecutor();
    void sessions.start(agent, block('b1'));
    await tick();
    expect(sessions.sessions$.value[0]?.focus).toEqual({
      docId: 'doc',
      blockId: 'b1',
    });
  });

  test('a queued run claims its task at once, before any work', async () => {
    const { runs, calls, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b2'));
    await tick();

    expect(runs.map(r => r.blockId)).toEqual(['b1']);
    expect(calls).toEqual([
      { op: 'claim', target: block('b1') },
      { op: 'claim', target: block('b2') },
    ]);
  });

  test('a device run leaves its tasks to the server', async () => {
    const { runs, calls, sessions } = fakeExecutor();

    void sessions.start(remote, block('b1'));
    await tick();
    runs[0].finish();
    await tick();

    // Its job claims and hands them back, whatever becomes of this tab.
    expect(calls).toEqual([]);
  });

  test("research handed to the server's runner leaves its tasks to the server", async () => {
    const { runs, calls, sessions } = fakeExecutor();

    void sessions.start(handedOn, block('b1'));
    await tick();
    runs[0].finish();
    await tick();

    // The runner's job claims them; a claim here too left two status chips.
    expect(calls).toEqual([]);
  });

  test('research that runs here claims its task', async () => {
    const { calls, sessions } = fakeExecutor();

    void sessions.start(research, block('b1'));
    await tick();

    expect(calls).toEqual([{ op: 'claim', target: block('b1') }]);
  });

  test('asking again for a pending run does not claim twice', async () => {
    const { calls, sessions } = fakeExecutor();

    void sessions.start(cloud, block('b1'));
    void sessions.start(cloud, block('b1'));
    await tick();

    expect(calls.filter(c => c.op === 'claim')).toHaveLength(1);
  });

  test('a run taken off the queue hands its task back', async () => {
    const { calls, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b2'));
    sessions.dequeue(sessions.queue$.value[0].id);
    await tick();

    expect(calls.at(-1)).toEqual({ op: 'release', target: block('b2') });
  });

  test('stop all hands back the queued runs too', async () => {
    const { calls, sessions } = fakeExecutor();

    void sessions.start(agent, block('b1'));
    await tick();
    void sessions.start(agent, block('b2'));
    sessions.cancelAll();
    await tick();

    expect(calls.filter(c => c.op === 'release').map(c => c.target)).toEqual(
      expect.arrayContaining([block('b1'), block('b2')])
    );
  });

  test('a queued task goes in progress once the agent picks the run up', async () => {
    let pickUp!: () => void;
    let finish!: () => void;
    const executor = {
      harnessFor: (a: Agent) => a.harness ?? 'on-device',
      async *run(): AsyncIterable<AgentEvent> {
        yield { type: 'started', runId: 'run-1' };
        // A run's first step can come late, as a device's waits for its job.
        await new Promise<void>(resolve => (pickUp = resolve));
        yield { type: 'step', index: 0 };
        yield { type: 'step', index: 1 };
        await new Promise<void>(resolve => (finish = resolve));
      },
    };
    const { calls, started, claim } = fakeClaim();
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);

    void sessions.start(cloud, block('b1'));
    await tick();
    expect(calls.map(c => c.op)).toEqual(['claim']);

    pickUp();
    await tick();
    // Once, however many steps follow.
    expect(calls.map(c => c.op)).toEqual(['claim', 'start']);

    finish();
    await tick();
    expect(calls.at(-1)).toEqual({ op: 'release', target: block('b1') });
    expect(await started.at(-1)).toEqual(['b1']);
  });

  test('a run that ends hands back its task unless asked for again', async () => {
    const { runs, calls, claimedAgain, sessions } = fakeExecutor();

    void sessions.start(cloud, block('b1'));
    await tick();
    runs[0].finish();
    await tick();

    expect(calls.at(-1)).toEqual({ op: 'release', target: block('b1') });
    expect(claimedAgain.at(-1)?.()).toBe(false);

    void sessions.start(cloud, block('b1'));
    await tick();
    expect(claimedAgain.at(-1)?.()).toBe(true);
  });

  test('a task list is run again until every task is done', async () => {
    const { runs, open, calls, sessions } = fakeExecutor();
    open.ids = ['t1', 't2', 't3'];

    void sessions.start(cloud, block('list'));
    await tick();
    open.ids = ['t3'];
    runs[0].finish(true);
    await tick();

    expect(runs).toHaveLength(2);
    expect(sessions.sessions$.value).toHaveLength(1);
    expect(sessions.sessions$.value[0].running).toBe(true);
    // Not handed back between passes; claimed again for the next.
    expect(calls.map(c => c.op)).toEqual(['claim', 'claim']);

    open.ids = [];
    runs[1].finish(true);
    await tick();

    expect(runs).toHaveLength(2);
    expect(calls.at(-1)).toEqual({ op: 'release', target: block('list') });
  });

  test('a task a pass left in progress is handed back before the next pass', async () => {
    const executor = {
      harnessFor: (a: Agent) => a.harness ?? 'on-device',
      async *run(): AsyncIterable<AgentEvent> {
        yield { type: 'started', runId: 'run-1' };
        yield { type: 'step', index: 0 };
        yield { type: 'done', output: 'ok' };
      },
    };
    const { calls, handedBack, claim, open } = fakeClaim();
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);
    open.ids = ['t1', 't2'];
    const unfinished = claim.unfinished;
    let reads = 0;
    // Before the first pass, then after it: one task done, one left.
    claim.unfinished = async () =>
      ++reads === 2 ? ['t2'] : reads > 2 ? [] : unfinished();

    await sessions.start(cloud, block('list'));
    for (let i = 0; i < 10; i++) await tick();

    expect(handedBack[0]).toEqual(['list']);
    expect(calls.filter(c => c.op === 'claim')).toHaveLength(2);
  });

  test('a pass that finishes no task ends the loop', async () => {
    const { runs, open, sessions } = fakeExecutor();
    open.ids = ['t1', 't2'];

    void sessions.start(cloud, block('list'));
    await tick();
    runs[0].finish(true);
    await tick();

    expect(runs).toHaveLength(1);
    expect(sessions.sessions$.value[0].running).toBe(false);
  });

  test('a run that fails or is stopped is not run again', async () => {
    const { runs, open, sessions } = fakeExecutor();
    open.ids = ['t1', 't2'];

    void sessions.start(cloud, block('a'));
    void sessions.start(cloud, block('b'));
    await tick();
    open.ids = ['t2'];
    // Ended with no answer, as an error or cancel does.
    runs[0].finish();
    sessions.cancel(sessions.sessions$.value[1].id);
    await tick();

    expect(runs).toHaveLength(2);
  });

  test('a run refused because another run holds its task can be started anyway', async () => {
    const forced: (boolean | undefined)[] = [];
    const executor = {
      harnessFor: () => 'cloud',
      runsOnServerRunner: async () => false,
      async *run(
        _a: Agent,
        _target: AgentTarget,
        _signal: AbortSignal,
        _brief?: unknown,
        options?: { force?: boolean }
      ): AsyncIterable<AgentEvent> {
        forced.push(options?.force);
        yield { type: 'started', runId: `run-${forced.length}` };
        if (!options?.force) {
          yield {
            type: 'error',
            message: 'Another run is already on this task: job-1, running.',
            heldBy: 'job-1',
          };
          return;
        }
        yield { type: 'done', output: 'ok' };
      },
    };
    const framework = new Framework();
    framework.service(AgentExecutorService, executor as any);
    framework.service(AgentTaskClaimService, fakeClaim().claim as any);
    framework.service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ]);
    const sessions = framework.provider().get(AgentRunSessionService);

    await sessions.start(cloud, block('t1'));
    const [refused] = sessions.sessions$.value;
    expect(refused).toMatchObject({ heldBy: 'job-1', running: false });
    expect(refused.error).toMatch(/job-1/);

    await sessions.startAnyway(refused.id, cloud);
    expect(forced).toEqual([undefined, true]);
    const [started] = sessions.sessions$.value;
    expect(sessions.sessions$.value).toHaveLength(1);
    expect(started).toMatchObject({ error: null, heldBy: null, output: 'ok' });
  });

  test('dismissing a run before its next pass stops the loop', async () => {
    const { runs, open, sessions } = fakeExecutor();
    open.ids = ['t1', 't2'];
    let settle!: () => void;
    const settled = new Promise<void>(resolve => (settle = resolve));
    // Hold the post-run read, as the real one waits for edits to sync.
    const claim = (sessions as any).taskClaim;
    const read = claim.unfinished;
    claim.unfinished = async (target: AgentTarget, wait?: boolean) => {
      if (wait) await settled;
      return read(target);
    };

    void sessions.start(cloud, block('list'));
    await tick();
    open.ids = ['t2'];
    runs[0].finish(true);
    await tick();
    sessions.dismiss(sessions.sessions$.value[0].id);
    settle();
    await tick();

    expect(runs).toHaveLength(1);
  });
});
