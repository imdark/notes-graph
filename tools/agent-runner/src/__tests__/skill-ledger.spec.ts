import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, test } from 'vitest';

import { skillFound, SkillLedger, type SkillUse } from '../skill-ledger';

const msg = (value: object) => value as unknown as SDKMessage;
const call = (id: string, input: unknown, parent: string | null = null) =>
  msg({
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { content: [{ type: 'tool_use', id, name: 'Skill', input }] },
  });
const result = (id: string, content: unknown, isError = false) =>
  msg({
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: id, content, is_error: isError },
      ],
    },
  });

function ledger() {
  const sent: SkillUse[] = [];
  const warned: string[] = [];
  const l = new SkillLedger(
    async use => {
      sent.push(use);
    },
    line => warned.push(line)
  );
  return { l, sent, warned };
}

describe('skillFound', () => {
  const listed = new Set(['notesgraph-skills:antislop']);

  test('a call that succeeded found its skill', () => {
    expect(skillFound('anything', false, '', null)).toBe(true);
  });

  test('a failed call found its skill only if the session lists it', () => {
    expect(
      skillFound('notesgraph-skills:antislop', true, 'denied', listed)
    ).toBe(true);
    expect(skillFound('deploy-prod', true, 'denied', listed)).toBe(false);
  });

  test('without a list, the error has to say the skill is unknown', () => {
    expect(skillFound('x', true, 'Unknown skill: x', null)).toBe(false);
    expect(skillFound('x', true, 'Permission denied', null)).toBe(true);
  });
});

describe('SkillLedger', () => {
  test('a subagent’s call counts too, with the main session', async () => {
    const { l, sent } = ledger();
    l.feed(
      msg({ type: 'system', subtype: 'init', session_id: 's1', skills: [] })
    );
    l.feed(call('t1', { skill: '/pdf', args: 'abc' }, 'task-1'));
    l.feed(result('t1', [{ type: 'text', text: 'Unknown skill: pdf' }], true));
    await l.flush();
    expect(sent).toEqual([
      { skill: 'pdf', found: false, argsLen: 3, sessionId: 's1' },
    ]);
  });

  test('other tools, calls with no skill, and results with no call are left out', async () => {
    const { l, sent } = ledger();
    l.feed(
      msg({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: {} }],
        },
      })
    );
    l.feed(result('b1', 'ok'));
    l.feed(call('t1', {}));
    l.feed(result('t1', 'x', true));
    l.feed(result('nope', 'x'));
    await l.flush();
    expect(sent).toEqual([]);
  });

  test('a write that throws or rejects is logged, and the next still goes', async () => {
    const warned: string[] = [];
    let calls = 0;
    const l = new SkillLedger(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error('down');
      },
      line => warned.push(line)
    );
    l.feed(call('t1', { skill: 'a' }));
    l.feed(result('t1', 'ok'));
    l.feed(call('t2', { skill: 'b' }));
    l.feed(result('t2', 'ok'));
    await l.flush();
    expect(calls).toBe(2);
    expect(warned).toEqual([expect.stringMatching(/couldn't record a .*down/)]);
  });

  test('a malformed message never throws out of feed', () => {
    const { l } = ledger();
    expect(() => l.feed(null as unknown as SDKMessage)).not.toThrow();
  });
});
