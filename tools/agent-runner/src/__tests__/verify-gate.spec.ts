import type { HookCallback, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'vitest';

import {
  checksIn,
  type GateOptions,
  isCheckCommand,
  isCodeFile,
  MAX_SEND_BACKS,
  mergeHooks,
  VerifyGate,
} from '../verify-gate';

const cwd = '/work/repo';
const base = { session_id: 's', transcript_path: '/tmp/t.jsonl', cwd };

function gate(options: GateOptions = {}) {
  const g = new VerifyGate(cwd, options);
  const hooks = g.hooks()!;
  const call = (cb: HookCallback, input: HookInput) =>
    cb(input, undefined, { signal: new AbortController().signal });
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
  const fail = (
    tool: string,
    input: unknown,
    error = 'Exit code 1',
    sub = false
  ) =>
    call(hooks.PostToolUseFailure![0].hooks[0], {
      ...base,
      ...(sub ? { agent_id: 'a1' } : {}),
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
  return { g, ok, fail, stop };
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
    expect(isCodeFile('/work/repo/src/a.ts', cwd)).toBe(true);
    expect(isCodeFile('src/a.ts', cwd)).toBe(true);
    expect(isCodeFile('/work/repo/README.md', cwd)).toBe(false);
    expect(isCodeFile('/tmp/scratch.ts', cwd)).toBe(false);
  });

  test('a run that stops without editing code is let through', async () => {
    const { ok, stop } = gate();
    await ok('Read', { file_path: '/work/repo/src/a.ts' });
    await ok('Edit', { file_path: '/work/repo/notes.md' });
    expect(await stop()).toEqual({});
  });

  test('a command that only names a check is not a run of it', () => {
    for (const command of [
      'rg vitest src',
      'cat vitest.config.ts',
      'npm install vitest',
      'npx vitest --version',
      'pkill -f vitest',
      'git commit -m "run vitest and tsc"',
      "cat > notes.txt <<'EOF'\nnpx vitest run\nEOF",
    ]) {
      expect(checksIn(command), command).toEqual([]);
    }
    expect(checksIn('cd app && npx vitest run | tail -5')).toEqual(['vitest']);
    expect(checksIn('bash -lc "yarn run test"')).toEqual(['yarn test']);
    expect(checksIn('python -m pytest -q; npx tsc')).toEqual(['pytest', 'tsc']);
  });

  test('code edited with no passing check since is sent back up to the cap, then marked unverified', async () => {
    const said: string[] = [];
    const { g, ok, stop } = gate({ say: line => said.push(line) });
    await ok(
      'Bash',
      { command: 'npx vitest run' },
      { stdout: 'Tests 3 passed' }
    );
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    const first = await stop();
    expect(first.decision).toBe('block');
    expect(first.reason).toContain('src/a.ts');
    for (let round = 2; round <= MAX_SEND_BACKS; round++) {
      expect((await stop()).decision).toBe('block');
      expect(g.unverified).toBeNull();
    }
    expect(await stop()).toEqual({});
    expect(g.unverified).toContain('src/a.ts');
    expect(said).toHaveLength(MAX_SEND_BACKS);
    expect(said[0]).toContain(`Sent back to work (1 of ${MAX_SEND_BACKS})`);
  });

  test('a red test run stays open when another check passes', async () => {
    const { fail, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await fail('Bash', { command: 'npx vitest run' });
    await ok('Bash', { command: 'npx tsc --noEmit' }, { stdout: '' });
    const out = await stop();
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('vitest failed the last time you ran it');
    await ok('Bash', { command: 'npx vitest run' }, { stdout: '3 passed' });
    expect(await stop()).toEqual({});
  });

  test("a helper's red test run counts", async () => {
    const { fail, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' }, '', true);
    await ok('Bash', { command: 'npx tsc' }, { stdout: '' }, true);
    await fail('Bash', { command: 'npx vitest run' }, 'Exit code 1', true);
    expect((await stop()).reason).toContain('vitest failed');
  });

  test('a check that is not installed is not a red one', async () => {
    const { fail, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await fail('Bash', { command: 'pytest' }, 'pytest: command not found');
    await ok('Bash', { command: 'npx vitest run' }, { stdout: '3 passed' });
    expect(await stop()).toEqual({});
  });

  test('a check started in the background counts once its result is read', async () => {
    const run = { command: 'npx vitest run' };
    const started = { stdout: '', stderr: '', backgroundTaskId: 'bg7' };
    const read = { file_path: '/tmp/tasks/bg7.output' };

    const green = gate();
    await green.ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await green.ok('Bash', run, started);
    expect((await green.stop()).decision).toBe('block');
    await green.ok('Read', read, 'RUN  v3');
    expect((await green.stop()).decision).toBe('block');
    await green.ok('Read', read, 'Tests  12 passed (12)');
    expect(await green.stop()).toEqual({});

    const red = gate();
    await red.ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await red.ok('Bash', run, started);
    await red.ok('Read', read, 'Tests  1 failed | 11 passed (12)');
    expect((await red.stop()).reason).toContain('vitest failed');

    const stale = gate();
    await stale.ok('Bash', run, started);
    await stale.ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await stale.ok('Read', read, 'Tests  12 passed (12)');
    expect((await stale.stop()).decision).toBe('block');
  });

  describe('a review of code', () => {
    const PASS = 'Looks right.\n\nVERDICT: PASS';

    test('cannot pass it with no check run', async () => {
      const { g, stop } = gate({ reviews: true });
      for (let round = 1; round <= MAX_SEND_BACKS; round++) {
        expect((await stop(PASS)).reason).toContain('your verdict is PASS');
      }
      expect(await stop(PASS)).toEqual({});
      expect(g.unbackedPass).toBe(true);
    });

    test('cannot pass it over a red check', async () => {
      const { fail, ok, stop } = gate({ reviews: true });
      await ok('Bash', { command: 'npx tsc' }, { stdout: '' });
      await fail('Bash', { command: 'yarn test' });
      expect((await stop(PASS)).reason).toContain('yarn test failed');
    });

    test('passes it on a green check, and may fail it on a red one', async () => {
      const green = gate({ reviews: true });
      await green.ok('Bash', { command: 'yarn test' }, { stdout: '9 passed' });
      expect(await green.stop(PASS)).toEqual({});
      expect(green.g.unbackedPass).toBe(false);

      const red = gate({ reviews: true });
      await red.ok(
        'Bash',
        { command: 'yarn test | tail' },
        { stdout: '1 failed' }
      );
      expect(await red.stop('Broken.\n\nVERDICT: FAIL')).toEqual({});
      expect(red.g.unverified).toBeNull();
    });

    test('that ends with something left running is still judged', async () => {
      const { g, stop } = gate({ reviews: true });
      const left = { background_tasks: [{ id: 'b1', status: 'running' }] };
      expect(await stop(PASS, left)).toEqual({});
      expect(g.unbackedPass).toBe(true);
    });
  });

  test('open gaps keep a run going, on the same count', async () => {
    let missing: string | null = '#1 has no line in the gap ledger';
    const { g, stop } = gate({ gaps: () => missing });
    expect((await stop()).reason).toContain('#1 has no line');
    missing = null;
    expect(await stop()).toEqual({});
    expect(g.unverified).toBeNull();
    missing = '#2 has no line in the gap ledger';
    for (let round = 2; round <= MAX_SEND_BACKS; round++) {
      expect((await stop()).decision).toBe('block');
    }
    expect(await stop()).toEqual({});
    expect(g.unverified).toContain('#2');
  });

  test('a suspended run goes on with its rounds and red checks', async () => {
    const first = gate({ reviews: true });
    await first.fail('Bash', { command: 'yarn test' });
    await first.ok('Edit', { file_path: '/work/repo/src/a.ts' });
    await first.stop();
    const before = JSON.parse(JSON.stringify(first.g.state()));

    const next = gate({ before });
    await next.ok('Bash', { command: 'npx tsc' }, { stdout: '' });
    expect((await next.stop()).reason).toContain('yarn test failed');
    expect(next.g.state()).toMatchObject({ sentBack: 2, reviews: true });
  });

  test('reads the state a run saved before rounds were counted', async () => {
    const { g, stop } = gate({
      before: {
        editedSinceCheck: 'src/a.ts',
        lastFailure: null,
        sentBack: true,
      },
    });
    expect((await stop()).decision).toBe('block');
    expect(g.state().sentBack).toBe(2);
  });

  test('a run writing its answer past the turn limit is not sent back', async () => {
    const { g, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    g.endRounds();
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

  test('saying "not verified" ends a failed write, not a loop', async () => {
    const answer = "Built it. Not verified: there's no docker here.";
    const write = gate();
    await write.fail('mcp__notesgraph__update_block', {}, 'HTTP 500');
    expect(await write.stop(answer)).toEqual({});
    expect(write.g.unverified).toContain('update_block');

    const code = gate();
    await code.ok('Edit', { file_path: '/work/repo/src/a.ts' });
    expect((await code.stop(answer)).decision).toBe('block');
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
