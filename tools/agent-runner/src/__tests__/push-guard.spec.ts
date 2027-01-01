/**
 * Holding a push of files that run by themselves until the person agrees.
 * git is real; what counts as such a file is wf's to say, so a stand-in here
 * calls every file under .github one. `wf's own rules` at the end asks the
 * real wf, where RUNNER_WF_PYTHON names one.
 */
import { execFileSync } from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type Job, NotesGraphApi } from '../api';
import { gitFor } from '../plan-work';
import { APPROVE, PushGuard, REFUSE, teardownWithin } from '../push-guard';
import { runClaimed, type ServeOptions } from '../serve';
import { readSuspended } from '../suspend';
import { type WfRules, wfRules } from '../wf-rules';
import { FakeNotesGraph, until } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;
let repo: string;
let origin: string;

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

async function put(path: string, text: string) {
  await mkdir(dirname(join(repo, path)), { recursive: true });
  await writeFile(join(repo, path), text);
}
const WORKFLOW = '.github/workflows/x.yml';

/** A stand-in for wf: files under .github, by content. */
const rules: WfRules = {
  withoutGrants: async text => text,
  async pushed(cwd, command) {
    if (command !== null && !command.includes('git push'))
      return { files: {}, diff: '' };
    git(cwd, 'add', '-A');
    const names = git(cwd, 'diff', '--cached', '--name-only', 'origin/HEAD')
      .split('\n')
      .filter(name => name.startsWith('.github/'));
    return {
      files: Object.fromEntries(
        names.map(name => [name, [git(cwd, 'rev-parse', `:${name}`)]])
      ),
      diff: git(cwd, 'diff', '--cached', 'origin/HEAD'),
    };
  },
};

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await realpath(await mkdtemp(join(tmpdir(), 'push-guard-')));
  origin = join(root, 'origin.git');
  repo = join(root, 'repo');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  await put('a.txt', 'a\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'first');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'remote', 'set-head', 'origin', 'main');
  git(repo, 'checkout', '-qb', 'work');
});
afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const guard = (over: Partial<WfRules> = {}, before: string[] = []) =>
  new PushGuard(
    {
      api: new NotesGraphApi(ng.url, 'pat'),
      workspaceId: 'ws',
      jobId: 'job-1',
      pollMs: 5,
    },
    { ...rules, ...over },
    env,
    before
  );

const push = async (held: PushGuard, command = 'git push') => {
  const [{ hooks, matcher, timeout }] = held.hooks(null)!.PreToolUse!;
  expect(matcher).toBe('Bash');
  // The SDK's own limit is a minute, and then the push would go ahead.
  expect(timeout).toBeGreaterThan(24 * 3600);
  const out: any = await hooks[0](
    {
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command },
      cwd: repo,
    } as any,
    'x',
    { signal: new AbortController().signal }
  );
  return out.hookSpecificOutput?.permissionDecisionReason as string | undefined;
};
const answer = async (index: number, reply: string) => {
  await until(() => ng.questions.length === index + 1);
  ng.answer(index, { answer: reply });
};

describe("the agent's own push", () => {
  test('goes ahead unasked without such files, and other commands do too', async () => {
    await put('b.txt', 'b');
    expect(await push(guard())).toBeUndefined();
    await put(WORKFLOW, 'on: push');
    expect(await push(guard(), 'git status')).toBeUndefined();
    expect(ng.questions).toEqual([]);
  });

  test('asks with the diff; a yes covers these versions and no later ones', async () => {
    const held = guard();
    await put(WORKFLOW, 'on: push');
    const first = push(held);
    await answer(0, APPROVE);
    expect(await first).toBeUndefined();
    expect(ng.questions[0]).toMatchObject({
      kind: 'question',
      options: [APPROVE, REFUSE],
      detail: expect.stringContaining('+on: push'),
    });
    expect(await push(held)).toBeUndefined();
    expect(ng.questions).toHaveLength(1);

    await put(WORKFLOW, 'on: pull_request');
    const second = push(held);
    await answer(1, 'Take the workflow out');
    expect(await second).toContain('Take the workflow out');
  });

  test('is refused when it cannot be checked, or nobody can be asked', async () => {
    const broken = guard({
      pushed: async () => {
        throw new Error('no wf');
      },
    });
    expect(await push(broken)).toContain('could not be checked (no wf)');
    expect(await push(broken, 'ls')).toContain('could not be checked');
    await put(WORKFLOW, 'on: push');
    const held = guard();
    await ng.stop();
    expect(await push(held)).toContain('could not be asked');
    await ng.start();
  });
});

describe("the runner's push of a plan step", () => {
  const stop = async (held: PushGuard) =>
    (await held
      .hooks(repo)!
      .Stop![0].hooks[0](
        { hook_event_name: 'Stop', cwd: repo } as any,
        undefined,
        { signal: new AbortController().signal }
      )) as { decision?: string; reason?: string };

  test('is asked about as the agent ends, and held on a no', async () => {
    const held = guard();
    await put(WORKFLOW, 'on: push');
    await expect(held.mayPush(repo)).rejects.toThrow(WORKFLOW);
    const ending = stop(held);
    await answer(0, REFUSE);
    expect(await ending).toMatchObject({ decision: 'block' });
    // The same work again: it may end, and isn't pushed.
    expect(await stop(held)).toEqual({});
    await expect(held.mayPush(repo)).rejects.toThrow('nobody approved');
    expect(ng.questions).toHaveLength(1);
  });

  test('goes ahead on a yes', async () => {
    const held = guard();
    await put(WORKFLOW, 'on: push');
    const ending = stop(held);
    await answer(0, APPROVE);
    expect(await ending).toEqual({});
    await held.mayPush(repo);
  });

  test('a question nobody could be asked does not keep the run going', async () => {
    await put(WORKFLOW, 'on: push');
    const held = guard();
    await ng.stop();
    expect(await stop(held)).toEqual({});
    await ng.start();
  });
});

describe('what a run left unpushed', () => {
  const steps = [
    { name: 'keep', run: 'git push -q origin HEAD' },
    { name: 'clean', run: 'true' },
  ];
  const within = async (held: PushGuard, folders = [repo]) => {
    const sent: Array<{ name: string; body: string }> = [];
    const lines: string[] = [];
    const kept = await teardownWithin(
      steps,
      folders,
      held,
      gitFor({ env }),
      async (name, bytes) =>
        sent.push({ name, body: Buffer.from(bytes).toString() }),
      line => lines.push(line)
    );
    return { names: kept.map(step => step.name), sent, lines };
  };

  test('is pushed as before without such files', async () => {
    await put('b.txt', 'b');
    expect(await within(guard())).toMatchObject({
      names: ['keep', 'clean'],
      sent: [],
    });
    expect((await within(guard(), [join(root, 'gone')])).names).toEqual([
      'keep',
      'clean',
    ]);
  });

  test('is sent as a patch that applies, uncommitted work too', async () => {
    await put('committed.txt', 'one\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'work');
    await put(WORKFLOW, 'on: push\n\n \n');
    const { names, sent, lines } = await within(guard());
    expect(names).toEqual(['clean']);
    expect(lines.join('\n')).toContain(WORKFLOW);
    expect(sent.map(file => file.name)).toEqual(['not-pushed.patch']);

    const fresh = join(root, 'fresh');
    git(root, 'clone', '-q', origin, fresh);
    await writeFile(join(root, 'p.patch'), sent[0].body);
    git(fresh, 'apply', join(root, 'p.patch'));
    expect(await readFile(join(fresh, WORKFLOW), 'utf8')).toBe(
      'on: push\n\n \n'
    );
    expect(await readFile(join(fresh, 'committed.txt'), 'utf8')).toBe('one\n');
  });
});

describe('a run suspended on the question', () => {
  const message = (value: unknown) => value as SDKMessage;
  const job = (): Job =>
    ({
      id: 'job-push',
      agentName: 'coder',
      instructions: 'Do it',
      context: '',
      model: 'claude-code',
      status: 'running',
      title: null,
      suspendAfterMs: 40,
      profile: {
        systemPrompt: '',
        allowedTools: [],
        mcpServers: [],
        workdir: 'job',
        toolTimeoutMs: 60_000,
        automation: {
          setup: [],
          tools: [],
          cwd: repo,
          teardown: [
            { name: 'keep', run: `cd ${repo} && git push -q origin HEAD:kept` },
          ],
        },
      },
    }) as Job;

  /** Claude Code: pushes, and ends once the push was let through or refused. */
  const claude = (seen: Array<{ prompt: string; reason?: string }>) =>
    ((params: { prompt: AsyncIterable<any>; options: Options }) =>
      (async function* () {
        const first = await params.prompt[Symbol.asyncIterator]().next();
        const talk: (typeof seen)[number] = {
          prompt: first.value.message.content,
        };
        seen.push(talk);
        const child = params.options.spawnClaudeCodeProcess!({
          command: 'sleep',
          args: ['60'],
          env: process.env,
          signal: params.options.abortController!.signal,
        } as any) as any;
        const died = new Promise<never>((_, fail) =>
          child.on('exit', () => fail(new Error('process terminated')))
        );
        died.catch(() => {});
        yield message({ type: 'system', subtype: 'init', session_id: 's1' });
        yield message({
          type: 'assistant',
          session_id: 's1',
          message: {
            id: 'm1',
            content: [{ type: 'tool_use', id: 't1', name: 'Bash' }],
          },
        });
        const input = {
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_input: { command: 'git push' },
          cwd: repo,
        } as any;
        const outs = params.options
          .hooks!.PreToolUse!.filter(m => m.matcher === 'Bash')
          .map(m => m.hooks[0](input, 't1', {} as any));
        const [out]: any[] = await Promise.race([Promise.all(outs), died]);
        talk.reason = out.hookSpecificOutput?.permissionDecisionReason;
        yield message({
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'ok',
          num_turns: 1,
          session_id: 's1',
        });
        child.kill();
      })()) as any;

  const serving = (query: ServeOptions['query']): ServeOptions => ({
    api: new NotesGraphApi(ng.url, 'pat'),
    workspaces: ['ws'],
    deviceKey: 'cloud',
    runnerId: 'r',
    query,
    settings: { workRoot: root, anthropicApiKey: 'sk-test' },
    pollMs: 5,
    tickMs: 10_000,
    findSession: async () => true,
    rules,
  });
  const kept = () => git(origin, 'branch', '--list', 'kept');

  test('a yes lets the same push through when the run goes on', async () => {
    await put(WORKFLOW, 'on: push');
    git(repo, 'commit', '-qam', 'x', '--allow-empty');
    const seen: Array<{ prompt: string; reason?: string }> = [];
    const opts = serving(claude(seen));
    expect(await runClaimed(opts, 'ws', job())).toBe('suspended');
    expect((await readSuspended(root, 'job-push'))!.question.push).toHaveLength(
      1
    );
    ng.answer(0, { answer: APPROVE });
    expect(await runClaimed(opts, 'ws', job())).toBe('done');
    expect(seen[1].prompt).toContain('Nothing has been pushed yet');
    expect(seen[1].reason).toBeUndefined();
    expect(ng.questions).toHaveLength(1);
    expect(kept()).not.toBe('');
  });

  test('stopped while it waits, its cleanup pushes nothing', async () => {
    await put(WORKFLOW, 'on: push');
    ng.onSuspend = () => {
      ng.status = 'cancelled';
      ng.jobStatuses['job-push'] = 'cancelled';
    };
    const opts = serving(claude([]));
    expect(await runClaimed(opts, 'ws', job())).toBe('cancelled');
    expect(kept()).toBe('');
    expect(ng.artifacts.map(file => file.name)).toEqual(['not-pushed.patch']);
  });
});

const python = process.env.RUNNER_WF_PYTHON;
describe.skipIf(!python)("wf's own rules", () => {
  test('a push of a workflow is found, however it is written', async () => {
    await access(python!);
    await put(WORKFLOW, 'on: push');
    await put('b.txt', 'b');
    for (const command of [
      null,
      'git add -A && git commit -m x && git push',
      `sh -c 'git add . ; git push origin HEAD'`,
      'gh pr create --fill && true',
    ]) {
      const { files, diff } = await wfRules.pushed(repo, command, env);
      const found = command?.startsWith('gh') ? [] : [WORKFLOW];
      expect(Object.keys(files), String(command)).toEqual(found);
      if (found.length) expect(diff).toContain('+on: push');
    }
    expect((await wfRules.pushed(repo, 'git status', env)).files).toEqual({});
    await expect(
      wfRules.pushed(repo, 'cd $NOWHERE && git push', env)
    ).rejects.toThrow('no folder');
  });

  test("a skill's grants come out of its header", async () => {
    const text = await wfRules.withoutGrants(
      '---\nname: a\ndescription: A thing\nallowed-tools: Bash\nhooks: {}\n---\nDo it.'
    );
    expect(text).toContain('description: "A thing"');
    expect(text).not.toMatch(/allowed-tools|hooks/);
    expect(text).toContain('Do it.');
  });
});
