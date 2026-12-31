import test from 'ava';

import { judgeContent, parseVerdict } from '../judge';
import { baselineKey, diffPages, MAX_EDITS, pageText } from '../page-diff';
import { MonitorService } from '../service';

/**
 * A page-change ("diff") check: the full page text is the baseline, a change
 * anywhere on the page is found, and an instructions gate decides whether
 * it is worth reporting, seeing only the diff.
 */

const SPEC = {
  url: 'https://example.com/changelog',
  extract: { type: 'diff' as const },
};

/** A page whose text runs well past the 500 characters a value keeps. */
const page = (version: string, date = '2026-12-29') =>
  [
    '<html><body><nav>Home · Docs · Pricing</nav>',
    `<p>Updated ${date}</p>`,
    ...Array.from(
      { length: 40 },
      (_, i) =>
        `<p>Paragraph ${i} of the changelog, with enough text to fill a line.</p>`
    ),
    `<h2>Latest release: ${version}</h2>`,
    ...Array.from({ length: 10 }, (_, i) => `<p>Footer line ${i}</p>`),
    '</body></html>',
  ].join('\n');

const monitorRow = (over: Record<string, unknown> = {}): any => ({
  id: 'm1',
  workspaceId: 'ws',
  createdBy: 'u1',
  name: 'Changelog',
  docId: 'doc',
  blockId: 'blk',
  kind: 'check',
  source: 'url',
  deviceKey: null,
  spec: SPEC,
  intervalMinutes: 60,
  condition: { type: 'change' },
  alerts: { inApp: true },
  enabled: true,
  nextRunAt: new Date(),
  lastRunAt: null,
  lastValue: 'Baseline taken',
  lastError: null,
  failureCount: 0,
  pendingJobId: null,
  reportedValue: null,
  baseline: null,
  ...over,
});

const withBaseline = (html: string, spec: any = SPEC) =>
  monitorRow({
    spec,
    baseline: {
      key: baselineKey(spec),
      text: pageText(html),
      at: '2026-12-29T00:00:00.000Z',
    },
  });

function setup(verdict = { matches: true, summary: 'A new release' }) {
  const writes: any[] = [];
  const readings: any[] = [];
  const updates: any[] = [];
  const alerts: any[] = [];
  const judged: { instructions: string; diff: string }[] = [];
  const models: any = {
    monitor: {
      get: async () => null,
      update: async (id: string, data: any) => updates.push({ id, ...data }),
      addReading: async (id: string, reading: any) =>
        readings.push({ id, ...reading }),
    },
    doc: { getMeta: async () => ({ title: 'Watch list' }) },
  };
  const writer: any = {
    updateBlock: async (...args: any[]) => writes.push(args),
  };
  const notifications: any = {
    createMonitorAlert: async (input: any) => alerts.push(input),
  };
  const ac: any = {
    user: () => ({
      workspace: () => ({ doc: () => ({ can: async () => true }) }),
    }),
  };
  const judge: any = {
    judge: async (input: { instructions: string; diff: string }) => {
      judged.push(input);
      return verdict;
    },
  };
  const service = new MonitorService(
    models,
    writer,
    notifications,
    ac,
    {} as any,
    { add: async () => {} } as any,
    undefined,
    undefined,
    undefined,
    judge
  );
  return { service, writes, readings, updates, alerts, judged };
}

test('a change at character 2,000 of the page is reported', async t => {
  const before = page('v1.0');
  t.true(pageText(before).indexOf('v1.0') > 2000);
  const { service, readings, alerts, updates } = setup();
  await service.checkPage(withBaseline(before), page('v1.1'));
  t.is(alerts.length, 1);
  t.true(readings[0].changed);
  t.true(readings[0].alerted);
  t.regex(readings[0].diff, /^-Latest release: v1\.0$/m);
  t.regex(readings[0].diff, /^\+Latest release: v1\.1$/m);
  // The new page is the next run's baseline.
  t.regex(updates.at(-1).baseline.text, /v1\.1/);
});

test('a changed date line is not reported when the instructions ask for new releases', async t => {
  const spec = {
    ...SPEC,
    extract: { type: 'diff' as const, instructions: 'Report new releases' },
  };
  const before = page('v1.0', '2026-12-29');
  const { service, readings, alerts, judged, writes } = setup({
    matches: false,
    summary: 'Only the "Updated" date changed',
  });
  await service.checkPage(
    withBaseline(before, spec),
    page('v1.0', '2026-12-30')
  );
  t.is(judged.length, 1);
  t.is(judged[0].instructions, 'Report new releases');
  // The model sees the diff, not the page.
  t.regex(judged[0].diff, /^\+Updated 2026-12-30$/m);
  t.notRegex(judged[0].diff, /Latest release/);
  t.is(alerts.length, 0);
  t.true(readings[0].changed);
  t.false(readings[0].alerted);
  // The block keeps saying what it said; only the time moves.
  t.true(writes[0][3].startsWith('Changelog: Baseline taken · checked '));
});

test('an unchanged page makes no model call', async t => {
  const spec = {
    ...SPEC,
    extract: { type: 'diff' as const, instructions: 'Report new releases' },
  };
  const html = page('v1.0');
  const { service, readings, alerts, judged } = setup();
  await service.checkPage(withBaseline(html, spec), html);
  t.is(judged.length, 0);
  t.is(alerts.length, 0);
  t.false(readings[0].changed);
});

test('the first run takes the baseline and reports nothing', async t => {
  const { service, readings, alerts, updates, judged, writes } = setup();
  await service.checkPage(monitorRow({ lastValue: null }), page('v1.0'));
  t.is(alerts.length + judged.length, 0);
  t.false(readings[0].changed);
  t.is(readings[0].diff, undefined);
  t.regex(writes[0][3], /^Changelog: Baseline taken \(\d+ lines\)/);
  t.like(updates.at(-1).baseline, { key: baselineKey(SPEC) });
  t.regex(updates.at(-1).baseline.text, /Latest release: v1\.0/);
});

test('changing the instructions starts a new baseline', async t => {
  const before = page('v1.0');
  const monitor = withBaseline(before);
  monitor.spec = {
    ...SPEC,
    extract: { type: 'diff', instructions: 'Report new releases' },
  };
  const { service, alerts, judged, updates, writes } = setup();
  await service.checkPage(monitor, page('v1.1'));
  t.is(alerts.length + judged.length, 0);
  t.regex(writes[0][3], /New baseline .*instructions changed/);
  t.is(updates.at(-1).baseline.key, baselineKey(monitor.spec));
});

test('a matching change puts the model’s summary in the block', async t => {
  const spec = {
    ...SPEC,
    extract: { type: 'diff' as const, instructions: 'Report new releases' },
  };
  const { service, alerts, writes } = setup({
    matches: true,
    summary: 'v1.1 released',
  });
  await service.checkPage(withBaseline(page('v1.0'), spec), page('v1.1'));
  t.is(alerts.length, 1);
  t.is(alerts[0].body.value, 'v1.1 released');
  t.true(writes[0][3].startsWith('Changelog: v1.1 released · checked '));
});

test('when the model can’t be asked, the change is still reported', async t => {
  const spec = {
    ...SPEC,
    extract: { type: 'diff' as const, instructions: 'Report new releases' },
  };
  const { service, alerts, readings } = setup();
  (service as any).judge = {
    judge: async () => {
      throw new Error('No copilot provider');
    },
  };
  await service.checkPage(withBaseline(page('v1.0'), spec), page('v1.1'));
  t.is(alerts.length, 1);
  t.regex(alerts[0].body.reason, /couldn't be checked: No copilot provider/);
  t.regex(readings[0].diff, /\+Latest release: v1\.1/);
});

test('a page changed past the edit limit is said so and re-baselined', async t => {
  const lines = (tag: string) =>
    Array.from({ length: MAX_EDITS }, (_, i) => `<p>${tag} ${i}</p>`).join('');
  const { service, alerts, readings, updates } = setup();
  await service.checkPage(withBaseline(lines('old')), lines('new'));
  t.is(alerts.length, 1);
  t.regex(alerts[0].body.reason, /too much to compare/);
  t.is(readings[0].diff, undefined);
  t.regex(updates.at(-1).baseline.text, /^new 0$/m);
});

test('page text keeps one line per block and drops scripts', t => {
  t.is(
    pageText(
      '<head><title>T</title></head><body><script>x()</script><h1>A&amp;B</h1><p>one <b>two</b></p><ul><li>x</li><li>y</li></ul></body>'
    ),
    'A&B\none two\nx\ny'
  );
  t.is(pageText('plain\r\n\r\n  text  '), 'plain\ntext');
});

test('a diff applied to the old text gives the new one', t => {
  // A seeded mix of kept, dropped, changed and added lines.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 50; round++) {
    const before = Array.from({ length: 30 }, (_, i) => `line ${i % 12}`);
    const after: string[] = [];
    for (const line of before) {
      const r = rand();
      if (r < 0.1) continue;
      after.push(r < 0.2 ? `${line} edited` : line);
      if (rand() < 0.1) after.push(`new ${round}`);
    }
    const change = diffPages(before.join('\n'), after.join('\n'));
    if (change.kind !== 'changed') {
      t.is(change.kind, 'same');
      continue;
    }
    // Rebuild both sides from the hunks plus the untouched lines between.
    const out: string[] = [];
    let i = 0;
    for (const hunk of change.diff.split(/^(?=@@)/m)) {
      const lines = hunk.split('\n').filter(Boolean);
      const head = lines[0];
      const body = lines.slice(1);
      const start = Number(/^@@ -(\d+)/.exec(head)![1]);
      const from = body.some(l => l[0] !== '+') ? start - 1 : start;
      out.push(...before.slice(i, from));
      i = from;
      for (const l of body) {
        if (l[0] !== '-') out.push(l.slice(1));
        if (l[0] !== '+') i++;
      }
    }
    out.push(...before.slice(i));
    t.deepEqual(out, after);
  }
});

test('the model is shown the instructions and the diff, and must say yes or no', t => {
  const content = judgeContent({
    instructions: 'a new release',
    url: 'https://x',
    diff: '+v2',
  });
  t.regex(content, /Report a change when: a new release/);
  t.regex(content, /\+v2$/);
  t.deepEqual(parseVerdict({ matches: false, summary: ' a\n b ' }), {
    matches: false,
    summary: 'a b',
  });
  t.throws(() => parseVerdict({ summary: 'x' }), { message: /yes or no/ });
});

test('validate allows a page-change check only on a URL', t => {
  const { service } = setup();
  const base = { kind: 'check', intervalMinutes: 60 };
  t.notThrows(() => service.validate({ ...base, source: 'url', spec: SPEC }));
  t.throws(
    () =>
      service.validate({
        ...base,
        source: 'command',
        deviceKey: 'mac',
        spec: { command: 'cat x', extract: { type: 'diff' } },
      }),
    { message: /needs a URL/ }
  );
});
