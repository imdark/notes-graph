import test from 'ava';

import type { SkillGapGroup } from '../../../models';
import { gapLimit, rankSkillGaps, SkillUsageService } from '../skill-usage';

/** The ledger and gap mining against a stub Models. */

const workspaceId = 'ws-1';

function makeService(job: any = {}, step: any = null) {
  const rows: any[] = [];
  let gapArgs: any[] | null = null;
  const groups: SkillGapGroup[] = [];
  const models: any = {
    registryJob: {
      get: async (ws: string, id: string) =>
        ws === workspaceId && id === 'job-1'
          ? {
              id: 'job-1',
              agentId: 'agent-1',
              agentName: 'Subtask (wf task)',
              model: 'claude-code',
              blockId: 'block-1',
              planStepId: null,
              ...job,
            }
          : null,
    },
    planRun: { findStepByJob: async () => step },
    agentSkillUse: {
      record: async (input: any) => {
        rows.push(input);
        return { id: `use-${rows.length}`, ...input };
      },
      gapGroups: async (...args: any[]) => {
        gapArgs = args;
        return groups;
      },
    },
  };
  return {
    service: new SkillUsageService(models),
    rows,
    groups,
    gapArgs: () => gapArgs,
  };
}

test('a Skill() call is recorded with the job’s dimensions and no args text', async t => {
  const { service, rows } = makeService();
  const { id } = await service.record(workspaceId, 'job-1', {
    skill: '/antislop',
    found: true,
    argsLen: 42,
    sessionId: 'sess-1',
    args: 'secret prompt text',
  });
  t.is(id, 'use-1');
  t.deepEqual(rows, [
    {
      workspaceId,
      skill: 'antislop',
      found: true,
      argsLen: 42,
      agentId: 'agent-1',
      agentName: 'Subtask (wf task)',
      role: null,
      category: 'claude-code',
      jobId: 'job-1',
      taskId: 'block-1',
      sessionId: 'sess-1',
    },
  ]);
  t.false(JSON.stringify(rows).includes('secret prompt text'));
});

test('a plan step’s call records the role it played', async t => {
  const { service, rows } = makeService(
    { planStepId: 'build' },
    { role: 'builder' }
  );
  await service.record(workspaceId, 'job-1', { skill: 'x', found: false });
  t.is(rows[0].role, 'builder');
  t.is(rows[0].argsLen, 0);
});

test('a call without a skill, a found flag or a sane length is refused', async t => {
  const { service, rows } = makeService();
  await t.throwsAsync(service.record(workspaceId, 'job-1', { found: true }), {
    message: /skill is required/,
  });
  await t.throwsAsync(service.record(workspaceId, 'job-1', { skill: 'x' }), {
    message: /found must be/,
  });
  await t.throwsAsync(
    service.record(workspaceId, 'job-1', {
      skill: 'x',
      found: true,
      argsLen: -1,
    }),
    { message: /argsLen/ }
  );
  t.is(rows.length, 0);
});

test('a call for another workspace’s job is not recorded', async t => {
  const { service, rows } = makeService();
  await t.throwsAsync(
    service.record('ws-2', 'job-1', { skill: 'x', found: true }),
    { message: /No job/ }
  );
  t.is(rows.length, 0);
});

const at = (iso: string) => new Date(iso);

test('gaps fold agents and kinds of run into one ranked entry per skill', t => {
  const gaps = rankSkillGaps([
    {
      skill: 'deploy-prod',
      agentName: 'Coder',
      category: 'claude-code',
      count: 2,
      lastSeenAt: at('2026-12-20T00:00:00Z'),
    },
    {
      skill: 'pdf',
      agentName: 'Researcher',
      category: 'research',
      count: 3,
      lastSeenAt: at('2026-12-21T00:00:00Z'),
    },
    {
      skill: 'deploy-prod',
      agentName: 'Subtask',
      category: 'claude-code',
      count: 3,
      lastSeenAt: at('2026-12-24T00:00:00Z'),
    },
    {
      skill: 'deploy-prod',
      agentName: 'Researcher',
      category: 'research',
      count: 1,
      lastSeenAt: at('2026-12-22T00:00:00Z'),
    },
  ]);
  t.deepEqual(gaps, [
    {
      skill: 'deploy-prod',
      count: 6,
      lastSeenAt: '2026-12-24T00:00:00.000Z',
      agents: [
        { agentName: 'Subtask', count: 3 },
        { agentName: 'Coder', count: 2 },
        { agentName: 'Researcher', count: 1 },
      ],
      categories: [
        { category: 'claude-code', count: 5 },
        { category: 'research', count: 1 },
      ],
    },
    {
      skill: 'pdf',
      count: 3,
      lastSeenAt: '2026-12-21T00:00:00.000Z',
      agents: [{ agentName: 'Researcher', count: 3 }],
      categories: [{ category: 'research', count: 3 }],
    },
  ]);
});

test('gaps tie on count go to the most recent, and the limit cuts the tail', t => {
  const group = (skill: string, iso: string): SkillGapGroup => ({
    skill,
    agentName: null,
    category: null,
    count: 1,
    lastSeenAt: at(iso),
  });
  const gaps = rankSkillGaps(
    [
      group('old', '2026-12-01T00:00:00Z'),
      group('new', '2026-12-10T00:00:00Z'),
      group('mid', '2026-12-05T00:00:00Z'),
    ],
    2
  );
  t.deepEqual(
    gaps.map(g => g.skill),
    ['new', 'mid']
  );
});

test('the gap query passes since on and caps the limit', async t => {
  const { service, groups, gapArgs } = makeService();
  groups.push({
    skill: 'a',
    agentName: null,
    category: null,
    count: 1,
    lastSeenAt: null,
  });
  const gaps = await service.gaps(workspaceId, {
    limit: '5',
    since: '2026-12-01',
  });
  t.deepEqual(gapArgs(), [workspaceId, new Date('2026-12-01')]);
  t.is(gaps.length, 1);
  t.is(gaps[0].lastSeenAt, null);
  t.is(gapLimit(undefined), 20);
  t.is(gapLimit('500'), 100);
  t.throws(() => gapLimit('0'), { message: /limit/ });
  await t.throwsAsync(service.gaps(workspaceId, { since: 'soon' }), {
    message: /since/,
  });
});
