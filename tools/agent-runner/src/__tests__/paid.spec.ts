import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { type AutomationTool, NotesGraphApi } from '../api';
import { runTool } from '../automation';
import { estimateLine, paidGate } from '../paid';
import type { RunContext } from '../run-tools';
import { FakeNotesGraph, until } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;
let ctx: RunContext;
let lines: string[];

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'paid-'));
  lines = [];
  ctx = {
    api: new NotesGraphApi(ng.url, 'pat'),
    workspaceId: 'ws-1',
    jobId: 'j1',
    pollMs: 5,
  };
});

afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const tool = (over: Partial<AutomationTool> = {}): AutomationTool => ({
  name: 'hosted',
  description: 'costs money',
  run: 'echo "$PAID_APPROVED" >> {job_dir}/ran.txt',
  params: { language: { description: 'l' } },
  paid: { usdPerMin: 0.2 / 60, minutes: 'echo 30' },
  ...over,
});

/** A run: its calls share one gate. */
const run = () => {
  const gate = paidGate(ctx, line => lines.push(line));
  return (spec = tool(), args: Record<string, string> = {}) =>
    runTool(
      spec,
      args,
      { job_dir: root },
      { cwd: root, env: { PATH: process.env.PATH } },
      line => lines.push(line),
      gate
    );
};

const ran = () => readFile(join(root, 'ran.txt'), 'utf8').catch(() => '');

test('the first paid call asks with the estimate; after a yes the rest run', async () => {
  const call = run();
  const first = call(tool(), { language: 'en' });
  await until(() => ng.questions.length === 1);
  expect(await ran()).toBe('');
  expect(ng.questions[0]).toMatchObject({
    kind: 'permission',
    text: 'Allow mcp__automation__hosted?',
  });
  const detail = JSON.parse(ng.questions[0].detail!);
  expect(detail.language).toBe('en');
  expect(detail.description).toContain('about $0.10 (30.0 min at $0.20/hour)');

  ng.answer(0, { allowed: true });
  expect((await first).ok).toBe(true);
  expect((await call()).ok).toBe(true);
  expect(ng.questions).toHaveLength(1);
  expect(await ran()).toBe('1\n1\n');
  expect(ng.decisions).toHaveLength(1);
  expect(ng.decisions[0].decision).toBe(
    'Use the paid tool hosted: about $0.10 (30.0 min at $0.20/hour)'
  );
  // The agent's next row is numbered after this one.
  expect(ctx.decisions).toBe(1);
});

test('a yes given while the run was suspended counts, and is logged', async () => {
  ctx.granted = { name: 'mcp__automation__hosted', input: {} };
  const call = run();
  expect((await call()).ok).toBe(true);
  expect((await call()).ok).toBe(true);
  expect(ng.questions).toHaveLength(0);
  expect(ng.decisions).toHaveLength(1);
  expect(ctx.granted).toBeNull();
});

test('a tool approved before a suspension is not asked about after it', async () => {
  ctx.paidApproved = new Set(['hosted']);
  expect((await run()()).ok).toBe(true);
  expect(ng.questions).toHaveLength(0);
});

test('a no is logged and nothing runs; a later call asks again', async () => {
  const call = run();
  const first = call();
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: false, answer: 'use the local one' });
  const { ok, text } = await first;
  expect(ok).toBe(false);
  expect(text).toMatch(/denied.*They said: use the local one/);
  expect(await ran()).toBe('');
  expect(ng.decisions[0].decision).toMatch(/^Do not use the paid tool hosted/);

  const again = call();
  await until(() => ng.questions.length === 2);
  ng.answer(1, { allowed: true });
  expect((await again).ok).toBe(true);
});

test('calls made at once are asked about once', async () => {
  const call = run();
  const both = Promise.all([call(), call()]);
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: true });
  expect((await both).map(r => r.ok)).toEqual([true, true]);
  expect(ng.questions).toHaveLength(1);
  expect(ng.decisions).toHaveLength(1);
});

test('each paid tool is asked about on its own', async () => {
  const call = run();
  const one = call();
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: true });
  await one;
  const two = call(tool({ name: 'other' }));
  await until(() => ng.questions.length === 2);
  expect(ng.questions[1].text).toBe('Allow mcp__automation__other?');
  ng.answer(1, { allowed: true });
  await two;
});

test('a call that bills nothing runs unasked, and is no yes for the next', async () => {
  const call = run();
  const free = tool({ paid: { usdPerMin: 1, minutes: 'echo 0.0000' } });
  expect((await call(free)).ok).toBe(true);
  expect(ng.questions).toHaveLength(0);
  const next = call();
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: true });
  await next;
});

test('a paid call made while a free one is counted still asks', async () => {
  const call = run();
  const free = call(tool({ paid: { usdPerMin: 1, minutes: 'echo 0' } }));
  const paid = call();
  expect((await free).ok).toBe(true);
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: false });
  expect((await paid).ok).toBe(false);
  expect(await ran()).toBe('1\n');
});

test('no estimate, no call: the person is not asked', async () => {
  const call = run();
  for (const minutes of ['echo no key >&2; exit 1', 'echo soon', 'true']) {
    const { ok, text } = await call(tool({ paid: { usdPerMin: 1, minutes } }));
    expect(ok).toBe(false);
    expect(text).toMatch(/could not work out what hosted would cost/);
  }
  expect(ng.questions).toHaveLength(0);
  expect(await ran()).toBe('');
});

test('a stopped run ends the wait without spending', async () => {
  const first = run()();
  await until(() => ng.questions.length === 1);
  ng.status = 'cancelled';
  const { ok, text } = await first;
  expect(ok).toBe(false);
  expect(text).toMatch(/^Stop:/);
  expect(await ran()).toBe('');
});

test('a decision that cannot be logged does not lose the yes', async () => {
  ctx.api.logDecision = () => Promise.reject(new Error('boom'));
  const first = run()();
  await until(() => ng.questions.length === 1);
  ng.answer(0, { allowed: true });
  expect((await first).ok).toBe(true);
  expect(lines.some(l => /Could not log.*boom/.test(l))).toBe(true);
});

test('a yes that arrives once the job is claimed again spends nothing', async () => {
  const first = run()();
  await until(() => ng.questions.length === 1);
  ng.claimLost = true;
  ng.answer(0, { allowed: true });
  const { ok, text } = await first;
  expect(ok).toBe(false);
  expect(text).toMatch(/^Stop:/);
  expect(await ran()).toBe('');
});

test('without a gate a paid tool does not run; a free one is untouched', async () => {
  const shell = { cwd: root, env: { PATH: process.env.PATH } };
  const values = { job_dir: root };
  const refused = await runTool(tool(), {}, values, shell, () => {});
  expect(refused.ok).toBe(false);
  expect(await ran()).toBe('');
  const free = await run()(tool({ paid: undefined }));
  expect(free.ok).toBe(true);
  expect(ng.questions).toHaveLength(0);
});

test('a price too small to round is still a price', () => {
  expect(estimateLine(0.5, 0.2 / 60)).toBe(
    'under $0.01 (0.5 min at $0.20/hour)'
  );
});
