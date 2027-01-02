import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import type { HookCallback, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, onTestFinished, test, vi } from 'vitest';

import { ownFiles } from '../agent-user';
import { checksIn, covers, isCheckCommand } from '../check-command';
import {
  type GateState,
  isCodeFile,
  MAX_ROUNDS,
  mergeHooks,
  VerifyGate,
} from '../verify-gate';

const cwd = '/work/repo';
const base = { session_id: 's', transcript_path: '/tmp/t.jsonl', cwd };

function gate(before?: Partial<GateState>, files = ownFiles) {
  const g = new VerifyGate(cwd, before, files);
  const hooks = g.hooks()!;
  const at = { transcript_path: base.transcript_path };
  const call = (cb: HookCallback, input: HookInput) =>
    cb({ ...input, ...at }, undefined, {
      signal: new AbortController().signal,
    });
  const ok = (
    tool: string,
    input: unknown,
    response: unknown = '',
    sub = false
  ) =>
    call(hooks.PostToolUse![0].hooks[0], {
      ...base,
      ...(sub ? { agent_id: 'a1' } : {}),
      hook_event_name: 'PostToolUse',
      tool_name: tool,
      tool_input: input,
      tool_response: response,
      tool_use_id: 'x',
    });
  const fail = (tool: string, input: unknown, error = 'Exit code 1') =>
    call(hooks.PostToolUseFailure![0].hooks[0], {
      ...base,
      hook_event_name: 'PostToolUseFailure',
      tool_name: tool,
      tool_input: input,
      tool_use_id: 'y',
      error,
    });
  const stop = (last = 'Done: the feature is built and tested.', extra = {}) =>
    call(hooks.Stop![0].hooks[0], {
      ...base,
      hook_event_name: 'Stop',
      stop_hook_active: false,
      last_assistant_message: last,
      ...extra,
    }) as Promise<{ decision?: string; reason?: string }>;
  return { g, at, ok, fail, stop };
}

describe('verify gate', () => {
  test('knows a check command and a code file', () => {
    expect(isCheckCommand('npx vitest run tools/agent-runner')).toBe(true);
    expect(isCheckCommand('scripts/typecheck.sh --changed packages/x')).toBe(
      true
    );
    expect(isCheckCommand('scripts/lint.sh --fix packages/x')).toBe(true);
    expect(isCheckCommand('yarn test')).toBe(true);
    expect(isCheckCommand('cargo test -p y-octo')).toBe(true);
    expect(isCheckCommand('git status')).toBe(false);
    expect(isCheckCommand('rg -n "jest|vitest" src')).toBe(false);
    expect(isCheckCommand('git commit -m "fix vitest; yarn test"')).toBe(false);
    expect(isCheckCommand("cat > a.sh <<'EOF'\nyarn test\nEOF")).toBe(false);
    expect(isCheckCommand('CI=1 yarn test')).toBe(true);
    expect(isCodeFile('/work/repo/src/a.ts', cwd)).toBe(true);
    expect(isCodeFile('src/a.ts', cwd)).toBe(true);
    expect(isCodeFile('/work/repo/README.md', cwd)).toBe(false);
    expect(isCodeFile('/tmp/scratch.ts', cwd)).toBe(false);
  });

  test.each([
    ['npx vitest run a.ts 2>&1 | tail -5', 'npx vitest run a.ts', true],
    ['npx vitest run src/a.ts', 'npx vitest run src', true],
    ['pytest t/a.py::test_x', 'pytest t/a.py', true],
    ['npx vitest run a.ts b.ts', 'npx vitest run a.ts', false],
    ['npx vitest run', 'npx vitest run a.ts', false],
    ['npx vitest run a.ts', 'npx vitest run a.ts -t one', false],
    ['npx vitest run a.ts -t one', 'npx vitest run a.ts', true],
    ['yarn test', 'yarn lint', false],
  ])('after `%s` fails, `%s` passing covers it: %s', (red, green, expected) => {
    expect(covers(checksIn(green)[0], checksIn(red)[0])).toBe(expected);
  });

  test('a run that stops without editing code is let through', async () => {
    const { ok, stop } = gate();
    await ok('Read', { file_path: '/work/repo/src/a.ts' });
    await ok('Edit', { file_path: '/work/repo/notes.md' });
    expect(await stop()).toEqual({});
  });

  const edit = { file_path: '/work/repo/src/a.ts' };
  const green = { stdout: 'Tests 3 passed' };

  test('a failed test is not made good by another check passing', async () => {
    const { g, ok, fail, stop } = gate();
    await ok('Edit', edit);
    await fail('Bash', { command: 'npx vitest run src/a.spec.ts 2>&1' });
    await ok('Bash', { command: 'scripts/typecheck.sh packages/x' });
    await ok('Bash', { command: 'npx vitest run src/b.spec.ts' }, green);
    const out = await stop('Done, all tests pass.');
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('npx vitest run src/a.spec.ts');
    // The whole suite passing covers the file that failed.
    await ok('Bash', { command: 'npx vitest run | tail -5' }, green);
    expect(await stop()).toEqual({});
    expect(g.unverified).toBeNull();
  });

  test('a red run is sent back MAX_ROUNDS times whatever it says, then ends unverified', async () => {
    const { g, ok, fail, stop } = gate();
    await ok('Edit', edit);
    await fail('Bash', { command: 'yarn test' });
    const said = ['Done.', 'Not verified: flaky.', 'I could not test it.'];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const out = await stop(said[round % said.length]);
      expect(out.reason).toContain(`round ${round + 1} of ${MAX_ROUNDS}`);
      expect(g.unverified).toBeNull();
    }
    expect(await stop()).toEqual({});
    expect(g.unverified).toContain('`yarn test` failed');
  });

  test('checks that pass after a send-back end the loop verified', async () => {
    const { g, ok, fail, stop } = gate();
    await ok('Edit', edit);
    await fail('Bash', { command: 'yarn test' });
    expect((await stop()).decision).toBe('block');
    await ok('Edit', edit);
    await ok('Bash', { command: 'yarn test' }, green);
    expect(await stop()).toEqual({});
    expect(g.unverified).toBeNull();
  });

  test('a reviewer may report a failing test but not pass the work on it', async () => {
    const { fail, ok, stop } = gate();
    await fail('Bash', { command: 'yarn test' });
    await ok('Read', edit);
    expect(await stop('It breaks.\n\nVERDICT: FAIL')).toEqual({});
    const out = await stop('Looks good.\n\nVERDICT: PASS');
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('yarn test');
  });

  test('a run out of turns is not sent back, only marked', async () => {
    const { g, ok, fail, stop } = gate();
    await ok('Edit', edit);
    await fail('Bash', { command: 'yarn test' });
    g.wrappingUp = true;
    expect(await stop()).toEqual({});
    expect(g.unverified).toContain('yarn test');
  });

  test('the rounds and failing checks survive a suspension', async () => {
    const { g, ok, fail, stop } = gate();
    await ok('Edit', edit);
    await fail('Bash', { command: 'yarn test' });
    await stop();
    const again = new VerifyGate(cwd, JSON.parse(JSON.stringify(g.state())));
    expect(again.state()).toEqual(g.state());
    expect(again.state()).toMatchObject({ rounds: 1, edited: true });
    expect(again.problems()).toHaveLength(2);
  });

  test('code edited with no passing check since is sent back, then marked unverified', async () => {
    const { g, ok, stop } = gate();
    await ok(
      'Bash',
      { command: 'npx vitest run' },
      { stdout: 'Tests 3 passed' }
    );
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    const first = await stop();
    expect(first.decision).toBe('block');
    expect(first.reason).toContain('src/a.ts');
    for (let round = 1; round < MAX_ROUNDS; round++) {
      expect((await stop()).decision).toBe('block');
    }
    expect(await stop()).toEqual({});
    expect(g.unverified).toContain('src/a.ts');
  });

  test('a passing check after the last edit clears it', async () => {
    const { g, ok, stop } = gate();
    await ok('Write', { file_path: '/work/repo/src/a.ts', content: 'x' });
    await ok(
      'Bash',
      { command: 'scripts/typecheck.sh packages/x' },
      {
        stdout: 'typecheck OK: packages/x (0 errors)',
      }
    );
    expect(await stop()).toEqual({});
    expect(g.unverified).toBeNull();
  });

  test('a check that printed failures does not count, even with exit 0', async () => {
    const { ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await ok(
      'Bash',
      { command: 'npx vitest run 2>&1 | tail -5' },
      {
        stdout: ' FAIL  src/a.spec.ts\n Tests  1 failed | 4 passed',
      }
    );
    expect((await stop()).decision).toBe('block');
  });

  test("the automation's run_tests tool counts as a check", async () => {
    const { ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await ok('mcp__automation__run_tests', {}, 'all 12 passed');
    expect(await stop()).toEqual({});
  });

  test('a failed last write is sent back; a failed lookup is not', async () => {
    const lookup = gate();
    await lookup.fail('Bash', { command: 'rg -n nothing src' });
    expect(await lookup.stop()).toEqual({});

    const write = gate();
    await write.fail(
      'mcp__notesgraph__update_block',
      { docId: 'd' },
      'HTTP 500'
    );
    const out = await write.stop();
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('update_block');
  });

  test('a later successful call clears the failure', async () => {
    const { fail, ok, stop } = gate();
    await fail('Bash', { command: 'git push' });
    await ok('Bash', { command: 'git push' });
    expect(await stop()).toEqual({});
  });

  test("a subagent's calls don't clear the main run's failure", async () => {
    const { fail, ok, stop } = gate();
    await fail('Bash', { command: 'git push' });
    await ok('Read', { file_path: '/work/repo/a' }, '', true);
    expect((await stop()).decision).toBe('block');
  });

  test('"Not verified" ends it once it was sent back and no check is failing', async () => {
    const { g, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    const answer = "Built it. Not verified: there's no docker here.";
    expect((await stop(answer)).decision).toBe('block');
    expect(await stop(answer)).toEqual({});
    expect(g.unverified).toContain('src/a.ts');
  });

  test('a run paused for background work is not judged yet', async () => {
    const { ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    expect(
      await stop('Waiting for the build.', {
        background_tasks: [{ id: 'b1', status: 'running' }],
      })
    ).toEqual({});
  });

  /** A command left running, told of as Claude Code tells it in its transcript. */
  async function background(run: ReturnType<typeof gate>, command: string) {
    const dir = await mkdtemp(join(tmpdir(), 'verify-gate-'));
    onTestFinished(() => rm(dir, { recursive: true }));
    const output = join(dir, 'b1.output');
    run.at.transcript_path = join(dir, 'transcript.jsonl');
    await writeFile(run.at.transcript_path, '');
    await run.ok(
      'Bash',
      { command, run_in_background: true },
      { stdout: '', stderr: '', backgroundTaskId: 'b1' }
    );
    return async (status: string, summary: string, printed = '') => {
      await writeFile(output, printed);
      const content =
        `<task-notification>\n<task-id>b1</task-id>\n<output-file>${output}</output-file>\n` +
        `<status>${status}</status>\n<summary>Background command "Run it" ${summary}</summary>\n</task-notification>`;
      const row = { type: 'queue-operation', operation: 'enqueue', content };
      await appendFile(run.at.transcript_path, `${JSON.stringify(row)}\n`);
    };
  }

  const mutate =
    'node scripts/mutate.mjs --changed --test "node --test a.test.mjs"';
  const score = 'mutate: killed 7 of 9 (77.8%), 2 survived';

  test('keeps the last mutation score, and does not send the run back for it', async () => {
    const { g, ok, stop } = gate();
    await ok('Bash', { command: 'cat notes.txt' }, { stdout: score });
    expect(g.mutation).toBeNull();
    await ok(
      'Bash',
      { command: mutate },
      { stdout: `Survivors:\n  a.ts:3\n\n${score}\n` }
    );
    expect(g.mutation).toBe(score);
    // A run that ended without a score keeps the one before.
    await ok(
      'Bash',
      { command: mutate },
      { stdout: '', stderr: 'mutate: not measured: red' }
    );
    expect(g.mutation).toBe(score);
    expect(await stop()).toEqual({});
    expect(JSON.parse(JSON.stringify(g.state())).mutation).toBe(score);
  });

  test('takes the score of a mutation check left in the background', async () => {
    const run = gate();
    const ends = await background(run, mutate);
    await ends('completed', 'completed (exit code 0)', `${score}\n`);
    expect(await run.stop()).toEqual({});
    expect(run.g.mutation).toBe(score);
  });

  test('a check in the background passes only once it ended well', async () => {
    const run = gate();
    await run.ok('Edit', edit);
    const ends = await background(run, 'yarn test');
    expect((await run.stop()).reason).toContain('you edited src/a.ts');
    await ends('completed', 'completed (exit code 0)', '12 passed, 0 failed');
    expect(await run.stop()).toEqual({});
    expect(run.g.unverified).toBeNull();
  });

  test.each([
    ['failed', 'failed with exit code 1', ''],
    ['completed', 'completed (exit code 0)', '2 failed, 3 passed'],
  ])(
    'a check in the background that %s with "%s" and printed "%s" is failing',
    async (status, summary, printed) => {
      const run = gate();
      await run.ok('Edit', edit);
      const ends = await background(run, 'yarn test | tail -5');
      await ends(status, summary, printed);
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const out = await run.stop('Not verified: flaky.');
        expect(out.reason).toContain('`yarn test` failed');
      }
      expect(await run.stop()).toEqual({});
      expect(run.g.unverified).toContain('`yarn test` failed');
    }
  );

  test.each([
    ['killed', 'was stopped'],
    ['failed', 'failed with exit code 127'],
  ])(
    'a check in the background that %s with "%s" neither passed nor failed',
    async (status, summary) => {
      const run = gate();
      await run.ok('Edit', edit);
      const ends = await background(run, 'yarn test');
      await ends(status, summary);
      const { reason } = await run.stop();
      expect(reason).toContain('you edited src/a.ts');
      expect(reason).not.toContain('`yarn test` failed');
    }
  );

  test("its end and its output are read as the run's own user", async () => {
    const read = vi.fn(ownFiles.read);
    const run = gate(undefined, { ...ownFiles, read });
    await run.ok('Edit', edit);
    const ends = await background(run, 'yarn test');
    await ends('completed', 'completed (exit code 0)', '12 passed, 0 failed');
    expect(await run.stop()).toEqual({});
    expect(read.mock.calls.map(([path]) => basename(path))).toEqual([
      'transcript.jsonl',
      'b1.output',
    ]);
  });

  test('code edited while a check ran is not checked by it', async () => {
    const run = gate();
    const ends = await background(run, 'yarn test');
    await run.ok('Edit', edit);
    await ends('completed', 'completed (exit code 0)');
    expect((await run.stop()).reason).toContain('you edited src/a.ts');
  });

  test('a background failure is made good by the check passing after it', async () => {
    const run = gate();
    await run.ok('Edit', edit);
    const ends = await background(run, 'yarn test');
    await ends('failed', 'failed with exit code 1');
    await run.ok('Bash', { command: 'yarn test' }, green);
    expect(await run.stop()).toEqual({});
  });

  test.each([
    'yarn test > out.log 2>&1 &',
    'yarn test | tee out.log & sleep 1',
    'cd x && yarn test & echo started',
    'yarn test |& tee out.log &',
  ])('a check the shell left running did not pass: %s', async command => {
    const { ok, stop } = gate();
    await ok('Edit', edit);
    await ok('Bash', { command }, { stdout: '[1] 4242' });
    expect((await stop()).reason).toContain('you edited src/a.ts');
  });

  test.each([
    'yarn test |& tee out.log',
    'sleep 1 & yarn test',
    'yarn build && yarn test &> out.log',
    'node server.js &\nyarn test',
    'yarn test && echo ok',
    'yarn test; sleep 1 & echo started',
  ])('a check the shell waited for counts: %s', async command => {
    const { ok, stop } = gate();
    await ok('Edit', edit);
    await ok('Bash', { command }, green);
    expect(await stop()).toEqual({});
  });

  const PASS = 'Looks good.\n\nVERDICT: PASS';

  test('a review passing code it never saw a check pass on is sent back MAX_ROUNDS times', async () => {
    const { g, ok, stop } = gate({ reviews: true });
    await ok('Read', edit);
    const said = [PASS, `Not verified: no docker here.\n\n${PASS}`];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const answer = said[round % said.length];
      const { reason } = await stop(answer);
      expect(reason).toContain(`round ${round + 1} of ${MAX_ROUNDS}`);
      expect(reason).toContain('your verdict is PASS but no test');
      expect(g.unbackedPass(answer)).toBe(true);
    }
    expect(await stop(PASS)).toEqual({});
    expect(g.unverified).toContain('your verdict is PASS but no test');
  });

  test('a review may pass once a check of its own passed, in the background too', async () => {
    const run = gate({ reviews: true });
    const ends = await background(run, 'yarn test');
    expect((await run.stop(PASS)).decision).toBe('block');
    await ends('completed', 'completed (exit code 0)');
    expect(await run.stop(PASS)).toEqual({});
    expect(run.g.unbackedPass(PASS)).toBe(false);
  });

  test("a review's last verdict is the one that counts, as the server reads it", async () => {
    const { g, stop } = gate({ reviews: true });
    const failed =
      'I first wrote:\nVERDICT: PASS\nbut it breaks.\n\n**VERDICT: FAIL**';
    expect(await stop(failed)).toEqual({});
    expect(g.unbackedPass(failed)).toBe(false);
    const passed = 'My last one was\nVERDICT: FAIL\n\n**VERDICT: PASS**';
    expect((await stop(passed)).decision).toBe('block');
  });

  test('a review keeps across a suspension what it is and what passed', async () => {
    const { g, ok, stop } = gate({ reviews: true });
    await stop(PASS);
    const again = gate(JSON.parse(JSON.stringify(g.state())));
    expect((await again.stop(PASS)).reason).toContain('round 2 of');
    await ok('Bash', { command: 'yarn test' }, green);
    const checked = gate(JSON.parse(JSON.stringify(g.state())));
    expect(await checked.stop(PASS)).toEqual({});
  });

  test('a run stopped from NotesGraph is not sent back', async () => {
    const { fail, stop } = gate();
    await fail('mcp__run__set_title', {}, 'Stop: the run is cancelled.');
    expect(await stop()).toEqual({});
  });

  test('mergeHooks keeps every set on a shared event', () => {
    const a = { Stop: [{ hooks: [async () => ({})] }] };
    const b = {
      Stop: [{ hooks: [async () => ({})] }],
      PreToolUse: [{ hooks: [async () => ({})] }],
    };
    const merged = mergeHooks(a, b, undefined);
    expect(merged.Stop).toHaveLength(2);
    expect(merged.PreToolUse).toHaveLength(1);
  });
});
