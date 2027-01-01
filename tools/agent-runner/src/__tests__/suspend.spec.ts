/**
 * Suspending a run on its open question and going on with it. The model is a
 * stand-in, but its process is a real one, started through the runner's own
 * spawner, so that closing a run is seen to end it.
 */
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type Job, NotesGraphApi, type Question } from '../api';
import { ApprovalGate } from '../approval-gate';
import { runClaimed, type ServeOptions } from '../serve';
import {
  answerNote,
  jobPath,
  readSuspended,
  sameCall,
  type SuspendedRun,
  Suspender,
  sweepSuspended,
} from '../suspend';
import { MAX_ROUNDS } from '../verify-gate';
import { FakeNotesGraph, until } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'agent-runner-suspend-'));
});

afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const ID = 'job-1234abcd-ffff';
const LIMIT_MS = 60;

const job = (over: Partial<Job> = {}): Job => ({
  id: ID,
  agentName: 'tidy',
  instructions: 'Tidy the notes',
  context: '',
  model: 'claude-code',
  status: 'running',
  title: null,
  suspendAfterMs: LIMIT_MS,
  profile: {
    systemPrompt: 'Be the agent.',
    allowedTools: [],
    mcpServers: [],
    workdir: 'job',
    toolTimeoutMs: 60_000,
    automation: {
      setup: [{ name: 'make', run: 'echo x >> {job_dir}/setups' }],
      tools: [],
      teardown: [{ name: 'clean', run: `echo x >> ${root}/teardowns` }],
    },
  },
  ...over,
});

const message = (value: unknown) => value as SDKMessage;
const toolUse = (id: string, name = 'Bash') =>
  message({
    type: 'assistant',
    session_id: 's1',
    message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name }] },
  });
const PUSH = { command: 'git push', description: 'Push' };

interface Conversation {
  options: Options;
  prompt: string;
  child?: ChildProcess;
  /** What the permission calls came back with. */
  verdicts: unknown[];
}

interface Script {
  /** Messages sent before it asks. */
  before?: SDKMessage[];
  /** Asks in every conversation, not in the first alone. */
  asksAgain?: boolean;
  /** Messages sent after the run was told to close. */
  dying?: SDKMessage[];
  /** What the CLI has spent, by conversation, as its usage reply says. */
  spent?: { atStart: number; atClose: number }[];
}

/**
 * Claude Code: it starts, calls Bash, asks for permission, and finishes once
 * it has it. A killed process ends the conversation as the SDK does.
 */
function claude(seen: Conversation[], script: Script = {}) {
  return ((params: { prompt: AsyncIterable<any>; options: Options }) => {
    const { options } = params;
    const n = seen.length;
    const talk: Conversation = { options, prompt: '', verdicts: [] };
    seen.push(talk);
    let usageCalls = 0;
    const run = (async function* () {
      const first = await params.prompt[Symbol.asyncIterator]().next();
      talk.prompt = first.value.message.content;
      let died: Promise<never> = new Promise(() => {});
      if (options.spawnClaudeCodeProcess) {
        const child = options.spawnClaudeCodeProcess({
          command: 'sleep',
          args: ['60'],
          env: process.env,
          signal: options.abortController!.signal,
        }) as ChildProcess;
        talk.child = child;
        died = new Promise((_, fail) =>
          child.on('exit', (code, signal) =>
            fail(
              new Error(
                `Claude Code process ${signal ? `terminated by signal ${signal}` : `exited with code ${code}`}`
              )
            )
          )
        );
        died.catch(() => {});
      }
      yield message({
        type: 'system',
        subtype: 'init',
        model: 'claude-x',
        session_id: 's1',
      });
      if (n === 0 || script.asksAgain) {
        for (const m of script.before ?? []) yield m;
        yield toolUse(`t${n}`);
        const asked = options.canUseTool!('Bash', PUSH, {} as any);
        const ended = await Promise.race([
          asked.then(verdict => ({ verdict })),
          died.catch((err: Error) => ({ err })),
        ]);
        if ('err' in ended) {
          for (const m of script.dying ?? []) yield m;
          throw ended.err;
        }
        talk.verdicts.push(ended.verdict);
      }
      const spent = script.spent?.[n];
      yield message({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'pushed',
        num_turns: 2,
        total_cost_usd: spent?.atClose ?? 0.01,
        modelUsage: { m: { outputTokens: (spent?.atClose ?? 0) * 100 } },
        session_id: 's1',
      });
      talk.child?.kill();
    })();
    return Object.assign(run, {
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => {
        const spent = script.spent?.[n];
        if (!spent) throw new Error('no usage here');
        // A resumed conversation is asked as it starts, then as it closes.
        const cost =
          n > 0 && usageCalls++ === 0 ? spent.atStart : spent.atClose;
        return {
          session: {
            total_cost_usd: cost,
            model_usage: { m: { outputTokens: cost * 100 } },
          },
        };
      },
    });
  }) as any;
}

const serving = (
  query: ServeOptions['query'],
  over: Partial<ServeOptions> = {}
): ServeOptions => ({
  api: new NotesGraphApi(ng.url, 'pat'),
  workspaces: ['ws'],
  deviceKey: 'cloud',
  runnerId: 'r',
  query,
  settings: { workRoot: root, anthropicApiKey: 'sk-test' },
  pollMs: 5,
  tickMs: 10_000,
  findSession: async () => true,
  ...over,
});

const lines = async (file: string) =>
  (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean)
    .length;
/** How the job was reported to end; a heartbeat says 'running'. */
const ends = () =>
  ng.reports.map(r => r.fields.status).filter(s => s && s !== 'running');
const last = () => ng.reports.findLast(r => r.fields.status)!.fields;

describe('suspending a run that waits', () => {
  test('past the limit its process is killed, its files kept, and its slot given back', async () => {
    const seen: Conversation[] = [];
    const opts = serving(claude(seen));
    expect(await runClaimed(opts, 'ws', job())).toBe('suspended');

    expect(seen[0].child!.signalCode).toBe('SIGKILL');
    expect(ng.suspends).toEqual(['q1']);
    // Nothing is reported as an end, and nothing answers the open call.
    expect(ends()).toEqual([]);
    expect(seen[0].verdicts).toEqual([]);
    expect(await lines(join(root, 'teardowns'))).toBe(0);
    expect(await readSuspended(root, ID)).toMatchObject({
      sessionId: 's1',
      turns: 1,
      question: { id: 'q1', kind: 'permission', tool: { name: 'Bash' } },
    });
  });

  test('the answer resumes the session, without setup again, and the allowed call runs unasked once', async () => {
    const seen: Conversation[] = [];
    const opts = serving(claude(seen, { asksAgain: true }));
    await runClaimed(opts, 'ws', job());
    ng.answer(0, { allowed: true });
    expect(await runClaimed(opts, 'ws', job())).toBe('done');

    expect(seen).toHaveLength(2);
    expect(seen[1].options.resume).toBe('s1');
    expect(seen[1].prompt).toContain('The user allowed it');
    expect(seen[1].verdicts).toEqual([
      { behavior: 'allow', updatedInput: PUSH },
    ]);
    expect(ng.questions).toHaveLength(1);
    // One turn before the suspension, two after.
    expect(last()).toMatchObject({ status: 'done', steps: 3 });
    expect(ng.log).toContain('▶ resumed · model claude-x');
    expect(await lines(join(root, 'teardowns'))).toBe(1);
    expect(await readdir(join(root, 'jobs'))).toEqual([]);
  });

  describe('what a run was told lasts through it', () => {
    const GATED = 'mcp__automation__render';
    const gated = () => {
      const base = job();
      return {
        ...base,
        profile: {
          ...base.profile!,
          mcpServers: ['run', 'omniseek'],
          gates: [{ tool: GATED, answer: 'Approve' }],
        },
      } as Job;
    };
    /** What a question about the call `refused` makes would approve. */
    const heldCall = async () => {
      const gate = new ApprovalGate([{ tool: GATED, answer: 'Approve' }]);
      await refused({ hooks: gate.hooks() });
      return gate.asking(['Approve'])!.approves;
    };
    const approvedFor = async (ms: number) => ({
      approvals: [{ call: (await heldCall()).call, until: Date.now() + ms }],
    });
    const saveWith = async (change: (run: SuspendedRun) => SuspendedRun) => {
      const file = join(jobPath(root, ID), 'suspended.json');
      const run = JSON.parse(await readFile(file, 'utf8')) as SuspendedRun;
      await writeFile(file, JSON.stringify(change(run)));
    };
    /** Whether the resumed run's hooks refuse the gated tool. */
    const refused = async (options: Options) => {
      for (const { hooks } of options.hooks!.PreToolUse!) {
        for (const hook of hooks) {
          const out = (await hook(
            {
              hook_event_name: 'PreToolUse',
              tool_name: GATED,
              tool_input: {},
            } as any,
            't',
            { signal: new AbortController().signal }
          )) as { hookSpecificOutput?: { permissionDecision?: string } };
          if (out.hookSpecificOutput?.permissionDecision === 'deny')
            return true;
        }
      }
      return false;
    };
    const resumeWith = async (
      question: Partial<SuspendedRun['question']>,
      answer: string,
      more: Partial<SuspendedRun> = {}
    ) => {
      const seen: Conversation[] = [];
      const opts = serving(claude(seen));
      await runClaimed(opts, 'ws', gated());
      await saveWith(run => ({
        ...run,
        ...more,
        question: {
          id: 'q1',
          text: 'Render it?',
          kind: 'question',
          ...question,
        },
      }));
      ng.answer(0, { answer });
      await runClaimed(opts, 'ws', gated());
      return seen[1].options;
    };

    test('an approval that answers the open question opens its call once', async () => {
      const options = await resumeWith(
        { approves: await heldCall() },
        'Approve'
      );
      expect(await refused(options)).toBe(false);
      expect(await refused(options)).toBe(true);
    });

    test('an Approve to a question about no call opens nothing', async () => {
      expect(await refused(await resumeWith({}, 'Approve'))).toBe(true);
    });

    test('ask_user keeps the call it is about when the run is suspended on it', async () => {
      const query = ((params: { options: Options }) => {
        const { options } = params;
        const run = (async function* () {
          const child = options.spawnClaudeCodeProcess!({
            command: 'sleep',
            args: ['60'],
            env: process.env,
            signal: options.abortController!.signal,
          }) as ChildProcess;
          const died = new Promise<void>(end => child.on('exit', () => end()));
          yield message({
            type: 'system',
            subtype: 'init',
            model: 'claude-x',
            session_id: 's1',
          });
          await refused(options);
          yield toolUse('t0');
          const [here, there] = InMemoryTransport.createLinkedPair();
          await (options.mcpServers!.run as any).instance.connect(there);
          const client = new Client({ name: 'test', version: '1' });
          await client.connect(here);
          client
            .callTool({
              name: 'ask_user',
              arguments: { question: 'Render it?', options: ['Approve'] },
            })
            .catch(() => {});
          await died;
          throw new Error('Claude Code process terminated by signal SIGKILL');
        })();
        return Object.assign(run, {
          usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET:
            async () => {
              throw new Error('no usage here');
            },
        });
      }) as any;
      expect(await runClaimed(serving(query), 'ws', gated())).toBe('suspended');
      expect((await readSuspended(root, ID))!.question.approves).toEqual(
        await heldCall()
      );
    });

    test('another answer does not', async () => {
      expect(
        await refused(
          await resumeWith({ approves: await heldCall() }, 'Change it')
        )
      ).toBe(true);
    });

    test("a role's Approve is not the person's", async () => {
      expect(
        await refused(
          await resumeWith(
            { to: 'editor', approves: await heldCall() },
            'Approve'
          )
        )
      ).toBe(true);
    });

    test('an approval from before still counts', async () => {
      expect(
        await refused(await resumeWith({}, 'Blue', await approvedFor(60_000)))
      ).toBe(false);
    });

    test('one that lapsed meanwhile does not', async () => {
      expect(
        await refused(await resumeWith({}, 'Blue', await approvedFor(-1)))
      ).toBe(true);
    });

    test('the query log has the lookups from both halves', async () => {
      await resumeWith({}, 'Go on', {
        lookups: [
          { kind: 'search', source: 'web', query: 'early one', hits: 0 },
        ],
      });
      const log = ng.artifacts.find(a => a.name === 'query-log.md');
      expect(log?.body).toContain('early one');
    });

    /** Whether the resumed run's hooks send it back when it stops. */
    const sentBack = async (options: Options) => {
      for (const { hooks } of options.hooks!.Stop!) {
        for (const hook of hooks) {
          const out = (await hook(
            {
              hook_event_name: 'Stop',
              last_assistant_message: 'Done.',
            } as any,
            undefined,
            { signal: new AbortController().signal }
          )) as { decision?: string };
          if (out.decision === 'block') return true;
        }
      }
      return false;
    };
    const missed = {
      lookups: [
        { kind: 'search', source: 'web', query: 'early one', hits: 0 },
      ] as SuspendedRun['lookups'],
    };

    test('the research loop goes on where it was', async () => {
      expect(await sentBack(await resumeWith({}, 'Go on', missed))).toBe(true);
    });

    test('rounds used before the question are not given again', async () => {
      const spent = { ...missed, research: { rounds: MAX_ROUNDS, closed: [] } };
      expect(await sentBack(await resumeWith({}, 'Go on', spent))).toBe(false);
    });

    test('a run resumed in its last turns is not sent back', async () => {
      const last = { ...missed, wrappingUp: true };
      expect(await sentBack(await resumeWith({}, 'Go on', last))).toBe(false);
    });
  });

  test('setup ran once over both halves', async () => {
    const opts = serving(claude([], { asksAgain: true }));
    await runClaimed(opts, 'ws', job());
    ng.answer(0, { allowed: true });
    const kept = await lines(join(jobPath(root, ID), 'setups'));
    let setups = 0;
    await runClaimed(
      {
        ...opts,
        findSession: async () => {
          setups = await lines(join(jobPath(root, ID), 'setups'));
          return true;
        },
      },
      'ws',
      job()
    );
    expect([kept, setups]).toEqual([1, 1]);
  });

  test('a run can be suspended again on its next question', async () => {
    const seen: Conversation[] = [];
    const opts = serving(claude(seen, { asksAgain: true }));
    await runClaimed(opts, 'ws', job());
    ng.answer(0, { allowed: false, answer: 'not today' });
    expect(await runClaimed(opts, 'ws', job())).toBe('suspended');
    expect(seen[1].prompt).toContain('The user denied this');
    expect(seen[1].prompt).toContain('not today');
    expect(ng.suspends).toEqual(['q1', 'q2']);
    expect((await readSuspended(root, ID))!.turns).toBe(2);
    ng.answer(1, { allowed: true });
    expect(await runClaimed(opts, 'ws', job())).toBe('done');
  });

  test('what the first half spent is in the total, once, and off the cap', async () => {
    const seen: Conversation[] = [];
    // Killed at $3 with $1 of it saved: the session counts on from that $1.
    const opts = serving(
      claude(seen, {
        spent: [
          { atStart: 0, atClose: 3 },
          { atStart: 1, atClose: 2 },
        ],
      })
    );
    await runClaimed(opts, 'ws', job({ maxCostUsd: 10 }));
    ng.answer(0, { allowed: true });
    await runClaimed(opts, 'ws', job({ maxCostUsd: 10 }));
    expect(seen.map(c => c.options.maxBudgetUsd)).toEqual([10, 7]);
    expect(last()).toMatchObject({ costUsd: 4, tokens: 400 });
  });

  test('what Claude says while it is closed is left out', async () => {
    const opts = serving(
      claude([], {
        dying: [
          message({
            type: 'assistant',
            message: { content: [{ type: 'text', text: 'on my own now' }] },
          }),
        ],
      })
    );
    await runClaimed(opts, 'ws', job());
    ng.answer(0, { allowed: true });
    await runClaimed(opts, 'ws', job());
    expect(ng.log).not.toContain('on my own now');
    expect(last().steps).toBe(3);
  });

  test('a claim before the answer goes back to waiting and starts no model', async () => {
    const seen: Conversation[] = [];
    const opts = serving(claude(seen));
    await runClaimed(opts, 'ws', job());
    expect(await runClaimed(opts, 'ws', job())).toBe('suspended');
    expect(seen).toHaveLength(1);
    expect(ng.suspends).toEqual(['q1', 'q1']);
  });

  test('with the session gone it starts over in the files it left', async () => {
    const seen: Conversation[] = [];
    const opts = serving(claude(seen));
    await runClaimed(opts, 'ws', job());
    await writeFile(join(jobPath(root, ID), 'draft.md'), 'half done');
    ng.answer(0, { allowed: true });
    let kept = '';
    opts.findSession = async () => {
      kept = await readFile(join(jobPath(root, ID), 'draft.md'), 'utf8');
      return false;
    };
    expect(await runClaimed(opts, 'ws', job())).toBe('done');
    expect(kept).toBe('half done');
    expect(seen[1].options.resume).toBeUndefined();
    expect(seen[1].prompt).toMatch(/^Tidy the notes/);
    expect(seen[1].prompt).toContain('its conversation is lost');
    expect(ng.log).toContain("The run's conversation is gone");
  });

  test('answered while it was being closed, it goes on in the same claim', async () => {
    const seen: Conversation[] = [];
    ng.onSuspend = () => ng.answer(0, { allowed: true });
    expect(await runClaimed(serving(claude(seen)), 'ws', job())).toBe('done');
    expect(seen).toHaveLength(2);
    expect(seen[1].options.resume).toBe('s1');
  });

  test('stopped while it was being closed, it is cleaned up', async () => {
    ng.onSuspend = () => (ng.status = 'cancelled');
    expect(await runClaimed(serving(claude([])), 'ws', job())).toBe(
      'cancelled'
    );
    expect(await lines(join(root, 'teardowns'))).toBe(1);
    expect(await readdir(join(root, 'jobs'))).toEqual([]);
  });

  test('claimed again while it was being closed, it leaves the job and its files to the new claim', async () => {
    ng.onSuspend = () => (ng.claimLost = true);
    expect(
      await runClaimed(serving(claude([])), 'ws', job({ claimSeq: 7 }))
    ).toBe('cancelled');
    // Asked once: a claim that is gone does not come back.
    expect(ng.suspends).toEqual(['q1']);
    expect(await lines(join(root, 'teardowns'))).toBe(0);
    expect(await readSuspended(root, ID)).toMatchObject({ sessionId: 's1' });
  });

  test('a server that is restarting is asked again', async () => {
    ng.failSuspends = 2;
    expect(await runClaimed(serving(claude([])), 'ws', job())).toBe(
      'suspended'
    );
    expect(ng.suspends).toHaveLength(3);
  });

  test.each([
    ['another tool call is open', { before: [toolUse('other', 'Read')] }, {}],
    [
      'a background task is running',
      {
        before: [
          message({
            type: 'system',
            subtype: 'background_tasks_changed',
            tasks: [{}],
          }),
        ],
      },
      {},
    ],
    ['the server never suspends', {}, { suspendAfterMs: null }],
    ['the server is older', {}, { suspendAfterMs: undefined }],
  ])('it keeps waiting when %s', async (_why, script, over) => {
    const seen: Conversation[] = [];
    const running = runClaimed(
      serving(claude(seen, script)),
      'ws',
      job(over as Partial<Job>)
    );
    await until(() => ng.questions.length === 1);
    await new Promise(r => setTimeout(r, LIMIT_MS * 4));
    expect(ng.suspends).toEqual([]);
    ng.answer(0, { allowed: true });
    expect(await running).toBe('done');
    expect(seen).toHaveLength(1);
  });
});

describe('cleaning up', () => {
  test('a job that ended while suspended loses its files; one still waiting keeps them', async () => {
    const other = 'job-5678';
    const opts = serving(claude([]));
    await runClaimed(opts, 'ws', job());
    await runClaimed(serving(claude([])), 'ws', job({ id: other }));
    ng.jobStatuses = { [ID]: 'cancelled', [other]: 'running' };
    const log: string[] = [];
    await sweepSuspended(
      root,
      opts.api,
      (_id, dir) => ({ cwd: dir, env: { PATH: process.env.PATH } }),
      line => log.push(line),
      async run => run.teardown.steps
    );
    expect(await readdir(join(root, 'jobs'))).toEqual([other]);
    expect(await lines(join(root, 'teardowns'))).toBe(1);
    expect(log.at(-1)).toBe(`removed ${ID}: it ended while suspended`);
  });
});

describe('what the run is told and allowed', () => {
  const answered = (over: Partial<Question>) =>
    ({
      id: 'q',
      answer: null,
      allowed: null,
      answeredAt: 1,
      ...over,
    }) as Question;

  test('an answer comes with its question', () => {
    const note = answerNote(
      { id: 'q', kind: 'question', text: 'Who is Cosmo?' },
      answered({ answer: 'My son' })
    );
    expect(note).toContain('You asked: Who is Cosmo?\nThe answer: My son');
  });

  test('only the call that was allowed goes through', () => {
    const allowed = { name: 'Bash', input: PUSH };
    const bash = (command: string, description?: string) => ({
      name: 'Bash',
      input: { command, description },
    });
    expect(sameCall(allowed, bash('git push', 'Push it now'))).toBe(true);
    expect(sameCall(allowed, bash('git push --force', 'Push'))).toBe(false);
    const edit = { name: 'Edit', input: { file_path: 'a', description: 'x' } };
    expect(
      sameCall(edit, { ...edit, input: { ...edit.input, description: 'y' } })
    ).toBe(false);
  });

  test('a turn sent in several messages counts once', () => {
    const suspender = new Suspender(null, async () => {});
    suspender.feed(toolUse('a'));
    suspender.feed(toolUse('a'));
    suspender.feed(toolUse('b'));
    expect(suspender.turns).toBe(2);
  });
});
