/** The verify gate wired into a run: what a refused stop does to its outcome. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type AgentProfile, type Job, NotesGraphApi } from '../api';
import { RunFailed, runJob } from '../run-job';
import { MAX_SEND_BACKS } from '../verify-gate';
import { FakeNotesGraph } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'loop-stop-'));
});

afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args],
    { cwd, stdio: 'pipe' }
  );

/** A checkout whose origin has a "step-1" branch that changed `file`. */
async function checkoutWith(file: string): Promise<string> {
  const origin = join(root, 'origin.git');
  const repo = join(root, 'checkout');
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, repo);
  git(repo, 'checkout', '-B', 'main');
  git(repo, 'commit', '--allow-empty', '-m', 'start');
  git(repo, 'push', 'origin', 'main');
  git(repo, 'checkout', '-b', 'step-1');
  await mkdir(dirname(join(repo, file)), { recursive: true });
  await writeFile(join(repo, file), 'changed\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'step 1');
  git(repo, 'push', 'origin', 'step-1');
  git(repo, 'checkout', 'main');
  return repo;
}

interface Call {
  tool: string;
  input: unknown;
  response: unknown;
}

/** Runs a job whose agent makes `calls`, then says `answer` until let go. */
async function run(over: Partial<Job>, calls: Call[], answer: string) {
  const signal = new AbortController().signal;
  const lines: string[] = [];
  let sentBack = 0;
  const fire = async (
    options: Options,
    event: 'PostToolUse' | 'Stop',
    input: object
  ) => {
    const results: any[] = [];
    for (const { hooks } of options.hooks?.[event] ?? []) {
      for (const hook of hooks) {
        results.push(
          await hook({ hook_event_name: event, ...input } as any, 't', {
            signal,
          })
        );
      }
    }
    return results;
  };
  const query = (({ options }: { options: Options }) =>
    (async function* () {
      for (const { tool, input, response } of calls) {
        await fire(options, 'PostToolUse', {
          tool_name: tool,
          tool_input: input,
          tool_response: response,
        });
      }
      while (sentBack < 20) {
        const out = await fire(options, 'Stop', {
          last_assistant_message: answer,
        });
        if (!out.some(o => o.decision === 'block')) break;
        sentBack++;
      }
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: answer,
        num_turns: 1,
        total_cost_usd: 0.01,
      } as unknown as SDKMessage;
    })()) as any;
  const profile: AgentProfile = {
    systemPrompt: 'Be the agent.',
    allowedTools: [],
    mcpServers: ['notesgraph', 'run'],
    workdir: 'job',
    toolTimeoutMs: 60_000,
    automation: { setup: [], tools: [], teardown: [] },
    ...over.profile,
  };
  const outcome = await runJob(
    {
      id: 'job-1234abcd-ffff',
      agentName: 'verifier',
      instructions: 'Check it',
      context: '',
      model: 'claude-code',
      status: 'running',
      title: null,
      ...over,
      profile,
    } as Job,
    {
      api: new NotesGraphApi(ng.url, 'pat'),
      workspaceId: 'ws-1',
      settings: {
        workRoot: root,
        anthropicApiKey: 'sk-test',
        repo: undefined,
      },
      query,
      say: line => lines.push(line),
      signal,
    }
  ).catch(err => err);
  return { outcome, sentBack, lines };
}

describe('when a loop may stop', () => {
  const work = {
    branch: null,
    merge: ['step-1'],
    writablePaths: [],
    fresh: false,
  };
  const reviewOf = (cwd: string): Partial<Job> => ({
    work,
    profile: {
      automation: { setup: [], tools: [], teardown: [], cwd },
    } as unknown as AgentProfile,
  });
  const PASS = 'Fine.\n\nVERDICT: PASS';

  test('a review that passes code it never checked fails the run', async () => {
    const repo = await checkoutWith('src/a.ts');
    const { outcome, sentBack } = await run(reviewOf(repo), [], PASS);
    expect(sentBack).toBe(MAX_SEND_BACKS);
    expect(outcome).toBeInstanceOf(RunFailed);
    expect(outcome.message).toMatch(/its own checks don't back it/);
  });

  test('a review that ran a passing check passes', async () => {
    const repo = await checkoutWith('src/a.ts');
    const { outcome, sentBack } = await run(
      reviewOf(repo),
      [
        {
          tool: 'Bash',
          input: { command: 'yarn test' },
          response: { stdout: '9 passed' },
        },
      ],
      PASS
    );
    expect(sentBack).toBe(0);
    expect(outcome.result).toBe(PASS);
  });

  test('a review of prose alone has no check to run', async () => {
    const repo = await checkoutWith('docs/guide.md');
    const { outcome, sentBack } = await run(reviewOf(repo), [], PASS);
    expect(sentBack).toBe(0);
    expect(outcome.result).toBe(PASS);
  });

  test('a research run stops when its ledger covers the log, or out of rounds', async () => {
    const research = {
      profile: {
        mcpServers: ['notesgraph', 'run', 'omniseek'],
      } as unknown as AgentProfile,
    };
    const empty = {
      tool: 'WebSearch',
      input: { query: 'lost film 1927' },
      response: { results: [{ content: [] }] },
    };
    const open = await run(research, [empty], 'All done.');
    expect(open.sentBack).toBe(MAX_SEND_BACKS);
    expect(open.outcome.result).toContain('Not verified: 1 of the query log');
    expect(open.lines.join('\n')).toContain('Sent back to work (1 of');

    const ledger = 'Found.\n\n## Gap ledger\n\n* #1: no print survives';
    const covered = await run(research, [empty], ledger);
    expect(covered.sentBack).toBe(0);
    expect(covered.outcome.result).toBe(ledger);

    const inNote = {
      tool: 'mcp__notesgraph__create_document',
      input: { title: 'Lost film research', content: ledger },
      response: '',
    };
    const written = await run(research, [empty, inNote], 'See the note.');
    expect(written.sentBack).toBe(0);
    expect(written.outcome.result).toBe('See the note.');
  });
});
