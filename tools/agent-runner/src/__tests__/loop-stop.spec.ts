/** The verify gate wired into a plan's review: what its verdict does to the run. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type Job, NotesGraphApi } from '../api';
import { gitFor, mergedCode } from '../plan-work';
import { RunFailed, runJob } from '../run-job';
import { MAX_ROUNDS } from '../verify-gate';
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

/**
 * Runs a step on `cwd` whose agent runs `commands`, all of which pass, then
 * says `answer` until it is let go.
 */
async function run(
  cwd: string,
  work: { branch: string | null; merge: string[] },
  commands: string[],
  answer: string
) {
  const signal = new AbortController().signal;
  const reasons: string[] = [];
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
      for (const command of commands) {
        await fire(options, 'PostToolUse', {
          tool_name: 'Bash',
          tool_input: { command },
          tool_response: { stdout: '9 passed' },
        });
      }
      while (reasons.length < 20) {
        const out = await fire(options, 'Stop', {
          last_assistant_message: answer,
        });
        const block = out.find(o => o.decision === 'block');
        if (!block) break;
        reasons.push(block.reason);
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
  const outcome = await runJob(
    {
      id: 'job-1234abcd-ffff',
      agentName: 'verifier',
      instructions: 'Check it',
      context: '',
      model: 'claude-code',
      status: 'running',
      title: null,
      work: { ...work, writablePaths: work.branch ? null : [], fresh: false },
      profile: {
        systemPrompt: 'Be the agent.',
        allowedTools: [],
        mcpServers: ['notesgraph', 'run'],
        workdir: 'job',
        toolTimeoutMs: 60_000,
        automation: { setup: [], tools: [], teardown: [], cwd },
      },
    } as unknown as Job,
    {
      api: new NotesGraphApi(ng.url, 'pat'),
      workspaceId: 'ws-1',
      settings: { workRoot: root, anthropicApiKey: 'sk-test' },
      query,
      // wf's own rules need wf; there is no push here to ask about.
      rules: {
        pushed: async () => ({ files: {}, diff: '' }),
        withoutGrants: async text => text,
      },
      say: () => {},
      signal,
    }
  ).catch(err => err);
  return { outcome, reasons };
}

describe('when a review may pass the work', () => {
  const review = { branch: null, merge: ['step-1'] };
  const PASS = 'Fine.\n\nVERDICT: PASS';

  test('one that never checked the code is sent back, then fails', async () => {
    const repo = await checkoutWith('src/a.ts');
    const { outcome, reasons } = await run(repo, review, ['git log'], PASS);
    expect(reasons).toHaveLength(MAX_ROUNDS);
    expect(reasons[0]).toContain('your verdict is PASS but no test');
    expect(outcome).toBeInstanceOf(RunFailed);
    expect(outcome.message).toContain('your verdict is PASS but no test');
    expect(outcome.usage.costUsd).toBe(0.01);
  });

  test('one that ran a passing check passes', async () => {
    const repo = await checkoutWith('src/a.ts');
    const { outcome, reasons } = await run(repo, review, ['yarn test'], PASS);
    expect(reasons).toEqual([]);
    expect(outcome.result).toBe(PASS);
  });

  test('one that fails the work needs no passing check', async () => {
    const repo = await checkoutWith('src/a.ts');
    const answer = 'It breaks.\n\nVERDICT: FAIL';
    const { outcome, reasons } = await run(repo, review, [], answer);
    expect(reasons).toEqual([]);
    expect(outcome.result).toBe(answer);
  });

  test('one of prose alone has no check to run', async () => {
    const repo = await checkoutWith('docs/guía.md');
    const { outcome, reasons } = await run(repo, review, [], PASS);
    expect(reasons).toEqual([]);
    expect(outcome.result).toBe(PASS);
  });

  test('a step with a branch of its own, or nothing merged, is no review of code', async () => {
    const repo = await checkoutWith('src/a.ts');
    for (const work of [
      { branch: 'step-2', merge: ['step-1'] },
      { branch: null, merge: [] },
    ]) {
      const { outcome, reasons } = await run(repo, work, [], PASS);
      expect(reasons).toEqual([]);
      expect(outcome.message).toBeUndefined();
      expect(outcome.result).toBe(PASS);
    }
  });

  test('a run moved here is judged by what the merged work changed since the default branch', async () => {
    const real = gitFor({ env: process.env });
    const repo = await checkoutWith('src/a.ts');
    // As its first device left it: the merge made, nothing new to merge.
    git(repo, 'merge', 'step-1');
    git(repo, 'remote', 'set-head', 'origin', 'main');
    expect(await mergedCode(repo, repo, 'HEAD', real)).toBe(false);
    expect(await mergedCode(repo, repo, 'origin/HEAD', real)).toBe(true);
    // Not knowable: taken for code.
    expect(await mergedCode(repo, repo, 'origin/gone', real)).toBe(true);
    expect(await mergedCode(repo, repo, undefined, real)).toBe(true);
  });
});
