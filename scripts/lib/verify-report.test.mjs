// node --test scripts/lib/verify-report.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  behaviourFiles,
  changedFiles,
  classify,
  compareLabel,
  compareRun,
  coverage,
  coverageRun,
  record,
  renderReport,
  replay,
  reportRun,
  resolveBase,
  summarise,
  validateChecks,
  validateResults,
} from './verify-report.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'verify-report-')));

// A run folder with a shot in it, as verify-app.sh leaves one.
function runDir() {
  const run = tmp();
  mkdirSync(join(run, '001-after-1'));
  writeFileSync(join(run, '001-after-1', 'after-1.png'), 'png');
  writeFileSync(join(run, '001-after-1', 'empty.png'), '');
  writeFileSync(join(run, 'results.json'), '{}');
  mkdirSync(join(run, 'prechecks'));
  writeFileSync(join(run, 'prechecks', 'backend.log'), 'GET :3010/info: 000\n');
  return run;
}

const check = (id, more = {}) => ({ id, title: `claim ${id}`, intent: 'changes', ...more });
const allUp = { parts: { server: 'ok', chrome: 'ok', backend: 'ok' } };
const shot = '001-after-1/after-1.png';
const verdictOf = (run, checks, results, precheck = allUp) =>
  Object.fromEntries(classify(run, checks, results, precheck).map(r => [r.id, r.verdict]));

test('test files are left out of the changed files', () => {
  assert.deepEqual(
    behaviourFiles(
      [
        'scripts/verify-app.sh',
        'scripts/lib/verify-report.test.mjs',
        'packages/x/src/foo.spec.ts',
        'packages/x/src/__tests__/helper.ts',
        'packages/x/src/__snapshots__/foo.spec.ts.snap',
        'tests/notesgraph-local/e2e/journal.spec.ts',
        'tests/kit/src/utils/load-page.ts',
        'packages/x/src/spec-parser.ts',
        'packages/contest/latest.ts',
        '',
        'scripts/verify-app.sh',
      ].join('\n')
    ),
    ['packages/contest/latest.ts', 'packages/x/src/spec-parser.ts', 'scripts/verify-app.sh']
  );
});

test('coverage lists the changed files no check claims', () => {
  const cov = coverage(['a.ts', 'b.ts', 'c.ts', 'd.ts'], { C1: ['a.ts'], C2: ['a.ts', 'b.ts'], C9: ['c.ts'] }, [
    'C1',
    'C2',
  ]);
  assert.deepEqual(cov.files, [
    { file: 'a.ts', checks: ['C1', 'C2'] },
    { file: 'b.ts', checks: ['C2'] },
    { file: 'c.ts', checks: [] },
    { file: 'd.ts', checks: [] },
  ]);
  // A claim by an id that is not a check covers nothing.
  assert.deepEqual(cov.uncovered, ['c.ts', 'd.ts']);
  assert.deepEqual(cov.unknownClaims, ['C9']);
});

test('a pass is proven only with an evidence file in the run and its proof seen', () => {
  const run = runDir();
  const checks = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(id => check(id));
  const pass = (id, evidence, proofSeen = true) => ({ id, outcome: 'pass', observed: 'saw it', proofSeen, evidence });
  symlinkSync(join(run, shot), join(run, 'link.png'));
  // A Mac's disk finds results.json under any case; the name is still the run's own.
  writeFileSync(join(run, 'Results.json'), '{}');
  mkdirSync(join(run, 'Base'));
  writeFileSync(join(run, 'Base', 'after-1.png'), 'png');
  checks.push(check('I'), check('J'));
  const verdicts = verdictOf(run, checks, [
    pass('A', [shot]),
    pass('B', []),
    pass('C', ['002-gone/gone.png']),
    pass('D', [shot], false),
    pass('E', ['../outside.png']),
    pass('F', ['results.json']),
    pass('G', ['001-after-1/empty.png']),
    pass('H', ['link.png']),
    pass('I', ['Results.json']),
    pass('J', ['Base/after-1.png']),
  ]);
  assert.deepEqual(verdicts, {
    I: 'not-proven',
    J: 'not-proven',
    A: 'proven',
    B: 'not-proven',
    C: 'not-proven',
    D: 'not-proven',
    E: 'not-proven',
    F: 'not-proven',
    G: 'not-proven',
    H: 'not-proven',
  });
  const c = classify(run, checks, [pass('C', ['002-gone/gone.png'])], allUp).find(r => r.id === 'C');
  assert.deepEqual(c.rejected, [{ path: '002-gone/gone.png', why: 'file does not exist' }]);
  assert.match(c.reason, /no evidence file/);
});

test('a fail needs its evidence file too, or it is not proven', () => {
  const run = runDir();
  const verdicts = verdictOf(
    run,
    [check('A'), check('B')],
    [
      { id: 'A', outcome: 'fail', observed: 'the tag is missing', evidence: [shot] },
      { id: 'B', outcome: 'fail', observed: 'the tag is missing' },
    ]
  );
  assert.deepEqual(verdicts, { A: 'failed', B: 'not-proven' });
});

test('a down part makes only the checks that need it could-not-run, never failed', () => {
  const run = runDir();
  const checks = [check('A', { needs: ['backend'] }), check('B')];
  const results = [
    { id: 'A', outcome: 'fail', observed: 'sync never finished', evidence: [shot] },
    { id: 'B', outcome: 'pass', observed: 'saw it', proofSeen: true, evidence: [shot] },
  ];
  const backendDown = { parts: { server: 'ok', chrome: 'ok', backend: 'down' } };
  const classified = classify(run, checks, results, backendDown);
  assert.deepEqual(
    classified.map(r => [r.id, r.verdict, r.outcome]),
    [
      ['A', 'could-not-run', 'could-not-run'],
      ['B', 'proven', 'pass'],
    ]
  );
  assert.equal(classified[0].observed, 'backend was down at the precheck');
  assert.deepEqual(
    classified[0].files.map(f => f),
    ['prechecks/backend.log']
  );

  // Every check needs this checkout's server and Chrome.
  const serverDown = { parts: { server: 'down', chrome: 'ok', backend: 'ok' } };
  assert.deepEqual(verdictOf(run, checks, results, serverDown), { A: 'could-not-run', B: 'could-not-run' });

  const summary = summarise(classified, { files: [], uncovered: [] });
  assert.deepEqual(summary.behaviour, { passed: 1, failed: 0 });
  assert.deepEqual(summary.ran, { total: 2, couldNotRun: 1 });
});

test('a fail on a part nobody probed is flagged as maybe environmental', () => {
  const run = runDir();
  const [a] = classify(
    run,
    [check('A', { needs: ['cloud-workspace'] })],
    [{ id: 'A', outcome: 'fail', observed: 'no cloud docs', evidence: [shot] }],
    allUp
  );
  assert.equal(a.verdict, 'failed');
  assert.match(a.observed, /may be environmental: cloud-workspace was never health-checked/);
});

test('a check with no result could not run; a could-not-run with no reason is not proven', () => {
  const run = runDir();
  const classified = classify(
    run,
    [check('A'), check('B')],
    [
      { id: 'B', outcome: 'could-not-run', observed: '  ' },
      { id: 'Z', outcome: 'pass', observed: 'not a check' },
    ],
    allUp
  );
  assert.deepEqual(
    classified.map(r => [r.id, r.verdict]),
    [
      ['A', 'could-not-run'],
      ['B', 'not-proven'],
    ]
  );
  assert.equal(classified[0].observed, 'no result was recorded for this check');
});

test('the report prints the four answers and an always-present Not checked', () => {
  const run = runDir();
  const checks = [check('A'), check('B', { needs: ['backend'] }), check('C')];
  const results = {
    results: [
      { id: 'A', outcome: 'pass', observed: 'saw it', proofSeen: true, evidence: [shot] },
      { id: 'B', outcome: 'pass', observed: 'saw it', proofSeen: true, evidence: [shot] },
      { id: 'C', outcome: 'pass', observed: 'saw it', proofSeen: true },
    ],
    notChecked: [],
  };
  const precheck = { parts: { server: 'ok', chrome: 'ok', backend: 'down' } };
  const classified = classify(run, checks, results.results, precheck);
  const cov = coverage(['a.ts', 'b.ts'], { A: ['a.ts'] }, ['A', 'B', 'C']);
  const out = renderReport({ classified, coverage: cov, notChecked: results.notChecked, base: 'abc1234' });
  assert.match(out, /^1 of 3 proven\. 1 could not run\. 1 not proven\.\n/);
  assert.match(out, /^A {2}✔ {2}claim A: saw it \[evidence: 001-after-1\/after-1\.png\]$/m);
  assert.match(out, /^B {2}~ {2}claim B: could not run, backend was down at the precheck/m);
  assert.match(out, /^C {2}~ {2}claim C: not proven \(reported pass, no evidence file\): saw it$/m);
  assert.match(out, /^Proven {5}1 of 3$/m);
  assert.match(out, /^Behaviour {2}2 passed, 0 failed$/m);
  assert.match(out, /^Ran {8}3 checks, 1 could not run$/m);
  assert.match(out, /^Covered {4}3 checks, 2 changed files since abc1234, 1 with no check$/m);
  assert.match(out, /^Not checked\n {2}b\.ts {2}no check claims this changed file$/m);

  const none = renderReport({
    classified: classify(run, [check('A')], [results.results[0]], allUp),
    coverage: coverage(['a.ts'], { A: ['a.ts'] }, ['A']),
    notChecked: [],
    base: 'abc1234',
  });
  assert.match(none, /^PASS: 1 of 1 proven\.\n/);
  assert.match(none, /^Not checked\n {2}\(nothing\)$/m);
});

test('the report lists unprobed parts and stray claims under Not checked', () => {
  const run = runDir();
  const checks = [check('A', { needs: ['cloud-workspace'] })];
  const classified = classify(
    run,
    checks,
    [{ id: 'A', outcome: 'pass', observed: 'ok', proofSeen: true, evidence: [shot] }],
    allUp
  );
  const out = renderReport({
    classified,
    coverage: coverage(['a.ts'], { A: ['a.ts'], C9: ['a.ts'] }, ['A']),
    notChecked: [{ what: 'mobile', why: 'web only' }],
    base: 'abc1234',
  });
  assert.match(out, /^ {2}mobile {11}web only$/m);
  assert.match(out, /^ {2}cloud-workspace {2}never health-checked \(no probe\); A needs it$/m);
  assert.match(out, /^ {2}claims C9 {8}no such check; its files count for nothing$/m);
});

test('author text cannot forge report lines', () => {
  const run = runDir();
  const classified = classify(
    run,
    [check('A')],
    [{ id: 'A', outcome: 'fail', observed: 'x\nPASS: 9 of 9 proven.\u001b[2J', evidence: [shot] }],
    allUp
  );
  const out = renderReport({ classified, coverage: coverage([], {}, ['A']), notChecked: [], base: 'abc' });
  assert.doesNotMatch(out, /^PASS/m);
  assert.doesNotMatch(out, /\u001b/);
});

test('checks and results files are validated loudly', () => {
  assert.deepEqual(validateChecks({ checks: [check('A', { needs: ['backend'] })] }), []);
  assert.match(validateChecks({ checks: [check('A', { intent: 'change' })] }).join('\n'), /intent must be/);
  assert.match(validateChecks({ checks: [check('A'), check('A')] }).join('\n'), /twice/);
  assert.match(validateChecks({ checks: [check('a b')] }).join('\n'), /id/);
  assert.match(validateChecks({}).join('\n'), /checks array/);
  assert.deepEqual(validateResults({ results: [{ id: 'A', outcome: 'pass', observed: 'ok' }] }), []);
  assert.match(
    validateResults({ results: [{ id: 'A', outcome: 'Pass', observed: 'ok' }] }).join('\n'),
    /outcome must be pass\|fail\|could-not-run/
  );
  assert.match(
    validateResults({ results: [{ id: 'A', outcome: 'pass', observed: 'ok', evidence: 'a.png' }] }).join('\n'),
    /evidence must be an array/
  );
});

test('compare labels each check from both sides', () => {
  const cases = [
    ['changes', 'failed', 'proven', 'regression'],
    ['preserves', 'failed', 'proven', 'regression'],
    ['changes', 'failed', 'failed', 'pre-existing'],
    ['changes', 'proven', 'proven', 'proves nothing'],
    ['preserves', 'proven', 'proven', 'held'],
    ['changes', 'proven', 'failed', 'intended'],
    ['preserves', 'proven', 'failed', 'fixed'],
    ['changes', 'proven', 'could-not-run', 'no conclusion'],
    ['changes', 'proven', 'not-proven', 'no conclusion'],
    ['changes', 'proven', undefined, 'no conclusion'],
    ['changes', 'not-proven', 'proven', 'no conclusion'],
    ['changes', 'could-not-run', 'failed', 'no conclusion'],
  ];
  for (const [intent, here, base, label] of cases) {
    assert.equal(compareLabel(intent, here, base).label, label, `${intent} ${here} ${base}`);
  }
});

function gitRepo() {
  const repo = tmp();
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  writeFileSync(join(repo, 'a.ts'), '1');
  writeFileSync(join(repo, 'gone.ts'), '1');
  git('add', '.');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'task');
  writeFileSync(join(repo, 'a.ts'), '2');
  writeFileSync(join(repo, 'a.spec.ts'), 'test');
  git('rm', '-q', 'gone.ts');
  git('add', '.');
  git('commit', '-qm', 'change');
  writeFileSync(join(repo, 'b.ts'), 'staged');
  git('add', 'b.ts');
  writeFileSync(join(repo, 'c.ts'), 'untracked');
  return { repo, git };
}

test('changed files with non-ASCII names come back as written', () => {
  const { repo } = gitRepo();
  writeFileSync(join(repo, 'café.ts'), 'x');
  writeFileSync(join(repo, 'naïve.test.ts'), 'x');
  assert.deepEqual(changedFiles(repo, resolveBase(repo, 'main').sha), ['a.ts', 'b.ts', 'c.ts', 'café.ts', 'gone.ts']);
});

test('changed files: the merge-base diff, uncommitted and untracked, tests left out', () => {
  const { repo, git } = gitRepo();
  const base = resolveBase(repo, 'main');
  assert.equal(base.sha, git('rev-parse', 'main'));
  assert.equal(base.label, 'merge-base with main');
  // A removed file is a change too.
  assert.deepEqual(changedFiles(repo, base.sha), ['a.ts', 'b.ts', 'c.ts', 'gone.ts']);
  assert.throws(() => resolveBase(repo, 'no-such-branch'), /no merge-base/);
  assert.throws(() => resolveBase(repo, '--output=x'), /a revision/);
});

test('report reads the run folder, refuses without a precheck, and notes what it could not map', () => {
  const { repo } = gitRepo();
  const run = runDir();
  writeFileSync(join(run, 'checks.json'), JSON.stringify({ checks: [check('A')] }));
  writeFileSync(
    join(run, 'results.json'),
    JSON.stringify({
      results: [
        { id: 'A', outcome: 'pass', observed: 'saw it', proofSeen: true, evidence: [shot] },
        { id: 'Z', outcome: 'pass', observed: 'stray' },
      ],
    })
  );
  assert.throws(() => reportRun(run, repo, 'main'), /no precheck\.json/);
  writeFileSync(join(run, 'precheck.json'), JSON.stringify(allUp));
  const out = reportRun(run, repo, 'main');
  assert.match(out, /^PASS: 1 of 1 proven\.$/m);
  assert.match(out, /^Covered {4}1 check, 4 changed files since [0-9a-f]{12} \(merge-base with main\), 4 with no check$/m);
  assert.match(out, /^ {2}claims\.json +missing, so no changed file is mapped to a check$/m);
  assert.match(out, /^ {2}result Z +no such check in checks\.json; not counted$/m);
  assert.match(out, /^ {2}gone\.ts +no check claims this changed file$/m);
  assert.equal(readFileSync(join(run, 'report.md'), 'utf8'), out);

  writeFileSync(join(run, 'claims.json'), JSON.stringify({ A: ['a.ts', 'b.ts', 'gone.ts'] }));
  const mapped = reportRun(run, repo, 'main');
  assert.match(mapped, /4 changed files since .*, 1 with no check$/m);
  assert.match(mapped, /^ {2}c\.ts +no check claims this changed file$/m);
  assert.match(coverageRun(run, repo, 'main'), /^ {2}a\.ts {5}A\n {2}b\.ts {5}A\n {2}c\.ts {5}no check\n/m);
});

test('replay runs the recorded commands of each check on base, and stops a check where base first differs', () => {
  const run = runDir();
  mkdirSync(join(run, 'base'));
  const drive = join(run, 'drive.jsonl');
  record(drive, 'A', 0, ['open', '@/journals']);
  record(drive, 'A', 0, ['eval', "document.title + '\tx'"]);
  record(drive, 'B', 0, ['eval', 'boom']);
  record(drive, 'B', 0, ['shot', 'after-1']);
  record(drive, 'C', 0, ['shot', 'c-1']);
  // A command that failed here too is no reason to stop on base.
  record(drive, 'D', 1, ['eval', 'boom']);
  record(drive, 'D', 0, ['shot', 'd-1']);
  const script = join(tmp(), 'fake-verify.sh');
  writeFileSync(
    script,
    '[ "$1" = --base ] || exit 9\nshift\nprintf "%s|" "$@"\necho\ncase "$2" in boom) echo "TypeError: x" >&2; exit 1 ;; esac\n'
  );
  const status = replay(run, script, ['A', 'B', 'D'], () => {});
  assert.deepEqual(status.A, { total: 2, ran: 2 });
  assert.equal(status.B.ran, 0);
  assert.match(status.B.stopped, /^eval boom exited 1: TypeError: x$/);
  assert.equal(status.C, undefined);
  assert.deepEqual(status.D, { total: 2, ran: 2 });
  const log = readFileSync(join(run, 'base', 'drive.log'), 'utf8');
  assert.match(log, /## A: open @\/journals\nopen\|@\/journals\|/);
  assert.match(log, /eval\|document\.title \+ '\tx'\|/);
  assert.doesNotMatch(log, /after-1/);
  assert.deepEqual(JSON.parse(readFileSync(join(run, 'base', 'replay.json'), 'utf8')), status);
  assert.throws(() => replay(run, script, ['Q'], () => {}), /nothing recorded for Q/);

  // Replaying one check later keeps what the earlier replays found.
  replay(run, script, ['C'], () => {});
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(run, 'base', 'replay.json'), 'utf8'))).sort(), [
    'A',
    'B',
    'C',
    'D',
  ]);
  const both = readFileSync(join(run, 'base', 'drive.log'), 'utf8');
  assert.match(both, /^## A: open/m);
  assert.match(both, /^## C: shot c-1/m);
});

test('verify-app.sh: a run starts with a precheck, and a check records its commands with their exit status', () => {
  // A copy of the scripts in a repo of their own; nothing is launched there.
  const { repo, git } = gitRepo();
  const lib = dirname(fileURLToPath(import.meta.url));
  mkdirSync(join(repo, 'scripts', 'lib'), { recursive: true });
  copyFileSync(join(lib, '..', 'verify-app.sh'), join(repo, 'scripts', 'verify-app.sh'));
  for (const f of ['verify-report.mjs', 'verify-evidence.mjs']) copyFileSync(join(lib, f), join(repo, 'scripts', 'lib', f));
  writeFileSync(join(repo, '.gitignore'), '/.verify/\n/scripts/\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'ignore');
  const script = join(repo, 'scripts', 'verify-app.sh');
  const sh = (...args) => spawnSync('bash', [script, ...args], { encoding: 'utf8' });

  const start = sh('run', 'start', 'demo');
  assert.equal(start.status, 0, start.stderr);
  assert.match(start.stdout, /^precheck: server down, chrome down, backend down /m);
  const run = join(repo, '.verify', 'evidence', readdirSync(join(repo, '.verify', 'evidence'))[0]);
  assert.deepEqual(JSON.parse(readFileSync(join(run, 'precheck.json'), 'utf8')).parts, {
    server: 'down',
    chrome: 'down',
    backend: 'down',
  });

  assert.equal(sh('eval', '1').status, 1); // before any check: not recorded
  assert.equal(sh('check', 'C1').status, 0);
  const failed = sh('eval', "document.title + ' x'");
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /nothing launched/);
  // Another script's own calls (explore-app.sh's probes) are not the check's.
  spawnSync('bash', [script, 'eval', 'explore'], { encoding: 'utf8', env: { ...process.env, VERIFY_NO_RECORD: '1' } });
  assert.deepEqual(
    readFileSync(join(run, 'drive.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l)),
    [{ check: 'C1', status: 1, args: ['eval', "document.title + ' x'"] }]
  );

  writeFileSync(join(run, 'checks.json'), JSON.stringify({ checks: [check('C1')] }));
  writeFileSync(
    join(run, 'results.json'),
    JSON.stringify({ results: [{ id: 'C1', outcome: 'fail', observed: 'no title', evidence: ['precheck.json'] }] })
  );
  const report = sh('report');
  assert.equal(report.status, 0, report.stderr);
  // Nothing was up, so the reported fail could not run.
  assert.match(report.stdout, /^C1 {2}~ {2}claim C1: could not run, server was down at the precheck/m);

  assert.match(sh('--base', 'report').stderr, /no base is up/);
  assert.equal(sh('compare', 'run').status, 1);

  // A base whose worktree folder is gone still gets its cleanup run.
  mkdirSync(join(repo, '.verify', 'base'));
  writeFileSync(join(repo, '.verify', 'base', 'worktree'), join(repo, 'no-such-worktree') + '\n');
  writeFileSync(join(repo, '.verify', 'base', 'state.env'), 'PORT=1\nCDP_PORT=1\nAPP=@notesgraph/none\nAPI_TARGET=\n');
  const down = sh('compare', 'down');
  assert.equal(down.status, 0, down.stderr);
  assert.doesNotMatch(down.stderr, /FAIL/);
  assert.equal(readdirSync(join(repo, '.verify')).includes('base'), false);
});

test('compare reads both sides of a run and labels every check', () => {
  const run = runDir();
  const base = join(run, 'base');
  mkdirSync(join(base, '001-after-1'), { recursive: true });
  writeFileSync(join(base, '001-after-1', 'after-1.png'), 'png');
  writeFileSync(join(base, 'base.txt'), 'ref merge-base with origin/stage\nsha 0123456789abcdef\n');
  const checks = [check('A'), check('B', { intent: 'preserves' }), check('C')];
  writeFileSync(join(run, 'checks.json'), JSON.stringify({ checks }));
  const pass = id => ({ id, outcome: 'pass', observed: 'saw it', proofSeen: true, evidence: [shot] });
  const fail = id => ({ id, outcome: 'fail', observed: 'missing', evidence: [shot] });
  writeFileSync(join(run, 'results.json'), JSON.stringify({ results: [pass('A'), fail('B'), pass('C')] }));
  writeFileSync(join(run, 'precheck.json'), JSON.stringify(allUp));
  writeFileSync(join(base, 'results.json'), JSON.stringify({ results: [pass('A'), pass('B')] }));
  writeFileSync(join(base, 'precheck.json'), JSON.stringify(allUp));

  const out = compareRun(run);
  assert.match(out, /^Compare against base 0123456789ab \(merge-base with origin\/stage\)$/m);
  assert.match(out, /^A {2}proves nothing {2}claim A: /m);
  assert.match(out, /^B {2}regression {6}claim B: /m);
  assert.match(out, /^C {2}no conclusion {3}claim C: could not run on base: no result was recorded for this check$/m);
  assert.match(out, /^1 regression, 0 pre-existing, 1 proves nothing, 0 intended, 0 fixed, 0 held, 1 no conclusion$/m);
  assert.equal(readFileSync(join(run, 'compare.md'), 'utf8'), out);

  // A base that never came up concludes nothing about any check.
  writeFileSync(join(base, 'could-not-run.txt'), 'dev servers are turned off here\n');
  const down = compareRun(run);
  assert.match(down, /^A {2}no conclusion {3}claim A: base could not run: dev servers are turned off here$/m);
  assert.match(down, /^0 regression, .* 3 no conclusion$/m);
});
