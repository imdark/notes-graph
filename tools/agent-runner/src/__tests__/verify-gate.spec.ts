import type { HookCallback, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'vitest';

import {
  isCheckCommand,
  isCodeFile,
  mergeHooks,
  VerifyGate,
} from '../verify-gate';

const cwd = '/work/repo';
const base = { session_id: 's', transcript_path: '/tmp/t.jsonl', cwd };

function gate() {
  const g = new VerifyGate(cwd);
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

  test('code edited with no passing check since is sent back once, then marked unverified', async () => {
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

  test('an honest "not verified" answer is not sent back', async () => {
    const { g, ok, stop } = gate();
    await ok('Edit', { file_path: '/work/repo/src/a.ts' });
    expect(
      await stop("Built it. Not verified: there's no docker here.")
    ).toEqual({});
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
