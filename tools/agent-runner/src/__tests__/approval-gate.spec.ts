import type { HookInput } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { type Approval, ApprovalGate } from '../approval-gate';

const RENDER = 'mcp__automation__render';

function gated(before?: Approval[]) {
  const gate = new ApprovalGate([{ tool: RENDER, answer: 'Approve' }], before);
  const refusal = async (
    input: Record<string, unknown> = {},
    tool = RENDER
  ) => {
    const event = {
      session_id: 's',
      transcript_path: '/tmp/t.jsonl',
      cwd: '/tmp',
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      tool_input: input,
      tool_use_id: 'x',
    } as HookInput;
    const out = (await gate.hooks()!.PreToolUse![0].hooks[0](event, 'x', {
      signal: new AbortController().signal,
    })) as {
      hookSpecificOutput?: {
        permissionDecision?: string;
        permissionDecisionReason?: string;
      };
    };
    return out.hookSpecificOutput?.permissionDecision === 'deny'
      ? out.hookSpecificOutput.permissionDecisionReason
      : undefined;
  };
  /** Put a question to `to` and answer it, as ask_user does. */
  const ask = (answer: string | null, to?: string) => {
    const about = gate.asking(['Approve (Recommended)', 'Revise'], to);
    gate.answered(answer, about?.approves, to);
    return about;
  };
  return { gate, refusal, ask };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('approval gate', () => {
  test('refuses the gated tool and says which option opens it', async () => {
    const { refusal } = gated();
    const reason = await refusal();
    expect(reason).toContain('mcp__run__ask_user');
    expect(reason).toContain('"Approve"');
  });

  test('leaves other tools alone', async () => {
    const { refusal } = gated();
    expect(await refusal({}, 'mcp__automation__transcribe')).toBeUndefined();
  });

  test.each(['Approve', 'approve', ' Approve. ', 'Approve (Recommended)'])(
    'opens the refused call on %j, once',
    async answer => {
      const { refusal, ask } = gated();
      await refusal();
      ask(answer);
      expect(await refusal()).toBeUndefined();
      expect(await refusal()).toBeDefined();
    }
  );

  test('a call with other arguments asks again, and leaves the yes unspent', async () => {
    const { refusal, ask } = gated();
    await refusal({ preview: '1', profile: 'shorts' });
    ask('Approve');
    expect(await refusal({ profile: 'shorts' })).toBeDefined();
    // The same input, its keys in another order.
    expect(await refusal({ profile: 'shorts', preview: '1' })).toBeUndefined();
  });

  test('the question shows the call its yes opens', async () => {
    const { refusal, ask } = gated();
    await refusal({ profile: 'shorts' });
    const detail = ask('Approve')!.detail;
    expect(detail).toContain(RENDER);
    expect(detail).toContain('"profile": "shorts"');
  });

  test('a yes is for the call shown, not one refused while it was open', async () => {
    const { gate, refusal } = gated();
    await refusal({ n: 1 });
    const about = gate.asking(['Approve'])!;
    await refusal({ n: 2 });
    gate.answered('Approve', about.approves);
    expect(await refusal({ n: 2 })).toBeDefined();
    expect(await refusal({ n: 1 })).toBeUndefined();
  });

  test('a yes given before any call was refused opens nothing', async () => {
    const { refusal, ask } = gated();
    expect(ask('Approve')).toBeNull();
    expect(await refusal()).toBeDefined();
  });

  test('a question without the approving option is not about the call', async () => {
    const { gate, refusal } = gated();
    await refusal();
    expect(gate.asking(['Blue', 'Red'])).toBeNull();
  });

  test("another gate's approving answer does not open the call", async () => {
    const gate = new ApprovalGate([
      { tool: RENDER, answer: 'Approve' },
      { tool: 'publish', answer: 'Ship it' },
    ]);
    const publish = () =>
      gate.hooks()!.PreToolUse![0].hooks[0](
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'publish',
          tool_input: {},
        } as HookInput,
        'x',
        { signal: new AbortController().signal }
      );
    await publish();
    const about = gate.asking(['Ship it', 'Approve'])!;
    gate.answered('Approve', about.approves);
    expect(await publish()).toHaveProperty('hookSpecificOutput');
    gate.answered('Ship it', about.approves);
    expect(await publish()).toEqual({});
  });

  test('a yes lapses after 10 minutes', async () => {
    vi.useFakeTimers();
    const { refusal, ask } = gated();
    await refusal();
    ask('Approve');
    vi.advanceTimersByTime(10 * 60_000 - 1);
    const late = gated();
    await late.refusal();
    late.ask('Approve');
    expect(await refusal()).toBeUndefined();
    vi.advanceTimersByTime(10 * 60_000);
    expect(await late.refusal()).toBeDefined();
  });

  test('bare answers kept by an older runner open nothing', async () => {
    const { refusal } = gated(['approve'] as unknown as Approval[]);
    expect(await refusal()).toBeDefined();
  });

  test.each([
    'Change something',
    "Don't approve",
    'Approve the first half only',
    '',
    null,
  ])('stays shut on %j', async answer => {
    const { refusal, ask } = gated();
    await refusal();
    ask(answer);
    expect(await refusal()).toBeDefined();
  });

  test('another role of a plan cannot approve for the person', async () => {
    const { gate, refusal, ask } = gated();
    await refusal();
    const about = gate.asking(['Approve'])!;
    expect(ask('Approve', 'planner')).toBeNull();
    gate.answered('Approve', about.approves, 'planner');
    expect(await refusal()).toBeDefined();
    ask('Approve', 'user');
    expect(await refusal()).toBeUndefined();
  });

  test('a profile without gates adds no hook', () => {
    expect(new ApprovalGate([]).hooks()).toEqual({});
  });
});
