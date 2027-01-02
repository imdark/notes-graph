import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type AgentProfile, type Job, NotesGraphApi } from '../api';
import {
  argVar,
  jobPlaceholders,
  render,
  runSteps,
  runTool,
} from '../automation';
import type { CredentialProxy } from '../credential-proxy';
import { CREDIT_RETRY_MS, LoginRouter } from '../login-router';
import { Narrator } from '../narrate';
import {
  RunFailed,
  runJob,
  turnLimit,
  WITHOUT_OMNISEEK,
  WRAP_UP_TURNS,
} from '../run-job';
import {
  ask,
  JobCancelled,
  logDecision,
  permissionPrompt,
  steerHooks,
  steerNote,
} from '../run-tools';
import { runClaimed, serve } from '../serve';
import type { WfRules } from '../wf-rules';
import { FakeNotesGraph, until } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'agent-runner-'));
});

afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const api = () => new NotesGraphApi(ng.url, 'pat');

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  systemPrompt: 'Be the agent.',
  allowedTools: ['mcp__notesgraph', 'mcp__run__ask_user'],
  mcpServers: ['notesgraph', 'run'],
  workdir: 'job',
  toolTimeoutMs: 60_000,
  automation: { setup: [], tools: [], teardown: [] },
  ...over,
});

const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-1234abcd-ffff',
  agentName: 'shows',
  instructions: 'Find a show to watch with Cosmo',
  context: 'note text',
  model: 'claude-code',
  status: 'running',
  title: null,
  profile: profile(),
  ...over,
});

/** The text of a prompt given as a string or as a stream of user messages. */
async function promptText(
  prompt: string | AsyncIterable<{ message: { content: unknown } }>
): Promise<string> {
  if (typeof prompt === 'string') return prompt;
  // Only the first turn is the prompt.
  const first = await prompt[Symbol.asyncIterator]().next();
  if (first.done) return '';
  const { content } = first.value.message;
  return typeof content === 'string' ? content : '';
}

/** A stand-in for the SDK's query: says what it was given, then these messages. */
function fakeQuery(
  messages: SDKMessage[],
  seen: { options?: Options; prompt?: string; streamed?: boolean } = {}
) {
  return ((params: { prompt: any; options?: Options }) => {
    seen.options = params.options;
    seen.streamed = typeof params.prompt !== 'string';
    return (async function* () {
      seen.prompt = await promptText(params.prompt);
      for (const message of messages) yield message;
    })();
  }) as any;
}

/** wf's rules where there is no wf: nothing to ask about. */
const noPushes: WfRules = {
  pushed: async () => ({ files: {}, diff: '' }),
  withoutGrants: async text => text,
};

const init = {
  type: 'system',
  subtype: 'init',
  model: 'claude-x',
  cwd: '/w',
} as unknown as SDKMessage;
const said = (text: string) =>
  ({
    type: 'assistant',
    message: { content: [{ type: 'text', text }] },
  }) as unknown as SDKMessage;
const success = (result: string) =>
  ({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result,
    num_turns: 3,
    total_cost_usd: 0.01,
  }) as unknown as SDKMessage;

const settings = () => ({
  workRoot: root,
  anthropicApiKey: 'sk-test',
  repo: undefined,
});

describe('automation', () => {
  test('fills in known placeholders and leaves the shell its own braces', () => {
    expect(
      render('cd {job_dir} && echo ${HOME} {other}', { job_dir: '/w/j' })
    ).toBe('cd /w/j && echo ${HOME} {other}');
    expect(
      jobPlaceholders('abcdef123456', '/w/j', '/c', 'r', 'main')
    ).toMatchObject({
      job_short: 'abcdef12',
      branch: 'cloud/abcdef12',
      cache: '/c',
    });
    expect(argVar('max-results')).toBe('ARG_MAX_RESULTS');
  });

  test('runs setup steps in order and stops at one that fails', async () => {
    const lines: string[] = [];
    const shell = { cwd: root, env: { PATH: process.env.PATH } };
    await expect(
      runSteps(
        'setup',
        [
          { name: 'make', run: 'echo one > {job_dir}/a.txt' },
          { name: 'probe', run: 'exit 3', optional: true },
          { name: 'broken', run: 'echo boom >&2; exit 2' },
          { name: 'never', run: 'touch {job_dir}/never' },
        ],
        { job_dir: root },
        shell,
        line => lines.push(line)
      )
    ).rejects.toThrow(/setup step 'broken' failed \(exit 2\): boom/);
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('one\n');
    await expect(stat(join(root, 'never'))).rejects.toThrow();
    expect(lines[0]).toMatch(/^⚙ setup · make ✓/);
    expect(lines.some(l => /probe ✗ exit 3/.test(l))).toBe(true);
  });

  test('a step that runs too long is stopped', async () => {
    const shell = { cwd: root, env: { PATH: process.env.PATH } };
    await expect(
      runSteps(
        'setup',
        [{ name: 'slow', run: 'sleep 5', timeout: 0.2 }],
        {},
        shell,
        () => {}
      )
    ).rejects.toThrow(/timed out after 0.2s/);
  });

  test("a tool's params reach the command as environment, never as code", async () => {
    const shell = { cwd: root, env: { PATH: process.env.PATH } };
    const spec = {
      name: 'echo_path',
      description: 'echo',
      run: 'printf "%s" "$ARG_PATH" > {job_dir}/out.txt && echo done',
      params: { path: { description: 'p', required: true } },
    };
    const sneaky = 'x"; touch hacked; echo "';
    const { text, ok } = await runTool(
      spec,
      { path: sneaky },
      { job_dir: root },
      shell,
      () => {}
    );
    expect(ok).toBe(true);
    expect(text).toBe('exit code 0\ndone');
    expect(await readFile(join(root, 'out.txt'), 'utf8')).toBe(sneaky);
    await expect(stat(join(root, 'hacked'))).rejects.toThrow();
  });
});

describe('narrating', () => {
  test("reads like a Mac runner's transcript", () => {
    const lines: string[] = [];
    const narrator = new Narrator(line => lines.push(line));
    narrator.feed(init);
    narrator.feed({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'Looking for Cosmo' },
          {
            type: 'tool_use',
            name: 'mcp__run__ask_user',
            input: { question: 'Who is Cosmo?' },
          },
          {
            type: 'tool_use',
            name: 'mcp__notesgraph__keyword_search',
            input: { query: 'Cosmo' },
          },
        ],
      },
    } as unknown as SDKMessage);
    narrator.feed({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', content: [{ type: 'text', text: 'none' }] },
        ],
      },
    } as unknown as SDKMessage);
    narrator.feed(success('Bluey'));
    narrator.finish();
    expect(lines).toEqual([
      '▶ started · model claude-x · /w',
      'Looking for Cosmo',
      '? asking you: Who is Cosmo?  (answer in NotesGraph)',
      '→ mcp__notesgraph__keyword_search  {"query":"Cosmo"}',
      '  ← none',
      '✓ finished in 3 turns · $0.0100',
    ]);
    expect(narrator.result).toBe('Bluey');
  });

  test('says how many notes a NotesGraph search found, across how many docs', () => {
    const lines: string[] = [];
    const narrator = new Narrator(line => lines.push(line));
    const search = (id: string, name: string) => ({
      type: 'tool_use',
      id,
      name,
      input: { query: 'Cosmo' },
    });
    const result = (id: string, texts: string[]) => ({
      type: 'tool_result',
      tool_use_id: id,
      content: texts.map(text => ({ type: 'text', text })),
    });
    narrator.feed({
      type: 'assistant',
      message: {
        content: [
          search('k', 'mcp__notesgraph__keyword_search'),
          search('b', 'mcp__notesgraph__search_blocks'),
          search('s', 'mcp__notesgraph__semantic_search'),
          search('r', 'mcp__notesgraph__read_document'),
        ],
      },
    } as unknown as SDKMessage);
    narrator.feed({
      type: 'user',
      message: {
        content: [
          result('k', [
            '{"docId":"d1","title":"Cosmo"}',
            '{"docId":"d2","title":"Family"}',
          ]),
          result('b', [
            JSON.stringify({
              blocks: [
                { docId: 'd1', blockId: 'a', text: 'Cosmo is 7' },
                { docId: 'd1', blockId: 'b', text: 'Cosmo likes Bluey' },
                { docId: 'd3', blockId: 'c', text: 'Cosmo at school' },
              ],
            }),
          ]),
          result('s', ['a passage\nover two lines', 'another passage']),
          result('r', ['# Cosmo']),
        ],
      },
    } as unknown as SDKMessage);
    expect(lines.filter(l => l.includes('Found'))).toEqual([
      '  Found 2 notes across 2 docs',
      '  Found 3 notes across 2 docs',
      '  Found 2 notes',
    ]);
  });

  test('a run stopped at its turn limit says so', () => {
    const lines: string[] = [];
    const narrator = new Narrator(line => lines.push(line), 40);
    narrator.feed({
      type: 'result',
      subtype: 'error_max_turns',
      is_error: true,
      num_turns: 41,
      errors: [],
    } as unknown as SDKMessage);
    narrator.finish();
    expect(narrator.result).toBeNull();
    expect(narrator.error).toMatch(
      /^stopped at the 40-turn limit without a final answer/
    );
    expect(lines.at(-1)).toMatch(
      /^✗ failed after 41 turns: stopped at the 40-turn limit/
    );
  });
});

describe('turn limit', () => {
  test("raises the agent's step limit to a floor, and caps nothing without one", () => {
    expect(turnLimit(job({ maxSteps: 8 }))).toBe(150);
    expect(turnLimit(job({ maxSteps: 300 }))).toBe(300);
    expect(
      turnLimit(job({ maxSteps: 8, profile: profile({ workdir: 'repo' }) }))
    ).toBe(200);
    expect(turnLimit(job({ maxSteps: undefined }))).toBeUndefined();
  });

  /** A stand-in for query that plays one script per call, ending as the SDK does after an error result when told to. */
  function scriptedQuery(
    calls: { messages: SDKMessage[]; throws?: string }[],
    seen: { options: Options[]; prompts: string[] }
  ) {
    let n = 0;
    return ((params: { prompt: any; options?: Options }) => {
      const call = calls[n++];
      seen.options.push(params.options!);
      return (async function* () {
        seen.prompts.push(await promptText(params.prompt));
        for (const message of call.messages) yield message;
        if (call.throws) throw new Error(call.throws);
      })();
    }) as any;
  }

  const started = { ...init, session_id: 'sess-1' } as unknown as SDKMessage;
  const atLimit = (turns: number, cost: number) =>
    ({
      type: 'result',
      subtype: 'error_max_turns',
      is_error: true,
      num_turns: turns,
      total_cost_usd: cost,
      errors: [],
      session_id: 'sess-1',
    }) as unknown as SDKMessage;
  // What the SDK throws once the CLI exits after an error result.
  const sdkThrows = (limit: number) =>
    `Claude Code returned an error result: Reached maximum number of turns (${limit})`;

  test('a run that reaches its turn limit is asked for an answer from what it found', async () => {
    const seen = { options: [] as Options[], prompts: [] as string[] };
    const lines: string[] = [];
    const outcome = await runJob(job({ maxSteps: 8 }), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: scriptedQuery(
        [
          {
            messages: [started, said('Comparing shops'), atLimit(151, 2.5)],
            throws: sdkThrows(150),
          },
          {
            messages: [
              said('Writing it up'),
              {
                ...success('Three listings found; two shops unchecked.'),
                num_turns: 2,
                // A resumed session's cost is its running total.
                total_cost_usd: 2.7,
              } as unknown as SDKMessage,
            ],
          },
        ],
        seen
      ),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({
      result:
        'Three listings found; two shops unchecked.\n\n' +
        'Cut short: the run reached its 150-turn limit, so this answer ' +
        'covers what it found by then.',
      steps: 153,
      costUsd: 2.7,
    });
    expect(seen.options[0].maxTurns).toBe(150);
    expect(seen.options[1]).toMatchObject({
      resume: 'sess-1',
      maxTurns: WRAP_UP_TURNS,
    });
    expect(seen.prompts[1]).toMatch(/used this run's 150 turns/);
    expect(lines).toContain(
      '! Reached the 150-turn limit: asking for a final answer from what it found'
    );
    expect(lines.some(l => l.startsWith('✓ finished in 153 turns'))).toBe(true);
  });

  test('a run with no answer after its turn limit fails with what it spent', async () => {
    const lines: string[] = [];
    const err = await runJob(job({ maxSteps: 8 }), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: scriptedQuery(
        [
          { messages: [started, atLimit(151, 2.5)], throws: sdkThrows(150) },
          {
            messages: [atLimit(WRAP_UP_TURNS + 1, 2.9)],
            throws: sdkThrows(WRAP_UP_TURNS),
          },
        ],
        { options: [], prompts: [] }
      ),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    }).catch(e => e);

    // Not the SDK's bare error: the run's own words, and what it spent.
    expect(err).toBeInstanceOf(RunFailed);
    expect(err.message).toMatch(
      /^stopped at the 150-turn limit without a final answer/
    );
    expect(err.usage).toEqual({ costUsd: 2.9 });
    expect(
      lines.some(l =>
        l.startsWith(`✗ failed after ${151 + WRAP_UP_TURNS + 1} turns`)
      )
    ).toBe(true);
  });
});

describe('asking the person', () => {
  test('a question waits for its answer', async () => {
    const ctx = { api: api(), workspaceId: 'ws-1', jobId: 'j1', pollMs: 5 };
    const answer = ask(ctx, 'question', 'Who is Cosmo?', {
      options: ['My son'],
    });
    await until(() => ng.questions.length === 1);
    expect(ng.questions[0]).toMatchObject({
      kind: 'question',
      options: ['My son'],
    });
    ng.answer(0, { answer: 'My son, 7' });
    expect((await answer).answer).toBe('My son, 7');
  });

  test('in a plan, a question names the role it is for', async () => {
    const ctx = { api: api(), workspaceId: 'ws-1', jobId: 'j1', pollMs: 5 };
    const answer = ask(ctx, 'question', 'REST or GraphQL?', { to: 'planner' });
    await until(() => ng.questions.length === 1);
    expect(ng.questions[0]).toMatchObject({ to: 'planner' });
    ng.answer(0, { answer: 'REST' });
    expect((await answer).answer).toBe('REST');
  });

  test('a stopped run ends the wait', async () => {
    const ctx = { api: api(), workspaceId: 'ws-1', jobId: 'j1', pollMs: 5 };
    const answer = ask(ctx, 'question', 'Who?');
    await until(() => ng.questions.length === 1);
    ng.status = 'cancelled';
    await expect(answer).rejects.toBeInstanceOf(JobCancelled);
  });

  test('a tool not pre-approved is put to the person, with its input', async () => {
    const prompt = permissionPrompt({
      api: api(),
      workspaceId: 'ws-1',
      jobId: 'j1',
      pollMs: 5,
    });
    const denied = prompt('Bash', { command: 'rm -rf /' }, {
      signal: new AbortController().signal,
    } as any);
    await until(() => ng.questions.length === 1);
    expect(ng.questions[0]).toMatchObject({
      kind: 'permission',
      text: 'Allow Bash?',
      detail: '{"command":"rm -rf /"}',
    });
    ng.answer(0, { allowed: false, answer: 'not that' });
    expect(await denied).toEqual({
      behavior: 'deny',
      message: 'The user denied this. They said: not that',
    });

    const allowed = prompt('Bash', { command: 'ls' }, {
      signal: new AbortController().signal,
    } as any);
    await until(() => ng.questions.length === 2);
    ng.answer(1, { allowed: true });
    expect(await allowed).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
  });
});

describe('the decision log', () => {
  const ctx = () => ({ api: api(), workspaceId: 'ws-1', jobId: 'j1' });

  test('a row goes to the run, trimmed and numbered', async () => {
    const reply = await logDecision(
      ctx(),
      {
        decision: '  Use the 2024 price list ',
        why: 'The 2025 one is a draft',
        evidence: '',
      },
      2
    );
    expect(reply).toEqual({
      content: [{ type: 'text', text: 'Logged as decision 3.' }],
      isError: false,
    });
    expect(ng.decisions).toEqual([
      { decision: 'Use the 2024 price list', why: 'The 2025 one is a draft' },
    ]);
  });

  test('a row needs what and why; a refused row lets the run carry on', async () => {
    expect(
      (await logDecision(ctx(), { decision: 'x', why: ' ' }, 0)).isError
    ).toBe(true);
    ng.status = 'done';
    const refused = await logDecision(ctx(), { decision: 'x', why: 'y' }, 0);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toMatch(/carry on/);
    expect(ng.decisions).toEqual([]);
  });
});

describe('steering a run', () => {
  const ctx = () => ({
    api: api(),
    workspaceId: 'ws-1',
    jobId: 'j1',
    pollMs: 5,
  });
  const signal = { signal: new AbortController().signal };

  test('an instruction sent mid-run reaches the model after its next tool call, once', async () => {
    const hook = steerHooks(ctx())!.PostToolUse![0].hooks[0];
    expect(await hook({} as any, 't1', signal)).toEqual({});
    ng.steers.push({ id: 's1', text: 'Use the staging DB', createdAt: 1 });
    expect(await hook({} as any, 't2', signal)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: steerNote([
          { id: 's1', text: 'Use the staging DB', createdAt: 1 },
        ]),
      },
    });
    expect(await hook({} as any, 't3', signal)).toEqual({});
  });

  test('one sent as the agent finishes sends it back to work', async () => {
    const stop = steerHooks(ctx())!.Stop![0].hooks[0];
    expect(await stop({} as any, undefined, signal)).toEqual({});
    ng.steers.push({ id: 's1', text: 'Also update the README', createdAt: 1 });
    const out = (await stop({} as any, undefined, signal)) as {
      decision?: string;
      reason?: string;
    };
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('Also update the README');
  });

  test('the server being away delivers nothing and fails nothing', async () => {
    const hook = steerHooks({
      ...ctx(),
      api: new NotesGraphApi('http://127.0.0.1:1', 'pat'),
    })!.PostToolUse![0].hooks[0];
    expect(await hook({} as any, 't1', signal)).toEqual({});
  });

  test('several instructions are listed together', () => {
    const note = steerNote([
      { id: 's1', text: 'Skip tests', createdAt: 1 },
      { id: 's2', text: 'Open a draft PR', createdAt: 2 },
    ]);
    expect(note).toContain('- Skip tests\n- Open a draft PR');
  });
});

describe('running a job', () => {
  test('prepares with the automation, runs the agent the profile describes, then cleans up', async () => {
    const seen: { options?: Options; prompt?: string; streamed?: boolean } = {};
    const lines: string[] = [];
    const automation = {
      setup: [
        {
          name: 'prepare',
          run: 'mkdir -p {job_dir}/repo && echo ready > {job_dir}/repo/state',
        },
      ],
      tools: [{ name: 'run_tests', description: 'tests', run: 'echo ok' }],
      teardown: [{ name: 'note', run: 'echo bye > {cache}/teardown' }],
      cwd: '{job_dir}/repo',
    };
    const outcome = await runJob(job({ profile: profile({ automation }) }), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([init, said('Done.'), success('Bluey')], seen),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ result: 'Bluey', steps: 3, costUsd: 0.01 });
    // The note item leads as the task; the agent's instructions say how.
    expect(seen.prompt).toBe(
      'THE TASK - the note item this run was started on:\nnote text\n\n' +
        'HOW TO WORK ON IT - standing instructions from the agent "shows". ' +
        'They say how to approach the task above; they are not a separate ' +
        'feature or change to make:\nFind a show to watch with Cosmo'
    );
    // As a stream, not a string: the SDK closes the CLI's stdin at the first
    // result of a string prompt, and a run that carries on past it (a
    // background task finishing) then fails every permission request with
    // "Stream closed".
    expect(seen.streamed).toBe(true);
    const options = seen.options!;
    expect(options.cwd).toBe(join(root, 'jobs', 'job-1234abcd-ffff', 'repo'));
    expect(options.systemPrompt).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: 'Be the agent.',
    });
    expect(options.allowedTools).toEqual([
      'mcp__notesgraph',
      'mcp__run__ask_user',
      'mcp__automation',
    ]);
    expect(Object.keys(options.mcpServers!).sort()).toEqual([
      'automation',
      'notesgraph',
      'run',
    ]);
    expect(options.mcpServers!.notesgraph).toMatchObject({
      type: 'http',
      url: `${ng.url}/api/workspaces/ws-1/mcp`,
      // The run names itself, so its edits' stamps link back to it.
      headers: {
        Authorization: 'Bearer pat',
        'X-NotesGraph-Run': 'job-1234abcd-ffff',
      },
    });
    expect(options.env!.ANTHROPIC_API_KEY).toBe('sk-test');
    expect(options.env!.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(options.settingSources).toEqual([]);
    expect(Object.keys(options.hooks!).sort()).toEqual([
      'PostToolUse',
      'PostToolUseFailure',
      'PreToolUse',
      'Stop',
    ]);
    expect(lines.some(l => l.startsWith('⚙ setup · prepare ✓'))).toBe(true);
    expect(lines.at(-2)).toMatch(/^✓ finished in 3 turns/);
    expect(lines.at(-1)).toMatch(/^⚙ teardown · note ✓/);
    expect(await readFile(join(root, 'cache', 'teardown'), 'utf8')).toBe(
      'bye\n'
    );
    await expect(
      stat(join(root, 'jobs', 'job-1234abcd-ffff'))
    ).rejects.toThrow();
  });

  test('an approval opens the call it was asked about, once', async () => {
    const decisions: Array<string | undefined> = [];
    const query = ((params: { options: Options }) =>
      (async function* () {
        const { hooks, mcpServers } = params.options;
        const tryRender = async (input = {}) => {
          for (const { hooks: callbacks } of hooks!.PreToolUse!) {
            for (const callback of callbacks) {
              const out: any = await callback(
                {
                  hook_event_name: 'PreToolUse',
                  tool_name: 'mcp__automation__render',
                  tool_input: input,
                } as any,
                'x',
                { signal: new AbortController().signal }
              );
              const decision = out.hookSpecificOutput?.permissionDecision;
              if (decision) return decision;
            }
          }
          return undefined;
        };
        const [here, there] = InMemoryTransport.createLinkedPair();
        await (mcpServers!.run as any).instance.connect(there);
        const client = new Client({ name: 'test', version: '1' });
        await client.connect(here);
        const askUser = async (reply: string) => {
          const asked = client.callTool({
            name: 'ask_user',
            arguments: {
              question: 'Cut it like this?',
              options: ['Approve', 'Change something'],
            },
          });
          const index = ng.questions.length;
          await until(() => ng.questions.length === index + 1);
          ng.answer(index, { answer: reply });
          await asked;
        };

        yield init;
        decisions.push(await tryRender());
        await askUser('Change something');
        decisions.push(await tryRender());
        await askUser('Approve');
        decisions.push(await tryRender({ preview: '1' }));
        decisions.push(await tryRender());
        decisions.push(await tryRender());
        yield success('Cut.');
      })()) as any;
    await runJob(
      job({
        profile: profile({
          gates: [{ tool: 'mcp__automation__render', answer: 'Approve' }],
        }),
      }),
      {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query,
        say: () => {},
        signal: new AbortController().signal,
      }
    );
    expect(decisions).toEqual(['deny', 'deny', 'deny', undefined, 'deny']);
    expect(ng.questions[1].detail).toContain('mcp__automation__render');
  }, 20_000);

  test('a failed setup stops the run before any model runs', async () => {
    const seen: { options?: Options } = {};
    const automation = {
      setup: [{ name: 'clone', run: 'exit 1' }],
      tools: [],
      teardown: [],
    };
    await expect(
      runJob(job({ profile: profile({ automation }) }), {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query: fakeQuery([success('x')], seen),
        say: () => {},
        signal: new AbortController().signal,
      })
    ).rejects.toThrow(/setup step 'clone' failed/);
    expect(seen.options).toBeUndefined();
  });

  test("takes the agent's cwd, prompt and plugins from what setup hands over", async () => {
    const seen: { options?: Options; prompt?: string } = {};
    const automation = {
      setup: [
        {
          name: 'task',
          run:
            'mkdir -p {job_dir}/wt {job_dir}/skills && ' +
            'printf \'{"cwd":"%s","prompt":"TASK: CLOUD-1 %s","plugins":["%s"]}\' ' +
            '"{job_dir}/wt" "$(cat {job_dir}/title.txt)" "{job_dir}/skills" > {job_dir}/automation.json',
        },
      ],
      tools: [{ name: 'where', description: 'pwd', run: 'echo "$AGENT_CWD"' }],
      teardown: [{ name: 'gone', run: 'echo "$AGENT_CWD" > {cache}/last-cwd' }],
    };
    // The ticket is named after the note item (title.txt), as
    // `wf agent prepare-task` does, not after the agent's instructions.
    await runJob(
      job({
        model: 'workflow',
        title: 'Plan movie night',
        profile: profile({ automation }),
      }),
      {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query: fakeQuery([success('done')], seen),
        say: () => {},
        signal: new AbortController().signal,
      }
    );
    const dir = join(root, 'jobs', 'job-1234abcd-ffff');
    expect(seen.options!.cwd).toBe(join(dir, 'wt'));
    expect(seen.prompt).toBe('TASK: CLOUD-1 Plan movie night');
    expect(seen.options!.plugins).toEqual([
      { type: 'local', path: join(dir, 'skills') },
    ]);
    expect(await readFile(join(root, 'cache', 'last-cwd'), 'utf8')).toBe(
      `${join(dir, 'wt')}\n`
    );
  });

  test('refuses what only a Mac can run', async () => {
    const deps = {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('x')]),
      say: () => {},
      signal: new AbortController().signal,
    };
    await expect(
      runJob(job({ model: 'workflow', profile: null }), deps)
    ).rejects.toThrow(/Mac device only/);
    await expect(
      runJob(job({ model: 'command', profile: null }), deps)
    ).rejects.toThrow(/Mac device only/);
  });

  describe('a research run and OmniSeek', () => {
    const research = async (
      fetchImpl: typeof fetch,
      omniseekSettings: object = {
        omniseekUrl: 'http://omniseek:8765',
        omniseekToken: 't',
      }
    ) => {
      const seen: { options?: Options } = {};
      const lines: string[] = [];
      const outcome = await runJob(
        job({
          model: 'research',
          profile: profile({ mcpServers: ['notesgraph', 'run', 'omniseek'] }),
        }),
        {
          api: api(),
          workspaceId: 'ws-1',
          settings: { ...settings(), ...omniseekSettings },
          query: fakeQuery([success('found it')], seen),
          say: line => lines.push(line),
          signal: new AbortController().signal,
          fetchImpl,
        }
      );
      return {
        outcome,
        lines,
        servers: Object.keys(seen.options!.mcpServers ?? {}),
        prompt: (seen.options!.systemPrompt as { append: string }).append,
      };
    };
    const refusing = (async () => {
      throw new Error('fetch must not be called');
    }) as unknown as typeof fetch;

    test('has OmniSeek when it answers', async () => {
      const up = (async () =>
        new Response('{"ok":true}')) as unknown as typeof fetch;
      const run = await research(up);
      expect(run.servers).toContain('omniseek');
      expect(run.prompt).not.toContain(WITHOUT_OMNISEEK);
      expect(run.lines.join('\n')).not.toMatch(/without it/);
    });

    test('starts without OmniSeek when it does not answer', async () => {
      const down = (async () => {
        throw new Error('The operation was aborted due to timeout');
      }) as unknown as typeof fetch;
      const run = await research(down);
      expect(run.outcome.result).toBe('found it');
      expect(run.servers).not.toContain('omniseek');
      expect(run.servers).toContain('notesgraph');
      expect(run.prompt).toContain(WITHOUT_OMNISEEK);
      expect(run.lines.join('\n')).toMatch(
        /OmniSeek isn't running for the cloud runner .*This run goes on without it/
      );
    });

    test('starts without OmniSeek when its /mcp refuses the runner', async () => {
      const refused = (async (url: string) =>
        url.endsWith('/healthz')
          ? new Response('{"ok":true}')
          : new Response('no', { status: 401 })) as unknown as typeof fetch;
      const run = await research(refused);
      expect(run.servers).not.toContain('omniseek');
      expect(run.prompt).toContain(WITHOUT_OMNISEEK);
      expect(run.lines.join('\n')).toMatch(/MCP endpoint refused/);
    });

    test('starts without OmniSeek when the runner has no OmniSeek settings', async () => {
      const run = await research(refusing, {});
      expect(run.servers).not.toContain('omniseek');
      expect(run.prompt).toContain(WITHOUT_OMNISEEK);
      expect(run.lines.join('\n')).toMatch(/OmniSeek isn't set up/);
    });
  });

  test('the answer ends with the score of the mutation check the run did', async () => {
    const score = 'mutate: killed 7 of 9 (77.8%), 2 survived';
    const query = ((params: { options: Options }) =>
      (async function* () {
        for (const { hooks } of params.options.hooks!.PostToolUse!) {
          for (const hook of hooks) {
            await hook(
              {
                hook_event_name: 'PostToolUse',
                tool_name: 'Bash',
                tool_input: {
                  command: 'node scripts/mutate.mjs --changed --test "yarn t"',
                },
                tool_response: { stdout: `${score}\n`, stderr: '' },
              } as any,
              't1',
              { signal: new AbortController().signal }
            );
          }
        }
        yield success('done');
      })()) as any;
    const outcome = await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query,
      say: () => {},
      signal: new AbortController().signal,
    });
    expect(outcome.result).toBe(
      `done\n\nMutation check (scripts/mutate.mjs): ${score}.`
    );
  });

  describe('the query log', () => {
    type Servers = ReturnType<typeof profile>['mcpServers'];

    /** Runs a job whose agent makes one empty web search, then `end`s. */
    const searching = async (mcpServers: Servers, end: SDKMessage) => {
      const seen: { options?: Options } = {};
      const query = ((params: { options: Options }) => {
        seen.options = params.options;
        return (async function* () {
          for (const { hooks } of params.options.hooks!.PostToolUse!) {
            for (const hook of hooks) {
              await hook(
                {
                  hook_event_name: 'PostToolUse',
                  tool_name: 'WebSearch',
                  tool_input: { query: 'lost film 1927' },
                  tool_response: { results: [{ content: [] }] },
                } as any,
                't1',
                { signal: new AbortController().signal }
              );
            }
          }
          yield end;
        })();
      }) as any;
      const outcome = await runJob(job({ profile: profile({ mcpServers }) }), {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query,
        say: () => {},
        signal: new AbortController().signal,
      }).catch(err => err);
      const { instance } = seen.options!.mcpServers!.run as any;
      const registered = instance._registeredTools;
      return { outcome, registered, tools: Object.keys(registered) };
    };
    const researchServers: Servers = ['notesgraph', 'run', 'omniseek'];

    test('is a tool on a research run, and a file on the run at the end', async () => {
      const { tools } = await searching(researchServers, success('done'));
      expect(tools).toContain('query_log');
      expect(ng.artifacts.map(a => a.name)).toEqual(['query-log.md']);
      expect(ng.artifacts[0].body).toContain(
        '| 1 | web | lost film 1927 | 0 hits |'
      );
    });

    test('the tool says which gaps it would not close', async () => {
      const { registered } = await searching(researchServers, success('done'));
      const out = await registered.query_log.handler(
        { closed: [{ gap: 1, by: 2 }] },
        {}
      );
      const text = JSON.stringify(out);
      expect(text).toContain('Not closed:');
      expect(text).toContain('1 by 2: no such lookup');
      expect(text).toContain('Still open: 1.');
    });

    test('is kept when the run fails', async () => {
      const { outcome } = await searching(researchServers, {
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        num_turns: 1,
        errors: ['boom'],
      } as unknown as SDKMessage);
      expect(outcome).toBeInstanceOf(RunFailed);
      expect(ng.artifacts).toHaveLength(1);
    });

    test('never costs the run its answer when it cannot be sent', async () => {
      ng.refuseArtifacts = true;
      const { outcome } = await searching(researchServers, success('done'));
      expect(outcome.result).toMatch(/^done\n/);
    });

    test('the answer says which gaps were left open, whatever the model says', async () => {
      const { outcome } = await searching(researchServers, success('done'));
      expect(outcome.result).toBe(
        'done\n\nOpen gaps: 1 search or fetch still unanswered (see query-log.md).'
      );
    });

    test('is not kept for other runs', async () => {
      const { outcome, tools } = await searching(
        ['notesgraph', 'run'],
        success('done')
      );
      expect(outcome.result).toBe('done');
      expect(tools).toContain('log_decision');
      expect(tools).not.toContain('query_log');
      expect(ng.artifacts).toEqual([]);
    });
  });

  test('answers a health check itself and never runs the script it was sent', async () => {
    const lines: string[] = [];
    const outcome = await runJob(
      job({
        model: 'command',
        agentId: 'health:cloud',
        instructions: `touch ${join(root, 'ran')}`,
        profile: null,
      }),
      {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query: fakeQuery([]),
        say: line => lines.push(line),
        signal: new AbortController().signal,
      }
    );
    const keys = outcome.result.split('\n').map(line => line.split('=')[0]);
    expect(keys).toEqual(
      expect.arrayContaining([
        'host',
        'os',
        'cpus',
        'load',
        'disk',
        'mem',
        'uptime',
      ])
    );
    expect(outcome.result).toMatch(/^disk=\d+$/m);
    expect(outcome.result).toMatch(/^mem=\d+$/m);
    await expect(stat(join(root, 'ran'))).rejects.toThrow();
    expect(lines[0]).toMatch(/health check/);
  });
});

describe('serving', () => {
  test('runs as many jobs at once as the device is set to in the app', async () => {
    // Each run waits, like one waiting on its starter, until let go.
    let letGo!: () => void;
    const gate = new Promise<void>(resolve => (letGo = resolve));
    const started: string[] = [];
    const waiting = ((params: { prompt: string }) => {
      started.push(params.prompt);
      return (async function* () {
        yield init;
        await gate;
        yield success('ok');
      })();
    }) as any;
    ng.queue = [job({ id: 'j-1' }), job({ id: 'j-2' }), job({ id: 'j-3' })];
    ng.maxJobs = 1;
    const stop = new AbortController();
    const served = serve({
      api: api(),
      workspaces: ['ws-1'],
      deviceKey: 'cloud',
      runnerId: 'r1',
      settings: settings(),
      query: waiting,
      maxJobs: 3,
      pollMs: 10,
      tickMs: 5,
      signal: stop.signal,
    });
    try {
      // Set to 1: the runner's own 3 doesn't matter, one runs.
      await until(() => started.length === 1);
      await new Promise(r => setTimeout(r, 100));
      expect(started).toHaveLength(1);
      expect(ng.queue).toHaveLength(2);

      // Raised while it's full: noticed, and a second runs.
      ng.maxJobs = 2;
      await until(() => started.length === 2);
      await new Promise(r => setTimeout(r, 100));
      expect(started).toHaveLength(2);
      expect(ng.queue).toHaveLength(1);
    } finally {
      letGo();
      stop.abort();
      await served;
    }
  });

  test('a claimed job ends reported done, with its transcript', async () => {
    const end = await runClaimed(
      {
        api: api(),
        workspaces: ['ws-1'],
        deviceKey: 'cloud',
        runnerId: 'r1',
        settings: settings(),
        query: fakeQuery([init, said('Thinking'), success('Bluey')]),
        tickMs: 5,
      },
      'ws-1',
      job()
    );
    expect(end).toBe('done');
    const final = ng.reports.at(-1)!.fields;
    expect(final).toMatchObject({ status: 'done', result: 'Bluey', steps: 3 });
    expect(ng.log).toContain('▶ started · model claude-x');
    expect(ng.log).toContain('Thinking\n');
    expect(ng.log).toContain('✓ finished in 3 turns');
  });

  test('the final report says what the run changed, and nothing when it changed nothing', async () => {
    const created = [
      {
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'tu1',
              name: 'mcp__notesgraph__create_document',
              input: { title: 'Movie night' },
            },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu1',
              content: [
                { type: 'text', text: '{"success":true,"docId":"d1"}' },
              ],
            },
          ],
        },
      },
    ] as unknown as SDKMessage[];
    const opts = (messages: SDKMessage[]) => ({
      api: api(),
      workspaces: ['ws-1'],
      deviceKey: 'cloud',
      runnerId: 'r1',
      settings: settings(),
      query: fakeQuery(messages),
      tickMs: 5,
    });
    expect(
      await runClaimed(
        opts([init, ...created, success('Bluey')]),
        'ws-1',
        job()
      )
    ).toBe('done');
    expect(ng.reports.at(-1)!.fields).toMatchObject({
      status: 'done',
      changes: {
        notes: {
          created: [{ docId: 'd1', title: 'Movie night' }],
          edited: [],
          linked: [],
        },
        files: [],
      },
    });
    expect(ng.reports.at(-1)!.fields.changes.git).toBeUndefined();

    expect(
      await runClaimed(
        opts([init, said('Hi'), success('Bluey')]),
        'ws-1',
        job()
      )
    ).toBe('done');
    expect(ng.reports.at(-1)!.fields).toMatchObject({ status: 'done' });
    expect(ng.reports.at(-1)!.fields).not.toHaveProperty('changes');
  });

  test('a job that fails is reported as an error, with why', async () => {
    const end = await runClaimed(
      {
        api: api(),
        workspaces: ['ws-1'],
        deviceKey: 'cloud',
        runnerId: 'r1',
        settings: settings(),
        query: fakeQuery([]),
        tickMs: 5,
      },
      'ws-1',
      job({ model: 'command', profile: null })
    );
    expect(end).toBe('error');
    expect(ng.reports.at(-1)!.fields).toMatchObject({ status: 'error' });
    expect(ng.reports.at(-1)!.fields.error).toMatch(/Mac device only/);
  });

  test('a run reports what it cost, and its cap reaches the SDK', async () => {
    const seen: { options?: Options } = {};
    const priced = {
      ...(success('Bluey') as object),
      total_cost_usd: 0.42,
      modelUsage: {
        'claude-x': {
          inputTokens: 100,
          outputTokens: 20,
          cacheReadInputTokens: 5,
          cacheCreationInputTokens: 0,
        },
      },
    } as unknown as SDKMessage;
    const opts = {
      api: api(),
      workspaces: ['ws-1'],
      deviceKey: 'cloud',
      runnerId: 'r1',
      settings: settings(),
      query: fakeQuery([init, priced], seen),
      tickMs: 5,
    };
    expect(await runClaimed(opts, 'ws-1', job({ maxCostUsd: 2 }))).toBe('done');
    expect(seen.options?.maxBudgetUsd).toBe(2);
    expect(ng.reports.at(-1)!.fields).toMatchObject({
      status: 'done',
      costUsd: 0.42,
      tokens: 125,
    });
  });

  test('a run stopped at its cost cap is an error that still says what it spent', async () => {
    const capped = {
      type: 'result',
      subtype: 'error_max_budget_usd',
      is_error: true,
      num_turns: 7,
      total_cost_usd: 2.01,
      errors: [],
    } as unknown as SDKMessage;
    const opts = {
      api: api(),
      workspaces: ['ws-1'],
      deviceKey: 'cloud',
      runnerId: 'r1',
      settings: settings(),
      query: fakeQuery([init, capped]),
      tickMs: 5,
    };
    expect(await runClaimed(opts, 'ws-1', job({ maxCostUsd: 2 }))).toBe(
      'error'
    );
    const final = ng.reports.at(-1)!.fields;
    expect(final).toMatchObject({ status: 'error', costUsd: 2.01 });
    expect(final.error).toMatch(/cost cap \(\$2\.01 spent\)/);
  });
});

describe('skills', () => {
  test("the profile's skills are fetched and loaded as one plugin; a missing one is skipped", async () => {
    const seen: { options?: Options } = {};
    const lines: string[] = [];
    const fetchImpl = (async (url: string) =>
      url.endsWith('/good/SKILL.md')
        ? new Response('---\nname: good\n---\nDo it well.')
        : new Response('nope', { status: 404 })) as unknown as typeof fetch;
    const skills = [
      { name: 'good', url: 'https://example.com/good/SKILL.md' },
      { name: 'gone', url: 'https://example.com/gone/SKILL.md' },
    ];
    await runJob(job({ profile: profile({ skills }) }), {
      api: api(),
      rules: noPushes,
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('done')], seen),
      say: line => lines.push(line),
      signal: new AbortController().signal,
      fetchImpl,
    });
    const plugin = join(root, 'jobs', 'job-1234abcd-ffff', '.skills-plugin');
    expect(seen.options!.plugins).toEqual([{ type: 'local', path: plugin }]);
    expect(lines).toContain('⚙ skill · good ✓');
    expect(lines.some(l => /skill · gone ✗ couldn't load it/.test(l))).toBe(
      true
    );
  });

  test('a skill note is fetched from NotesGraph with the token; no other host gets it', async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        auth: (init?.headers as Record<string, string> | undefined)
          ?.Authorization,
      });
      return new Response('---\nname: x\n---\n');
    }) as unknown as typeof fetch;
    const skills = [
      {
        name: 'deploy',
        url: '/api/registry/workspaces/ws-1/skills/d1/SKILL.md',
      },
      { name: 'other', url: 'https://example.com/other/SKILL.md' },
    ];
    await runJob(job({ profile: profile({ skills }) }), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('done')], {}),
      say: () => {},
      signal: new AbortController().signal,
      fetchImpl,
    });
    const skillCalls = calls.filter(c => c.url.endsWith('SKILL.md'));
    expect(skillCalls).toEqual([
      {
        url: `${ng.url}/api/registry/workspaces/ws-1/skills/d1/SKILL.md`,
        auth: 'Bearer pat',
      },
      { url: 'https://example.com/other/SKILL.md', auth: undefined },
    ]);
  });
});

describe('skill-usage ledger', () => {
  const skillInit = {
    type: 'system',
    subtype: 'init',
    model: 'claude-x',
    cwd: '/w',
    session_id: 'sess-1',
    skills: ['notesgraph-skills:antislop', 'code-review'],
  } as unknown as SDKMessage;
  const skillCall = (id: string, input: Record<string, unknown>) =>
    ({
      type: 'assistant',
      session_id: 'sess-1',
      message: {
        content: [{ type: 'tool_use', id, name: 'Skill', input }],
      },
    }) as unknown as SDKMessage;
  const skillResult = (id: string, content: string, isError = false) =>
    ({
      type: 'user',
      session_id: 'sess-1',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            content,
            is_error: isError,
          },
        ],
      },
    }) as unknown as SDKMessage;
  const run = [
    skillInit,
    skillCall('t1', {
      skill: 'notesgraph-skills:antislop',
      args: 'review the copy',
    }),
    skillResult('t1', 'Launching skill: notesgraph-skills:antislop'),
    skillCall('t2', { skill: 'deploy-prod' }),
    skillResult(
      't2',
      '<tool_use_error>Unknown skill: deploy-prod</tool_use_error>',
      true
    ),
    success('done'),
  ];

  test('each Skill() call is recorded once its result is in, without the args', async () => {
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery(run),
      say: () => {},
      signal: new AbortController().signal,
    });
    expect(ng.skillUses).toEqual([
      {
        jobId: 'job-1234abcd-ffff',
        skill: 'notesgraph-skills:antislop',
        found: true,
        argsLen: 'review the copy'.length,
        sessionId: 'sess-1',
      },
      {
        jobId: 'job-1234abcd-ffff',
        skill: 'deploy-prod',
        found: false,
        argsLen: 0,
        sessionId: 'sess-1',
      },
    ]);
    expect(JSON.stringify(ng.skillUses)).not.toContain('review the copy');
  });

  test('a ledger write that fails leaves the run to finish', async () => {
    ng.refuseSkillUses = true;
    const outcome = await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery(run),
      say: () => {},
      signal: new AbortController().signal,
    });
    expect(outcome.result).toBe('done');
    expect(ng.skillUses).toEqual([]);
  });
});

describe('signing in to Claude', () => {
  test('a subscription token is passed instead of an API key', async () => {
    const seen: { options?: Options } = {};
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: { workRoot: root, claudeOauthToken: 'oauth-tok' },
      query: fakeQuery([success('done')], seen),
      say: () => {},
      signal: new AbortController().signal,
    });
    expect(seen.options!.env!.CLAUDE_CODE_OAUTH_TOKEN).toBe('oauth-tok');
    expect(seen.options!.env!.ANTHROPIC_API_KEY).toBeUndefined();
  });

  test('an API key wins over a subscription token', async () => {
    const seen: { options?: Options } = {};
    const lines: string[] = [];
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: {
        workRoot: root,
        anthropicApiKey: 'sk-test',
        claudeOauthToken: 'oauth-tok',
      },
      query: fakeQuery([success('done')], seen),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    });
    expect(seen.options!.env!.ANTHROPIC_API_KEY).toBe('sk-test');
    expect(seen.options!.env!.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    // Billed to the key, as asked: not a billing surprise.
    expect(lines.filter(l => l.includes('Billing'))).toEqual([]);
  });

  /** The API's refusal when the key's prepaid balance is empty. */
  const outOfCredit = {
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: 'Credit balance is too low',
    num_turns: 1,
    total_cost_usd: 0,
  } as unknown as SDKMessage;
  const withSession = (message: SDKMessage) =>
    ({ ...message, session_id: 'sess-credit' }) as unknown as SDKMessage;

  /** A query that refuses the key for its balance and answers the token. */
  function creditQuery(calls: Array<{ options: Options; prompt: string }>) {
    return ((params: { prompt: any; options: Options }) =>
      (async function* () {
        calls.push({
          options: params.options,
          prompt: await promptText(params.prompt),
        });
        if (params.options.env?.ANTHROPIC_API_KEY) {
          yield withSession(init);
          yield withSession(outOfCredit);
        } else {
          yield init;
          yield success('done');
        }
      })()) as any;
  }
  const both = () => ({
    workRoot: root,
    anthropicApiKey: 'sk-test',
    claudeOauthToken: 'oauth-tok',
  });

  test('a key out of credit hands the run to the subscription token', async () => {
    const calls: Array<{ options: Options; prompt: string }> = [];
    const lines: string[] = [];
    const outcome = await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: both(),
      query: creditQuery(calls),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    });
    expect(outcome.result).toBe('done');
    expect(calls).toHaveLength(2);
    expect(calls[1].options.env!.CLAUDE_CODE_OAUTH_TOKEN).toBe('oauth-tok');
    expect(calls[1].options.env!.ANTHROPIC_API_KEY).toBeUndefined();
    // Nothing to resume: the task is given again.
    expect(calls[1].options.resume).toBeUndefined();
    expect(calls[1].prompt).toBe(calls[0].prompt);
    expect(lines.some(l => l.includes('out of credit'))).toBe(true);
  });

  test('a run cut off mid-way goes on in its session', async () => {
    const calls: Array<{ options: Options; prompt: string }> = [];
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: both(),
      query: creditQuery(calls),
      say: () => {},
      signal: new AbortController().signal,
      findSession: async id => id === 'sess-credit',
    });
    expect(calls[1].options.resume).toBe('sess-credit');
    expect(calls[1].prompt).toContain('billing error');
  });

  test('the runs after it start on the token, then the key is tried again', async () => {
    let now = 1_000_000;
    const settings = both();
    const logins = new LoginRouter(settings, () => now);
    const run = async () => {
      const calls: Array<{ options: Options; prompt: string }> = [];
      await runJob(job(), {
        api: api(),
        workspaceId: 'ws-1',
        settings: { ...settings, logins },
        query: creditQuery(calls),
        say: () => {},
        signal: new AbortController().signal,
      });
      return calls.map(call =>
        call.options.env!.ANTHROPIC_API_KEY ? 'key' : 'token'
      );
    };
    expect(await run()).toEqual(['key', 'token']);
    expect(await run()).toEqual(['token']);
    now += CREDIT_RETRY_MS;
    expect(await run()).toEqual(['key', 'token']);
  });

  test('with no token, a key out of credit fails the run as before', async () => {
    const calls: Array<{ options: Options; prompt: string }> = [];
    await expect(
      runJob(job(), {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query: creditQuery(calls),
        say: () => {},
        signal: new AbortController().signal,
      })
    ).rejects.toThrow('Credit balance is too low');
    expect(calls).toHaveLength(1);
  });
});

describe('credential proxy', () => {
  test('off by default: the run gets no proxy', async () => {
    const seen: { options?: Options } = {};
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('done')], seen),
      say: () => {},
      signal: new AbortController().signal,
    });
    expect(seen.options!.env!.HTTPS_PROXY).toBeUndefined();
    expect(seen.options!.env!.ANTHROPIC_API_KEY).toBe('sk-test');
  });

  test('on, the run holds a placeholder and signs out when it ends', async () => {
    const seen: { options?: Options } = {};
    const registered: string[] = [];
    let disposed = 0;
    const credentialProxy = {
      register: (runId: string) => {
        registered.push(runId);
        return {
          env: {
            HTTPS_PROXY: 'http://run:tok@127.0.0.1:9',
            NODE_EXTRA_CA_CERTS: '/ca.pem',
            ANTHROPIC_API_KEY: 'credential-proxy-placeholder',
          },
          dispose: () => disposed++,
        };
      },
    } as unknown as CredentialProxy;
    await runJob(job(), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('done')], seen),
      say: () => {},
      signal: new AbortController().signal,
      credentialProxy,
    });
    expect(registered).toEqual(['job-1234abcd-ffff']);
    const env = seen.options!.env!;
    expect(env.HTTPS_PROXY).toBe('http://run:tok@127.0.0.1:9');
    expect(env.NODE_EXTRA_CA_CERTS).toBe('/ca.pem');
    expect(env.ANTHROPIC_API_KEY).toBe('credential-proxy-placeholder');
    expect(Object.values(env)).not.toContain('sk-test');
    expect(disposed).toBe(1);
  });

  test('on, a run asking for Headroom goes without it', async () => {
    // Headroom is local and plain HTTP, so the run would reach it directly
    // and it would pass the placeholder key on to the API.
    const seen: { options?: Options } = {};
    const lines: string[] = [];
    const hits: string[] = [];
    const credentialProxy = {
      register: () => ({
        env: { ANTHROPIC_API_KEY: 'credential-proxy-placeholder' },
        dispose: () => {},
      }),
    } as unknown as CredentialProxy;
    await runJob(
      job({ profile: profile({ headroom: { compressContext: true } }) }),
      {
        api: api(),
        workspaceId: 'ws-1',
        settings: settings(),
        query: fakeQuery([success('done')], seen),
        say: line => lines.push(line),
        signal: new AbortController().signal,
        fetchImpl: (async (url: string) => {
          hits.push(url);
          return new Response('ok');
        }) as unknown as typeof fetch,
        credentialProxy,
      }
    );
    expect(hits).toEqual([]);
    expect(seen.options!.env!.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(lines.some(l => l.includes('Headroom: skipped'))).toBe(true);
  });
});

describe('Headroom', () => {
  const run = async (
    over: Partial<Job>,
    fetchImpl: typeof fetch,
    headroomUrl?: string
  ) => {
    const seen: { options?: Options } = {};
    const lines: string[] = [];
    await runJob(job(over), {
      api: api(),
      workspaceId: 'ws-1',
      settings: { ...settings(), headroomUrl },
      query: fakeQuery([success('done')], seen),
      say: line => lines.push(line),
      signal: new AbortController().signal,
      fetchImpl,
    });
    return { env: seen.options!.env!, lines };
  };
  const answering = (hits: string[]) =>
    (async (url: string) => {
      hits.push(url);
      return new Response('ok');
    }) as unknown as typeof fetch;

  test('a profile asking for compression sends Claude Code through the proxy', async () => {
    const hits: string[] = [];
    const { env, lines } = await run(
      { profile: profile({ headroom: { compressContext: true } }) },
      answering(hits),
      'http://headroom:8787/'
    );
    expect(hits).toEqual(['http://headroom:8787/health']);
    expect(env.ANTHROPIC_BASE_URL).toBe('http://headroom:8787');
    expect(lines.some(l => l.includes('Headroom: compressing'))).toBe(true);
  });

  test('the proxy defaults to localhost:8787', async () => {
    const hits: string[] = [];
    const { env } = await run(
      { profile: profile({ headroom: { compressContext: true } }) },
      answering(hits)
    );
    expect(env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:8787');
  });

  test('a proxy that is down is skipped, and the run goes on', async () => {
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const { env, lines } = await run(
      { profile: profile({ headroom: { compressContext: true } }) },
      down
    );
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(lines.some(l => l.includes('not compressed'))).toBe(true);
  });

  test('without the profile asking, no proxy is tried', async () => {
    const hits: string[] = [];
    const { env } = await run({}, answering(hits));
    expect(hits).toEqual([]);
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
  });
});

describe('model routing', () => {
  const run = async (over: Partial<Job>) => {
    const seen: { options?: Options } = {};
    const lines: string[] = [];
    await runJob(job(over), {
      api: api(),
      workspaceId: 'ws-1',
      settings: settings(),
      query: fakeQuery([success('done')], seen),
      say: line => lines.push(line),
      signal: new AbortController().signal,
    });
    return { options: seen.options!, lines };
  };

  test("the server's pick sets the model, effort and fallback, and is said", async () => {
    const { options, lines } = await run({
      profile: profile({
        routing: {
          model: 'opus',
          effort: 'xhigh',
          fallbackModel: 'sonnet',
          reasons: ['code task that says refactor'],
        },
      }),
    });
    expect(options.model).toBe('opus');
    expect(options.effort).toBe('xhigh');
    expect(options.fallbackModel).toBe('sonnet');
    expect(
      lines.some(l =>
        l.includes('Model: opus, effort xhigh (code task that says refactor)')
      )
    ).toBe(true);
  });

  test('a profile from an older server leaves Claude Code its defaults', async () => {
    const { options } = await run({});
    expect(options.model).toBeUndefined();
    expect(options.effort).toBeUndefined();
  });
});
