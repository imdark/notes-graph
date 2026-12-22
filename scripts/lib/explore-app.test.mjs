// node --test scripts/lib/explore-app.test.mjs
// scripts/explore-app.sh's pair probes, the absence rule in observe, and the
// report check, on a copy of the script in a temp tree. A stand-in
// verify-app.sh records each call and writes shots where the real one does;
// nothing here needs Chrome or the app.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// verify-app.sh: doctor passes, eval answers what explore-app.sh asks, shot
// writes .verify/evidence/<run>/NNN-<name>/<name>.png and says so.
const VERIFY_STUB = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const [cmd, arg] = process.argv.slice(2);
fs.appendFileSync(path.join(root, 'verify.calls'), Date.now() + ' ' + cmd + ' ' + (cmd === 'shot' ? arg : '') + '\\n');
if (cmd === 'shot') {
  const n = fs.readdirSync(path.join(root, '.verify/evidence/run1')).length + 1;
  const dir = '.verify/evidence/run1/' + String(n).padStart(3, '0') + '-' + arg;
  fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, dir, arg + '.png'), 'png');
  console.log('wrote ' + dir + '/ (' + arg + '.png, ' + arg + '.html, ' + arg + '.console.json: 0 error(s); http://localhost:8090/w, abc)');
} else if (cmd === 'eval') {
  if (arg.includes('readyState')) console.log('true');
  else if (arg.includes('e.errors.slice')) console.log('{"hook":"ok","errors":[]}');
  else if (arg.includes('location.pathname.match')) console.log('"w2"');
  else console.log('"ok"');
}
`;

// The jq filters explore-app.sh uses (. .hook length; -r -c -R -s), for
// hosts without jq.
const JQ_STUB = `#!/usr/bin/env node
const args = process.argv.slice(2);
const flags = args.filter(a => a.startsWith('-')).join('');
const filter = args.find(a => !a.startsWith('-')) || '.';
const input = require('fs').readFileSync(0, 'utf8');
let v = flags.includes('R') ? input : JSON.parse(input);
if (filter === '.hook') v = v.hook;
if (filter === 'length') v = v.length;
process.stdout.write((flags.includes('r') && typeof v === 'string' ? v : JSON.stringify(v)) + '\\n');
`;

function tree() {
  const root = mkdtempSync(join(tmpdir(), 'explore-app-'));
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  mkdirSync(join(root, 'bin'));
  mkdirSync(join(root, '.verify/evidence/run1'), { recursive: true });
  copyFileSync(join(here, '../explore-app.sh'), join(root, 'scripts/explore-app.sh'));
  copyFileSync(join(here, 'explore-claims.mjs'), join(root, 'scripts/lib/explore-claims.mjs'));
  writeFileSync(join(root, 'scripts/verify-app.sh'), VERIFY_STUB, { mode: 0o755 });
  writeFileSync(join(root, 'bin/jq'), JQ_STUB, { mode: 0o755 });
  spawnSync('git', ['init', '-q', root]);
  const env = { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}` };
  const sh = (...args) => {
    const r = spawnSync('bash', [join(root, 'scripts/explore-app.sh'), ...args], { encoding: 'utf8', env });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const calls = () =>
    readFileSync(join(root, 'verify.calls'), 'utf8')
      .trim()
      .split('\n')
      .map(l => {
        const [t, cmd, name] = l.split(' ');
        return { t: Number(t), cmd, name };
      });
  const run = () => readFileSync(join(root, '.verify/explore/current'), 'utf8').trim();
  assert.equal(sh('start', 'quick').code, 0);
  return { root, sh, calls, run };
}

test("a probe logs the path verify-app.sh wrote its shot to", () => {
  const { root, sh, run } = tree();
  const r = sh('probe', 'New note opens', 'eval', '1');
  assert.equal(r.code, 0, r.err);
  const name = run().split('/').pop();
  const shot = `.verify/evidence/run1/001-${name}-p01/${name}-p01.png`;
  assert.ok(existsSync(join(root, shot)));
  assert.match(readFileSync(join(run(), 'probes.md'), 'utf8'), new RegExp(`\nShot: ${shot.replace(/\./g, '\\.')}\n`));
  assert.match(r.out, new RegExp(`^shot ${shot.replace(/\./g, '\\.')}$`, 'm'));
});

test('a pair probe shoots before the command and again 2 s after it began', () => {
  const { root, sh, calls, run } = tree();
  const r = sh('probe', '--pair', 'Share opens its menu', 'eval', 'document.querySelector("[data-testid=share]").click()');
  assert.equal(r.code, 0, r.err);

  const c = calls().filter(x => x.cmd !== 'doctor');
  const before = c.findIndex(x => x.cmd === 'shot');
  const action = c.findIndex((x, i) => i > before && x.cmd === 'eval');
  const after = c.findIndex((x, i) => i > action && x.cmd === 'shot');
  assert.ok(before >= 0 && action > before && after > action, 'before shot, then the command, then the after shot');
  assert.match(c[before].name, /-p01-before$/);
  assert.match(c[after].name, /-p01$/);
  const gap = c[after].t - c[action].t;
  assert.ok(gap >= 1900 && gap < 2500, `the after shot came ${gap} ms after the command, not about 2 s`);
  assert.deepEqual(c.slice(action + 1, after), [], 'no page wait between them');

  const log = readFileSync(join(run(), 'probes.md'), 'utf8');
  const name = run().split('/').pop();
  assert.match(log, new RegExp(`Before shot: \\.verify/evidence/run1/001-${name}-p01-before/${name}-p01-before\\.png`));
  assert.match(log, new RegExp(`Shot: \\.verify/evidence/run1/002-${name}-p01/${name}-p01\\.png`));
  assert.match(log, /Pair: before .* The command took \d\.\d s; the after shot began 2\.\d s after it began\./);
  assert.ok(existsSync(join(root, `.verify/evidence/run1/002-${name}-p01/${name}-p01.png`)), 'the logged path is the file');
  assert.match(readFileSync(join(run(), 'probes.cmd'), 'utf8'), /^--pair eval /);
  assert.match(r.out, /pair: before .*p01-before\.png, after .*p01\.png; after shot began 2\.\d s after the command/);
});

test('an absence claim without a pair is noted unclear; with one, it must say what both shots show', () => {
  const { sh, run } = tree();
  sh('probe', 'Share opens its menu', 'eval', '1');
  let r = sh('observe', 'fail', 'Clicking Share did nothing');
  assert.equal(r.code, 0);
  assert.match(r.out, /noted on the last probe: unclear/);
  assert.match(r.out, /was fail: "did nothing" claims an absence, and P01 has no before and after shot: rerun the action with probe --pair/);

  sh('probe', '--pair', 'Share opens its menu', 'eval', '1');
  r = sh('observe', 'fail', 'Clicking Share did nothing');
  assert.equal(r.code, 1, 'refused: it does not say what each shot shows');
  assert.match(r.err, /read both shots of P02's pair, then say what each shows, as 'before: \.\.\.; after: \.\.\.'/);
  r = sh('observe', 'fail', 'Share did nothing. Before: the toolbar, no menu. After: the same toolbar, no menu, no toast');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /noted on the last probe: fail$/m);

  sh('probe', 'New note opens', 'eval', '1');
  assert.match(sh('observe', 'pass', 'a new empty note, caret in the title').out, /: pass$/m, 'other claims need no pair');
  sh('probe', 'Export opens', 'eval', '1');
  assert.match(sh('observe', 'unclear', 'Export did nothing, maybe').out, /: unclear$/m);

  const log = readFileSync(join(run(), 'probes.md'), 'utf8');
  assert.match(log, /Observed \(unclear\): Clicking Share did nothing\n\n\(was fail: "did nothing" claims an absence/);
  assert.match(log, /Observed \(fail\): Share did nothing\. Before:/);
});

test('a pair whose after shot came late does not count', () => {
  const { sh, run } = tree();
  sh('probe', '--pair', 'Share opens its menu', 'eval', '1');
  const pairs = join(run(), 'pairs.tsv');
  const row = readFileSync(pairs, 'utf8').trim().split('\t');
  assert.equal(row.length, 5);
  row[4] = '3200';
  writeFileSync(pairs, row.join('\t') + '\n');
  const r = sh('observe', 'fail', 'before: the toolbar; after: no visible change');
  assert.match(r.out, /: unclear$/m);
  assert.match(r.out, /after shot began 3\.2 s after its command, not about 2: give a pair probe the action alone, no waits/);
});

test('a pair takes an action: shot and reset are refused', () => {
  const { sh } = tree();
  assert.match(sh('probe', '--pair', 'h', 'shot', 'x').err, /a pair shoots before and after an action; shot is not one/);
  assert.match(sh('probe', '--pair', 'h', 'reset').err, /reset is not one/);
});

test('replay redoes a pair probe as a pair', () => {
  const { sh, calls } = tree();
  sh('probe', '--pair', 'Share opens its menu', 'eval', '1');
  sh('observe', 'fail', 'before: toolbar; after: no menu appeared, nothing happened');
  const r = sh('replay', '1', '1');
  assert.equal(r.code, 0, r.err);
  const shots = calls()
    .filter(x => x.cmd === 'shot')
    .map(x => x.name.replace(/^explore-\d+-\d+-/, ''));
  assert.deepEqual(shots, ['p01-before', 'p01', 'r01-before', 'r01']);
});

test('click sends the selector and text to cdp-click.mjs for this checkout\'s Chrome, as a probe and on replay', () => {
  const { root, sh, run } = tree();
  writeFileSync(join(root, '.verify/state.env'), 'PORT=8099\nCDP_PORT=9340\nAPP=@notesgraph/web\nAPI_TARGET=\n');
  writeFileSync(join(root, '.verify/chrome.ws'), 'ws://127.0.0.1:9340/devtools/browser/x\n');
  writeFileSync(
    join(root, 'scripts/lib/cdp-click.mjs'),
    `import { appendFileSync } from 'node:fs';
appendFileSync('clicks', JSON.stringify([process.env.CDP_WS, process.env.CDP_MATCH, ...process.argv.slice(2)]) + '\\n');
if (process.argv[2] === '.gone') { console.error('nothing matches .gone'); process.exit(1); }
console.log('clicked');
`
  );
  const r = sh('probe', '--pair', 'Copy Link shows a toast', 'click', '[data-testid=menu] button', 'Copy Link');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^clicked$/m);
  assert.match(
    readFileSync(join(run(), 'probes.md'), 'utf8'),
    /Command: `scripts\/explore-app\.sh click '\[data-testid=menu\] button' 'Copy Link'`, a pair/
  );
  sh('observe', 'pass', 'before: the menu; after: the menu and a toast');
  assert.equal(sh('replay', '1', '1').code, 0);
  const click = ['ws://127.0.0.1:9340/devtools/browser/x', 'localhost:8099', '[data-testid=menu] button', 'Copy Link'];
  const clicks = readFileSync(join(root, 'clicks'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(clicks, [click, click]);

  sh('observe', 'pass', 'before: the menu; after: the menu and a toast');
  assert.match(sh('probe', 'A missing button', 'click', '.gone').out, /nothing matches \.gone\nexit 1/);
});

test('check lists report lines that claim an absence with no pair', () => {
  const { sh, run } = tree();
  const report = join(run(), 'report.md');
  writeFileSync(report, '# Explore report\n\n## Findings\n\n### F1: Share does nothing\n\n- Evidence: `x-p03.png`\n');
  let r = sh('check');
  assert.equal(r.code, 1);
  assert.match(r.out, /report\.md:5 \(F1: Share does nothing\): "does nothing" claims an absence/);
  assert.match(r.err, /pair each one/);
  writeFileSync(report, '# Explore report\n\n## Findings\n\n### F1: Share does nothing\n\n- Evidence: `x-p03-before.png`, `x-p03.png`\n');
  r = sh('check');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /no absence claim without a before\/after pair/);
});

test('no arguments prints the usage, and no code', () => {
  const { sh } = tree();
  const r = sh();
  assert.equal(r.code, 2);
  assert.match(r.out, /scripts\/explore-app.sh probe \[--pair\]/);
  assert.match(r.out, /log gives each one's path\.$/m);
  assert.doesNotMatch(r.out, /set -euo|ROOT=/);
});
