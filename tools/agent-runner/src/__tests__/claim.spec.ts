import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { type Job, NotesGraphApi } from '../api';
import { permissionPrompt, type RunContext, runServer } from '../run-tools';
import { runClaimed, type ServeOptions } from '../serve';
import { FakeNotesGraph, until } from './fake-notesgraph';

/**
 * A run whose lease lapsed can lose its job to another runner. Everything it
 * writes carries its claim, and a write refused for it (409) ends the run.
 */

let ng: FakeNotesGraph;
let root: string;
beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'agent-runner-claim-'));
});
afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const api = () => new NotesGraphApi(ng.url, 'pat');

const WRITES: Record<string, (api: NotesGraphApi) => Promise<unknown>> = {
  title: api => api.setTitle('ws', 'j1', 'Name'),
  questions: api => api.ask('ws', 'j1', { kind: 'question', text: 'Who?' }),
  decisions: api => api.logDecision('ws', 'j1', { decision: 'x', why: 'y' }),
  'skill-uses': api =>
    api.recordSkillUse('ws', 'j1', { skill: 's', found: true, argsLen: 0 }),
  artifacts: api =>
    api.uploadArtifact('ws', 'j1', 'a & b.txt', new Uint8Array([104, 105])),
  'steer/take': api => api.takeSteers('ws', 'j1'),
  suspend: api => api.suspend('ws', 'j1', 'q1'),
};

describe('a client bound to a claim', () => {
  test.each(Object.keys(WRITES))('%s sends the claim', async call => {
    await WRITES[call](api().withClaim(7));
    expect(ng.writes).toEqual([{ call, claim: 7 }]);
  });

  test('a report sends the claim', async () => {
    await api().withClaim(7).report('ws', 'j1', { status: 'running' });
    expect(ng.reports[0].fields).toEqual({ status: 'running', claim: 7 });
  });

  test('a file keeps its name beside the claim', async () => {
    await WRITES.artifacts(api().withClaim(7));
    expect(ng.artifacts).toEqual([{ name: 'a & b.txt', body: 'hi' }]);
  });

  test.each(Object.keys(WRITES))(
    '%s sends none when the server gave none',
    async call => {
      await WRITES[call](api().withClaim(undefined));
      expect(ng.writes).toEqual([{ call, claim: undefined }]);
    }
  );

  test.each(Object.keys(WRITES))(
    '%s refused for the claim says the job is lost',
    async call => {
      ng.claimLost = true;
      const onLost = vi.fn();
      await expect(
        WRITES[call](api().withClaim(7, onLost))
      ).rejects.toMatchObject({ status: 409 });
      expect(onLost).toHaveBeenCalledTimes(1);
    }
  );

  test('another failure does not', async () => {
    ng.refuseArtifacts = true;
    const onLost = vi.fn();
    await expect(
      WRITES.artifacts(api().withClaim(7, onLost))
    ).rejects.toMatchObject({ status: 500 });
    expect(onLost).not.toHaveBeenCalled();
  });
});

describe('what the agent is told once its job is lost', () => {
  const ctx = (): RunContext => ({
    api: api().withClaim(7),
    workspaceId: 'ws',
    jobId: 'j1',
    pollMs: 5,
  });

  test.each([
    ['ask_user', () => ({ question: 'Who?' })],
    ['set_title', () => ({ title: 'Name' })],
    ['log_decision', () => ({ decision: 'x', why: 'y' })],
    ['upload_artifact', () => ({ path: join(root, 'a.txt') })],
  ])('%s says to stop', async (name, args) => {
    await writeFile(join(root, 'a.txt'), 'hi');
    ng.claimLost = true;
    const [here, there] = InMemoryTransport.createLinkedPair();
    await runServer(ctx()).instance.connect(there);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(here);
    try {
      const reply = (await client.callTool({ name, arguments: args() })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      expect(reply.isError).toBe(true);
      expect(reply.content[0].text).toMatch(
        /^Stop: .*claimed again.*Do not continue the task\.$/
      );
    } finally {
      await client.close();
    }
  });

  test('a permission call ends the turn', async () => {
    ng.claimLost = true;
    const verdict = await permissionPrompt(ctx())(
      'Bash',
      { command: 'git push' },
      { signal: new AbortController().signal } as any
    );
    expect(verdict).toMatchObject({ behavior: 'deny', interrupt: true });
  });
});

describe('a claimed run', () => {
  const agentJob = (): Job => ({
    id: 'job-1234abcd-ffff',
    agentName: 'tidy',
    instructions: 'Tidy the notes',
    context: '',
    model: 'claude-code',
    status: 'running',
    title: null,
    claimSeq: 7,
    profile: {
      systemPrompt: 'Be the agent.',
      allowedTools: [],
      mcpServers: ['run'],
      workdir: 'job',
      toolTimeoutMs: 60_000,
      automation: { setup: [], tools: [], teardown: [] },
    },
  });

  /** An agent that makes one tool call, then does `next`. */
  const agent = (next: (options: Options) => Promise<void>) =>
    (({ options }: { options: Options }) =>
      (async function* () {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-x',
          session_id: 's1',
        } as unknown as SDKMessage;
        for (const { hooks } of options.hooks!.PostToolUse!) {
          for (const hook of hooks) {
            await hook(
              {
                hook_event_name: 'PostToolUse',
                tool_name: 'Read',
                tool_input: {},
              } as any,
              't1',
              { signal: new AbortController().signal }
            );
          }
        }
        await next(options);
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'tidied',
          num_turns: 1,
          total_cost_usd: 0.01,
          session_id: 's1',
        } as unknown as SDKMessage;
      })()) as any;

  // No heartbeat within a test: what ends the run is the write itself.
  const options = (query: ServeOptions['query']): ServeOptions => ({
    api: api(),
    workspaces: ['ws'],
    deviceKey: 'cloud',
    runnerId: 'r1',
    settings: { workRoot: root, anthropicApiKey: 'sk-test' },
    query,
    tickMs: 60_000,
    pollMs: 5,
  });

  test('writes with the claim it was given', async () => {
    const end = await runClaimed(
      options(agent(async () => {})),
      'ws',
      agentJob()
    );
    expect(end).toBe('done');
    expect(ng.writes.length).toBeGreaterThan(0);
    expect(ng.writes.every(w => w.claim === 7)).toBe(true);
  });

  test('stops at the first write refused for its claim', async () => {
    ng.claimLost = true;
    let aborted = false;
    const query = agent(async ({ abortController }) => {
      const { signal } = abortController!;
      await new Promise<void>(resolve => {
        const giveUp = setTimeout(resolve, 2000);
        signal.addEventListener('abort', () => {
          clearTimeout(giveUp);
          resolve();
        });
        if (signal.aborted) {
          clearTimeout(giveUp);
          resolve();
        }
      });
      aborted = signal.aborted;
      // As the SDK ends an aborted conversation.
      if (aborted) throw new Error('Claude Code process aborted by user');
    });
    expect(await runClaimed(options(query), 'ws', agentJob())).toBe(
      'cancelled'
    );
    expect(aborted).toBe(true);
    expect(ng.reports.some(r => r.fields.status === 'done')).toBe(false);
    expect(ng.reports.some(r => r.fields.status === 'error')).toBe(false);
  });

  test("an automation's question carries the claim", async () => {
    const run = runClaimed(options(agent(async () => {})), 'ws', {
      ...agentJob(),
      kind: 'automation',
      profile: undefined,
      payload: {
        automationId: 'a1',
        runId: 'r1',
        versionId: 'v1',
        code: 'return await notesgraph.ask("Which day?")',
        input: null,
        timeoutSeconds: 10,
      },
      secrets: { NOTESGRAPH_TOKEN: 'pat' },
    });
    await until(() => ng.questions.length === 1);
    ng.answer(0, { answer: 'Tuesday' });
    expect(await run).toBe('done');
    expect(ng.writes).toEqual([{ call: 'questions', claim: 7 }]);
  });
});
