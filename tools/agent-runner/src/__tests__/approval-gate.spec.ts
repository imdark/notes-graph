import type { HookInput } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'vitest';

import { ApprovalGate } from '../approval-gate';

const RENDER = 'mcp__automation__render';

function gated() {
  const gate = new ApprovalGate([{ tool: RENDER, answer: 'Approve' }]);
  const refusal = async (tool = RENDER) => {
    const input = {
      session_id: 's',
      transcript_path: '/tmp/t.jsonl',
      cwd: '/tmp',
      hook_event_name: 'PreToolUse',
      tool_name: tool,
      tool_input: {},
      tool_use_id: 'x',
    } as HookInput;
    const out = (await gate.hooks()!.PreToolUse![0].hooks[0](input, 'x', {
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
  return { gate, refusal };
}

describe('approval gate', () => {
  test('refuses the gated tool and says which option opens it', async () => {
    const { refusal } = gated();
    const reason = await refusal();
    expect(reason).toContain('mcp__run__ask_user');
    expect(reason).toContain('"Approve"');
  });

  test('leaves other tools alone', async () => {
    const { refusal } = gated();
    expect(await refusal('mcp__automation__transcribe')).toBeUndefined();
  });

  test.each(['Approve', 'approve', ' Approve. ', 'Approve (Recommended)'])(
    'opens on %j, for the rest of the run',
    async answer => {
      const { gate, refusal } = gated();
      gate.answered(answer);
      expect(await refusal()).toBeUndefined();
      gate.answered('Revise');
      expect(await refusal()).toBeUndefined();
    }
  );

  test.each([
    'Change something',
    "Don't approve",
    'Approve the first half only',
    '',
    null,
  ])('stays shut on %j', async answer => {
    const { gate, refusal } = gated();
    gate.answered(answer);
    expect(await refusal()).toBeDefined();
  });

  test('another role of a plan cannot approve for the person', async () => {
    const { gate, refusal } = gated();
    gate.answered('Approve', 'planner');
    expect(await refusal()).toBeDefined();
    gate.answered('Approve', 'user');
    expect(await refusal()).toBeUndefined();
  });

  test('a profile without gates adds no hook', () => {
    expect(new ApprovalGate([]).hooks()).toEqual({});
  });
});
