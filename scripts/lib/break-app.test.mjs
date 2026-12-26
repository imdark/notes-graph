// node --test scripts/lib/break-app.test.mjs
// The bookkeeping of scripts/break-app.sh (attacks, attempts, checks, tally)
// on a copy of the script in a temp tree, with a run folder made by hand:
// nothing here needs Chrome or the app.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function tree() {
  const root = mkdtempSync(join(tmpdir(), 'break-app-'));
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  copyFileSync(join(here, '../break-app.sh'), join(root, 'scripts/break-app.sh'));
  copyFileSync(join(here, 'break-tally.mjs'), join(root, 'scripts/lib/break-tally.mjs'));
  const run = join(root, '.verify/breaks/20261222-101500-test');
  mkdirSync(join(run, 'attacks'), { recursive: true });
  writeFileSync(join(root, '.verify/breaks/current'), run + '\n');
  writeFileSync(join(run, 'marker'), 'brk-20261222-101500\n');
  writeFileSync(join(run, 'tabs.tsv'), '1\tT1\n');
  writeFileSync(join(run, 'chrome.ws'), 'ws://127.0.0.1:1/devtools/browser/x\n');
  writeFileSync(join(run, 'guarantees.tsv'), '# time\tattack\tattempt\tguarantee\tresult\tevidence\n');
  // What verify-app.sh launch leaves: enough for load_state, no Chrome behind it.
  writeFileSync(join(root, '.verify/state.env'), 'PORT=8090\nCDP_PORT=9340\nAPP=@notesgraph/web\nAPI_TARGET=\n');
  writeFileSync(join(root, '.verify/chrome.ws'), 'ws://127.0.0.1:1/devtools/browser/x\n');
  const sh = (...args) => {
    const r = spawnSync('bash', [join(root, 'scripts/break-app.sh'), ...args], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return { root, run, sh };
}

test('attacks count attempts, checks land in guarantees.tsv, and tally counts held N of M', () => {
  const { run, sh } = tree();
  assert.match(sh('check', 'no_lost_text', 'held', 'x').err, /no attack begun/);
  assert.match(sh('attack', 'A1').err, /a new attack needs its hypothesis/);

  assert.match(sh('attack', 'A1', 'If tab 2 types while tab 1 types, both lines survive').out, /attack A1 attempt 1/);
  assert.equal(sh('check', 'no_lost_text', 'held', 'both tabs show brk-x 1\tand 2').code, 0);
  assert.match(sh('attack', 'A1').out, /attack A1 attempt 2/, 'the same id again is its next attempt');
  sh('check', 'no_lost_text', 'broke', 'tab 2 lacks brk-x 2');
  assert.match(sh('check', 'no_lost_text', 'passed', 'x').err, /held, broke, unexercised or could-not-run/);
  assert.match(sh('check', 'no lost text', 'held', 'x').err, /letters, digits and _ only/);

  const rows = readFileSync(join(run, 'guarantees.tsv'), 'utf8').trim().split('\n').slice(1);
  assert.deepEqual(
    rows.map(r => r.split('\t').slice(1)),
    [
      ['A1', '1', 'no_lost_text', 'held', 'both tabs show brk-x 1 and 2'],
      ['A1', '2', 'no_lost_text', 'broke', 'tab 2 lacks brk-x 2'],
    ],
    'a tab in the evidence cannot shift the columns'
  );
  assert.match(sh('tally').out, /\| no_lost_text \| held 1 of 2 \| held 1 of 2 \|/);

  const log = readFileSync(join(run, 'attacks/A1/log.txt'), 'utf8');
  assert.match(log, /attempt 1: attempt 1 begins: If tab 2 types/);
  assert.match(log, /attempt 2: check no_lost_text: broke \(tab 2 lacks brk-x 2\)/);
  assert.equal(readFileSync(join(run, 'attacks/A1/hypothesis.md'), 'utf8').trim(), 'If tab 2 types while tab 1 types, both lines survive');
});

test('marker and log need a run; a tab that is not in the run is refused before any CDP call', () => {
  const { root, sh } = tree();
  assert.equal(sh('marker').out.trim(), 'brk-20261222-101500');
  assert.equal(sh('log', 'before any attack').code, 0);
  assert.match(readFileSync(join(root, '.verify/breaks/20261222-101500-test/log.txt'), 'utf8'), /before any attack/);
  assert.match(sh('tab', 'eval', '2', '1').err, /no tab 2 in this run/);
  assert.match(sh('tab', 'eval', 'two', '1').err, /a tab is a number/);
  assert.match(sh('tab', 'close', '1').err, /tab 1 is verify-app.sh's page/);

  writeFileSync(join(root, '.verify/breaks/current'), join(root, '.verify/breaks/gone') + '\n');
  assert.match(sh('marker').err, /the run folder .* is gone/);
});

// Stand-ins for the CDP scripts: each records its call, and `tabs` answers
// with the page targets given.
function stubCdp(root, pages) {
  const calls = join(root, 'calls.txt');
  writeFileSync(calls, '');
  writeFileSync(join(root, 'pages.json'), JSON.stringify(pages.map(targetId => ({ targetId, url: 'http://localhost:8090/' }))));
  for (const name of ['break-cdp', 'cdp-eval', 'cdp-type', 'cdp-shot']) {
    writeFileSync(
      join(root, `scripts/lib/${name}.mjs`),
      `import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(calls)}, ['${name}', ...process.argv.slice(2), process.env.CDP_TARGET ?? ''].join(' ').trim() + '\\n');
if (process.argv[2] === 'tabs') console.log(readFileSync(${JSON.stringify(join(root, 'pages.json'))}, 'utf8'));
`
    );
  }
  return () => readFileSync(calls, 'utf8').trim().split('\n');
}

test('type and shot bring their tab to the front first; eval leaves it where it is', () => {
  const { root, run, sh } = tree();
  const calls = stubCdp(root, ['T1', 'T2']);
  sh('attack', 'A1', 'h');
  sh('tab', 'eval', '1', '1');
  sh('tab', 'type', '1', 'hi');
  sh('tab', 'shot', '1', 'x');
  sh('tab', 'front', '1');
  assert.deepEqual(
    calls().map(c => c.split(' ').slice(0, 2).join(' ')),
    ['cdp-eval 1', 'break-cdp front', 'cdp-type hi', 'break-cdp front', `cdp-shot ${join(run, 'attacks/A1/a1-x-tab1.png')}`, 'break-cdp front']
  );
});

test("after verify-app.sh reset the new Chrome's page becomes tab 1, and the old tabs are dropped", () => {
  const { root, run, sh } = tree();
  writeFileSync(join(run, 'chrome.ws'), 'ws://127.0.0.1:1/devtools/browser/old\n');
  writeFileSync(join(run, 'tabs.tsv'), '1\tT1\n2\tT2\n');
  const calls = stubCdp(root, ['N1', 'N2']);
  assert.match(sh('tab', 'eval', '1', '1').err, /Chrome was restarted and shows 2 pages/);
  stubCdp(root, ['N1']);
  assert.equal(sh('tab', 'eval', '1', '1').code, 0);
  assert.equal(calls().at(-1), 'cdp-eval 1 N1');
  assert.equal(readFileSync(join(run, 'tabs.tsv'), 'utf8'), '1\tN1\n');
  assert.match(sh('tab', 'eval', '2', '1').err, /no tab 2 in this run/);
});

test('reset waits for the new workspace page and makes it tab 1; close says closed', () => {
  const { root, run, sh } = tree();
  writeFileSync(join(run, 'chrome.ws'), 'ws://127.0.0.1:1/devtools/browser/x\n');
  writeFileSync(join(run, 'tabs.tsv'), '1\tT1\n2\tT2\n');
  writeFileSync(join(root, 'scripts/verify-app.sh'), '#!/usr/bin/env bash\necho "$*" >>"$(dirname "$0")/../verify.calls"\n', { mode: 0o755 });
  stubCdp(root, ['T1', 'T2']);
  sh('attack', 'A1', 'If tab 2 closes mid-typing, tab 1 keeps every line');
  assert.equal(sh('tab', 'close', '2').out.trim(), 'tab 2 closed');

  // What verify-app.sh reset leaves: another browser endpoint, one page on a workspace.
  writeFileSync(join(root, '.verify/chrome.ws'), 'ws://127.0.0.1:2/devtools/browser/y\n');
  writeFileSync(join(root, 'pages.json'), JSON.stringify([{ targetId: 'N1', url: 'http://localhost:8090/workspace/w2/doc' }]));
  const r = sh('reset');
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(join(root, 'verify.calls'), 'utf8').trim(), 'reset');
  assert.equal(readFileSync(join(run, 'tabs.tsv'), 'utf8'), '1\tN1\n', 'the old tab ids are gone with the old browser');
  assert.equal(readFileSync(join(run, 'chrome.ws'), 'utf8').trim(), 'ws://127.0.0.1:2/devtools/browser/y');

  assert.equal(sh('tab', 'eval', '1', '1').code, 0);
  const log = readFileSync(join(run, 'attacks/A1/log.txt'), 'utf8');
  assert.match(log, /tab 2 closed[\s\S]*reset: new browser data/);
  assert.doesNotMatch(log, /new Chrome/, 'the reset already took the new page; the next command does not adopt it again');
});

test('no arguments prints the usage', () => {
  const { sh } = tree();
  const r = sh();
  assert.equal(r.code, 2);
  assert.match(r.out, /scripts\/break-app.sh start \[label\]/);
  assert.doesNotMatch(r.out, /^#!/m);
});
