// node --test scripts/lib/mutate.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';

import { apply, changedLines, limitOf, measure, parseDiff, sample, SCORE_LINE, scoreLine, sitesOf } from './mutate.mjs';

const script = resolve(import.meta.dirname, '../mutate.mjs');

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const write = (dir, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

// A repo on branch `base` with `before`, then the working tree changed to `after`.
function repo(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'mutate-test-'));
  made.push(dir);
  git(dir, 'init', '--quiet', '--initial-branch=base');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'test');
  write(dir, before);
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'base');
  write(dir, after);
  return dir;
}

const PAY_BEFORE = 'export function pay(amount) {\n  return amount;\n}\n';
const PAY_AFTER = [
  'export function pay(amount) {',
  "  if (amount < 1) throw new Error('too small');",
  "  return amount > 100 ? 'big' : 'small';",
  '}',
  '',
].join('\n');
// Calls the code and checks nothing, not even that it returns: every edit survives.
const WEAK = "import { pay } from './pay.mjs';\ntry {\n  pay(5);\n} catch {}\n";
// Checks each boundary the change has.
const STRONG = [
  "import assert from 'node:assert/strict';",
  "import { pay } from './pay.mjs';",
  "assert.equal(pay(1), 'small');",
  "assert.equal(pay(100), 'small');",
  "assert.equal(pay(101), 'big');",
  "assert.throws(() => pay(0));",
  "assert.throws(() => pay(0.5));",
  '',
].join('\n');

const changedIn = dir => changedLines(dir, 'base').changed;

test('the changed lines of a diff are the added ones, by file', () => {
  const diff = [
    'diff --git a/a.ts b/a.ts',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -3,0 +4,2 @@',
    '@@ -9 +11 @@',
    '@@ -20,3 +22,0 @@',
    '--- a/gone.ts',
    '+++ /dev/null',
    '@@ -1,4 +0,0 @@',
  ].join('\n');
  assert.deepEqual([...parseDiff(diff)], [['a.ts', new Set([4, 5, 11])]]);
});

test('edits are planted only on changed lines, of the kinds listed', () => {
  const source = 'const a = x < 1 && y;\nconst b = x < 1 && y;\n';
  const sites = sitesOf(source, { keep: line => line === 2 });
  assert.ok(sites.length > 0);
  assert.ok(sites.every(site => site.line === 2));
  assert.deepEqual(
    sites.map(site => apply(source, site).split('\n')[1]),
    ['const b = x <= 1 && y;', 'const b = x < 0 && y;', 'const b = x < 1 || y;']
  );
  const kinds = new Set(sitesOf(PAY_AFTER).map(site => site.op));
  for (const kind of ['compare', 'number', 'throw', 'condition', 'word']) assert.ok(kinds.has(kind), kind);
});

test('strings, comments and regular expressions are left alone', () => {
  const source = "const s = 'a < b'; // x > 1\nconst r = /a+b/;\n`${'<'}`;\n";
  assert.deepEqual(sitesOf(source).map(site => site.op), []);
});

test('a sample is fixed by its seed and keeps source order', () => {
  const sites = Array.from({ length: 500 }, (_, index) => ({ index }));
  const one = sample(sites, 300, 1);
  assert.equal(one.length, 300);
  assert.deepEqual(one, sample(sites, 300, 1));
  assert.notDeepEqual(one, sample(sites, 300, 2));
  assert.deepEqual(one.map(s => s.index), [...one.map(s => s.index)].sort((a, b) => a - b));
});

test('each edit may run three times the clean run plus five seconds', () => {
  assert.equal(limitOf(2), 11);
  assert.equal(limitOf(0.1), 6);
  assert.equal(limitOf(2, 30), 30);
});

test('tests that check nothing kill 0 of N, and every survivor is listed', async () => {
  const dir = repo({ 'pay.mjs': PAY_BEFORE, 'pay.test.mjs': WEAK }, { 'pay.mjs': PAY_AFTER });
  const result = await measure(dir, { changed: changedIn(dir), test: 'node pay.test.mjs' });
  assert.equal(result.error, undefined);
  assert.ok(result.planted > 5, `planted ${result.planted}`);
  assert.equal(result.killed, 0);
  assert.equal(result.survived, result.planted - result.invalid);
  assert.equal(result.results.filter(item => item.status === 'survived').length, result.survived);
  assert.match(scoreLine(result), new RegExp(`^mutate: killed 0 of ${result.survived}\\b`));
});

test('tests that check each boundary kill the edits to it', async () => {
  const dir = repo({ 'pay.mjs': PAY_BEFORE, 'pay.test.mjs': STRONG }, { 'pay.mjs': PAY_AFTER });
  const result = await measure(dir, { changed: changedIn(dir), test: 'node pay.test.mjs' });
  const survivors = result.results.filter(item => item.status === 'survived').map(item => item.label);
  assert.deepEqual(survivors, []);
  assert.equal(result.killed, result.planted - result.invalid);
  assert.equal(result.timedOut, 0);
});

test('it refuses when the tests are red on the code as it is', async () => {
  const dir = repo({ 'pay.mjs': PAY_BEFORE, 'pay.test.mjs': 'process.exit(3);\n' }, { 'pay.mjs': PAY_AFTER });
  const result = await measure(dir, { changed: changedIn(dir), test: 'node pay.test.mjs' });
  assert.equal(result.reason, 'red');
  assert.match(result.error, /red on the code as it is \(exit 3\)/);
  assert.equal(result.killed, undefined);
});

test('a hang counts as killed, and the score is also given without it', async () => {
  const hangs = 'export function wait(n) {\n  while (n > 0) n -= 1;\n  return n;\n}\n';
  const dir = repo(
    { 'wait.mjs': 'export const wait = n => 0;\n', 'wait.test.mjs': "import assert from 'node:assert/strict';\nimport { wait } from './wait.mjs';\nassert.equal(wait(3), 0);\n" },
    { 'wait.mjs': hangs }
  );
  const result = await measure(dir, { changed: changedIn(dir), test: 'node wait.test.mjs', timeoutSec: 2 });
  assert.ok(result.timedOut >= 1, JSON.stringify(result.results.map(r => [r.label, r.status, r.how])));
  assert.ok(result.results.filter(item => item.timedOut).every(item => item.status === 'killed'));
  assert.ok(result.scoreWithoutTimeouts < result.score);
  assert.match(scoreLine(result), / without \d+ timed out\)/);
});

test('the checkout is not touched, and untracked files are copied', async () => {
  const dir = repo({ 'pay.mjs': PAY_BEFORE, 'pay.test.mjs': STRONG }, { 'pay.mjs': PAY_AFTER, 'extra.mjs': 'export {};\n' });
  write(dir, { '.gitignore': 'ignored.txt\n', 'ignored.txt': 'x' });
  const before = git(dir, 'status', '--porcelain');
  const result = await measure(dir, { changed: changedIn(dir), test: 'test -f extra.mjs && test ! -f ignored.txt && node pay.test.mjs', keep: true });
  made.push(dirname(result.kept));
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(dir, 'pay.mjs'), 'utf8'), PAY_AFTER);
  assert.equal(git(dir, 'status', '--porcelain'), before);
  assert.equal(readFileSync(join(result.kept, 'pay.mjs'), 'utf8'), PAY_AFTER);
});

test('the command prints the score last, as the verify gate reads it', () => {
  const dir = repo({ 'pay.mjs': PAY_BEFORE, 'pay.test.mjs': WEAK }, { 'pay.mjs': PAY_AFTER });
  const out = execFileSync(process.execPath, [script, '--changed', '--base', 'base', '--test', 'node pay.test.mjs', '--max', '3'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const last = out.trim().split('\n').at(-1);
  assert.match(last, SCORE_LINE);
  assert.match(last, /^mutate: killed 0 of 3 \(0%\), 3 survived, sampled 3 of \d+ edits \(seed 1\)$/);
});
