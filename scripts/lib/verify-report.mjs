#!/usr/bin/env node
// The report of a scripts/verify-app.sh run: each check's verdict, the four
// answers (Proven, Behaviour, Ran, Covered) kept apart, and what was not
// checked. Also the changed-file coverage, and compare's replay on the base
// app and its labels.
//
//   node scripts/lib/verify-report.mjs report <runDir> <repo>      # prints it, writes report.md
//   node scripts/lib/verify-report.mjs coverage <runDir> <repo>    # changed files and their checks
//   node scripts/lib/verify-report.mjs precheck-write <runDir> <part>=ok|down ...
//   node scripts/lib/verify-report.mjs base <repo> [branch]          # "<sha>\t<label>" of the merge-base
//   node scripts/lib/verify-report.mjs record <drive.jsonl> <check> <exit status> <verify-app.sh args...>
//   node scripts/lib/verify-report.mjs replay <runDir> <verify-app.sh> [check ...]
//   node scripts/lib/verify-report.mjs compare <runDir>             # prints it, writes compare.md
//
// The base for changed files is the merge-base of HEAD with $VERIFY_BASE, or
// else with origin/stage, origin/main or main.
//
// What the run folder holds besides the shots:
//   checks.json    {"checks": [{"id", "title", "intent": "changes"|"preserves", "needs": ["backend", ...]}]}
//   claims.json    {"<check id>": ["<changed file>", ...]}
//   results.json   {"results": [{"id", "outcome": "pass"|"fail"|"could-not-run", "observed",
//                   "proofSeen", "evidence": ["<file in the run folder>", ...]}],
//                   "notChecked": [{"what", "why"}]}
//   precheck.json  which parts answered when the run started (verify-app.sh precheck)
//   drive.jsonl    the commands each check ran (verify-app.sh check <id>), for compare
//   base/          compare's side: the base app's shots, drive.log, results.json
//
// Ported from Opslane Verify (https://github.com/opslane/verify at f7ed07b:
// pipeline/src/lib/verdict.ts, classify-run.ts, evidence.ts, changed-files.ts,
// text.ts; scripts/precheck.sh, scripts/compare.sh). MIT License, Copyright (c)
// 2026 Opslane.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every check drives this checkout's dev server through its debug Chrome.
const ALWAYS_NEEDED = ['server', 'chrome'];
const OUTCOMES = new Set(['pass', 'fail', 'could-not-run']);
const INTENTS = new Set(['changes', 'preserves']);
const ID = /^[A-Za-z0-9._-]+$/;

// A file is a test if its name says so or it sits in a test folder; changing
// a test is not a behaviour change to verify.
const TEST_FILE = new RegExp(
  [
    String.raw`(\.|_)(test|spec)\.[cm]?[jt]sx?$`,
    String.raw`\.snap$`,
    String.raw`_test\.go$`,
    String.raw`(^|/)test_[^/]*\.py$`,
    String.raw`(^|/)(__tests__|__mocks__|__snapshots__|tests?|spec)/`,
  ].join('|')
);

// Files the run writes about itself: citing one proves nothing.
const RUN_OUTPUTS = new Set([
  '.console-offset',
  'base.txt',
  'checks.json',
  'claims.json',
  'compare.md',
  'could-not-run.txt',
  'coverage.json',
  'drive.jsonl',
  'drive.log',
  'index.tsv',
  'precheck.json',
  'replay.json',
  'report.md',
  'result.txt',
  'results.json',
]);
const RUN_FOLDERS = /^(prechecks|base)(\/|$)/i;

// Text from a results file lands in a report a person trusts: a newline
// becomes a space and other control characters a visible escape, so no
// observation can print a line of its own.
export function sanitizeLine(text) {
  return String(text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ch =>
    ch === '\n' ? ' ' : `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const isTestFile = path => TEST_FILE.test(path);

// `git diff --name-only` output as the sorted behaviour files, tests left out.
export function behaviourFiles(stdout) {
  const names = stdout
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !isTestFile(line));
  return [...new Set(names)].sort();
}

// Paths as written: by default git quotes a name with non-ASCII bytes.
const git = (repo, args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

// The merge-base of HEAD with the given branch, or with the first of
// origin/stage, origin/main and main that has one.
export function resolveBase(repo, ref) {
  if (ref && ref.startsWith('-')) throw new Error(`a base is a revision, not ${ref}`);
  const refs = ref ? [ref] : ['origin/stage', 'origin/main', 'main'];
  for (const r of refs) {
    try {
      return { sha: git(repo, ['merge-base', 'HEAD', r]), label: `merge-base with ${r}` };
    } catch {
      // try the next one
    }
  }
  throw new Error(`no merge-base of HEAD with ${refs.join(', ')} in ${repo}; set VERIFY_BASE to a branch`);
}

// What the checkout changed since the base: commits, staged and unstaged
// edits, removals and untracked files.
export function changedFiles(repo, sha) {
  return behaviourFiles(
    [git(repo, ['diff', '--name-only', sha]), git(repo, ['ls-files', '--others', '--exclude-standard'])].join('\n')
  );
}

// Which checks claim each changed file. The claims are the check writer's
// judgment; a wrong one shows up as a file with no check.
export function coverage(changed, claims, checkIds) {
  const known = new Set(checkIds);
  const byFile = new Map(changed.map(file => [file, new Set()]));
  for (const [id, files] of Object.entries(claims)) {
    if (!known.has(id)) continue;
    for (const file of files) byFile.get(file)?.add(id);
  }
  const files = changed.map(file => ({ file, checks: [...byFile.get(file)].sort() }));
  return {
    files,
    uncovered: files.filter(f => f.checks.length === 0).map(f => f.file),
    unknownClaims: Object.keys(claims)
      .filter(id => !known.has(id))
      .sort(),
  };
}

export function validateChecks(value) {
  if (typeof value !== 'object' || value === null || !Array.isArray(value.checks)) {
    return ['checks.json must hold a checks array'];
  }
  const problems = [];
  const seen = new Set();
  value.checks.forEach((check, i) => {
    if (typeof check !== 'object' || check === null) return problems.push(`checks[${i}] must be an object`);
    const { id } = check;
    if (typeof id !== 'string' || !ID.test(id)) {
      return problems.push(`checks[${i}] needs an id of letters, digits, . _ - (got ${JSON.stringify(id)})`);
    }
    if (seen.has(id)) problems.push(`check ${id} is listed twice`);
    seen.add(id);
    if (typeof check.title !== 'string' || !check.title.trim()) problems.push(`check ${id} needs a title`);
    if (!INTENTS.has(check.intent)) {
      problems.push(`check ${id}: intent must be changes or preserves, got ${JSON.stringify(check.intent)}`);
    }
    if (check.needs !== undefined && !(Array.isArray(check.needs) && check.needs.every(n => typeof n === 'string'))) {
      problems.push(`check ${id}: needs must be an array of part names, e.g. ["backend"]`);
    }
  });
  return problems;
}

// results.json is written by hand: a typo'd outcome must fail loudly, not
// fall into a verdict it wasn't meant to have.
export function validateResults(value) {
  if (typeof value !== 'object' || value === null || !Array.isArray(value.results)) {
    return ['results.json must hold a results array'];
  }
  const problems = [];
  value.results.forEach((result, i) => {
    if (typeof result !== 'object' || result === null) return problems.push(`results[${i}] must be an object`);
    if (typeof result.id !== 'string' || !result.id) problems.push(`results[${i}] needs a string id`);
    if (!OUTCOMES.has(result.outcome)) {
      problems.push(`results[${i}] outcome must be pass|fail|could-not-run, got ${JSON.stringify(result.outcome)}`);
    }
    if (typeof result.observed !== 'string') problems.push(`results[${i}] needs a string observed`);
    if (result.proofSeen !== undefined && typeof result.proofSeen !== 'boolean') {
      problems.push(`results[${i}] proofSeen must be true or false`);
    }
    if (
      result.evidence !== undefined &&
      !(Array.isArray(result.evidence) && result.evidence.every(e => typeof e === 'string'))
    ) {
      problems.push(`results[${i}] evidence must be an array of paths in the run folder`);
    }
  });
  if (
    value.notChecked !== undefined &&
    !(
      Array.isArray(value.notChecked) &&
      value.notChecked.every(e => typeof e?.what === 'string' && typeof e?.why === 'string')
    )
  ) {
    problems.push('notChecked must be an array of {"what", "why"}');
  }
  return problems;
}

function validateClaims(value) {
  const ok =
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(files => Array.isArray(files) && files.every(f => typeof f === 'string'));
  return ok ? [] : ['claims.json must map each check id to an array of changed files'];
}

// The parts a check depends on: the server and Chrome always, plus its needs.
export function dependsOn(check) {
  const needs = (check.needs ?? []).map(n => n.trim().toLowerCase()).filter(n => n && n !== 'nothing');
  return [...new Set([...ALWAYS_NEEDED, ...needs])];
}

function evidenceProblem(root, raw) {
  if (!raw.trim() || isAbsolute(raw)) return 'not a path in the run folder';
  const rel = relative(root, resolve(root, raw)).split(sep).join('/');
  if (!rel || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return 'outside the run folder';
  // Any case: a Mac's disk finds Results.json as results.json.
  if (RUN_OUTPUTS.has(rel.toLowerCase()) || RUN_FOLDERS.test(rel)) return 'the run writes it about itself';
  let walked = root;
  for (const segment of rel.split('/')) {
    walked = join(walked, segment);
    let stat;
    try {
      stat = lstatSync(walked);
    } catch {
      return 'file does not exist';
    }
    if (stat.isSymbolicLink()) return 'a symlink';
  }
  const stat = statSync(walked);
  if (!stat.isFile()) return 'not a file';
  if (stat.size === 0) return 'empty file';
  return null;
}

// The named evidence files that are real files of this run; the rest are
// rejected with the reason. The results file's word is never taken for it.
export function resolveEvidence(runDir, paths) {
  const root = realpathSync(runDir);
  const files = [];
  const rejected = [];
  for (const raw of paths) {
    const why = evidenceProblem(root, raw);
    if (why) rejected.push({ path: raw, why });
    else files.push(relative(root, resolve(root, raw)).split(sep).join('/'));
  }
  return { files, rejected };
}

// One verdict per check, in the checks' order: proven, failed, not-proven
// or could-not-run. A down part the check needs overrides whatever was
// reported: the check could not run, it did not fail.
export function classify(runDir, checks, results, precheck) {
  const parts = precheck?.parts ?? {};
  const byId = new Map();
  for (const result of results) if (!byId.has(result.id)) byId.set(result.id, result);
  return checks.map(check => {
    const needs = dependsOn(check);
    const unprobed = needs.filter(p => parts[p] !== 'ok' && parts[p] !== 'down');
    const row = { id: check.id, title: check.title, intent: check.intent, needs, unprobed, files: [], rejected: [] };
    const down = needs.find(p => parts[p] === 'down');
    if (down) {
      const log = `prechecks/${down}.log`;
      return {
        ...row,
        outcome: 'could-not-run',
        verdict: 'could-not-run',
        observed: `${down} was down at the precheck`,
        files: existsSync(join(runDir, log)) ? [log] : [],
      };
    }
    const reported = byId.get(check.id);
    if (!reported) {
      return { ...row, outcome: 'could-not-run', verdict: 'could-not-run', observed: 'no result was recorded for this check' };
    }
    const { files, rejected } = resolveEvidence(runDir, reported.evidence ?? []);
    let observed = reported.observed;
    let verdict;
    let reason;
    if (reported.outcome === 'could-not-run') {
      if (observed.trim()) verdict = 'could-not-run';
      else [verdict, reason] = ['not-proven', 'reported could not run, no reason'];
    } else if (reported.outcome === 'pass') {
      if (!files.length) [verdict, reason] = ['not-proven', 'reported pass, no evidence file'];
      else if (reported.proofSeen !== true) [verdict, reason] = ['not-proven', 'reported pass, its proof not seen'];
      else verdict = 'proven';
    } else {
      if (files.length) verdict = 'failed';
      else [verdict, reason] = ['not-proven', 'reported fail, no evidence file'];
      if (unprobed.length) {
        observed += ` (the failure may be environmental: ${unprobed.join(', ')} ${unprobed.length === 1 ? 'was' : 'were'} never health-checked)`;
      }
    }
    return { ...row, outcome: reported.outcome, verdict, reason, observed, files, rejected };
  });
}

export function summarise(classified, cov) {
  const count = verdict => classified.filter(r => r.verdict === verdict).length;
  const outcomes = outcome => classified.filter(r => r.outcome === outcome).length;
  return {
    proven: count('proven'),
    failed: count('failed'),
    notProven: count('not-proven'),
    couldNotRun: count('could-not-run'),
    // Behaviour and Ran count what was reported (after the precheck), apart
    // from the verdicts.
    behaviour: { passed: outcomes('pass'), failed: outcomes('fail') },
    ran: { total: classified.length, couldNotRun: outcomes('could-not-run') },
    covered: { checks: classified.length, changed: cov.files.length, uncovered: cov.uncovered.length },
  };
}

export function headline(summary) {
  let line = `${summary.proven} of ${summary.ran.total} proven.`;
  if (summary.couldNotRun) line += ` ${summary.couldNotRun} could not run.`;
  if (summary.failed) line += ` ${summary.failed} failed.`;
  if (summary.notProven) line += ` ${summary.notProven} not proven.`;
  return summary.ran.total > 0 && summary.proven === summary.ran.total ? `PASS: ${line}` : line;
}

const MARK = { proven: '✔', failed: '✘', 'not-proven': '~', 'could-not-run': '~' };

function checkLine(r, width) {
  const observed = r.observed.trim();
  let detail;
  if (r.verdict === 'proven') detail = observed;
  else if (r.verdict === 'failed') detail = `failed, ${observed}`;
  else if (r.verdict === 'could-not-run') detail = `could not run, ${observed}`;
  else detail = `not proven (${r.reason})${observed ? `: ${observed}` : ''}`;
  let line = `${r.id.padEnd(width)}  ${MARK[r.verdict]}  ${r.title}: ${detail}`;
  if (r.files.length) line += ` [evidence: ${r.files.join(', ')}]`;
  if (r.rejected.length) line += ` [rejected: ${r.rejected.map(x => `${x.path} (${x.why})`).join(', ')}]`;
  return line;
}

// Everything the run did not look at, always: the results file's own list,
// changed files no check claims, parts no probe covers, and claims by an id
// that is no check.
export function notCheckedList(classified, cov, notChecked) {
  const entries = [...notChecked];
  for (const file of cov.uncovered) entries.push({ what: file, why: 'no check claims this changed file' });
  const unprobed = new Map();
  for (const r of classified) for (const part of r.unprobed) unprobed.set(part, [...(unprobed.get(part) ?? []), r.id]);
  for (const [part, ids] of unprobed) {
    entries.push({
      what: part,
      why: `never health-checked (no probe); ${ids.join(', ')} ${ids.length === 1 ? 'needs' : 'need'} it`,
    });
  }
  for (const id of cov.unknownClaims) entries.push({ what: `claims ${id}`, why: 'no such check; its files count for nothing' });
  return entries;
}

export function renderReport({ classified, coverage: cov, notChecked, base }) {
  const summary = summarise(classified, cov);
  const width = Math.max(0, ...classified.map(r => r.id.length));
  const { covered } = summary;
  const axes = [
    ['Proven', `${summary.proven} of ${summary.ran.total}`],
    ['Behaviour', `${summary.behaviour.passed} passed, ${summary.behaviour.failed} failed`],
    ['Ran', `${plural(summary.ran.total, 'check')}, ${summary.ran.couldNotRun} could not run`],
    [
      'Covered',
      `${plural(covered.checks, 'check')}, ${plural(covered.changed, 'changed file')} since ${base}, ${covered.uncovered} with no check`,
    ],
  ].map(([label, text]) => `${label.padEnd(11)}${text}`);
  const entries = notCheckedList(classified, cov, notChecked);
  const whatWidth = Math.max(0, ...entries.map(e => sanitizeLine(e.what).length));
  const notCheckedLines = entries.length
    ? entries.map(e => `  ${sanitizeLine(e.what).padEnd(whatWidth)}  ${e.why}`)
    : ['  (nothing)'];
  return [
    headline(summary),
    '',
    ...classified.map(r => checkLine(r, width)),
    '',
    ...axes,
    '',
    'Not checked',
    ...notCheckedLines,
  ]
    .map(sanitizeLine)
    .join('\n')
    .concat('\n');
}

function readJson(file, what) {
  if (!existsSync(file)) throw new Error(`no ${what} in this run: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${file} is not JSON: ${err.message}`);
  }
}

function checked(value, problems, file) {
  if (problems.length) throw new Error(`${file} is not valid:\n  ${problems.join('\n  ')}`);
  return value;
}

function readChecks(runDir) {
  const file = join(runDir, 'checks.json');
  const value = readJson(file, 'checks.json');
  return checked(value, validateChecks(value), file).checks;
}

function readResults(dir) {
  const file = join(dir, 'results.json');
  const value = readJson(file, 'results.json');
  return checked(value, validateResults(value), file);
}

function readClaims(runDir) {
  const file = join(runDir, 'claims.json');
  if (!existsSync(file)) return null;
  const value = readJson(file, 'claims.json');
  return checked(value, validateClaims(value), file);
}

function readPrecheck(dir) {
  const file = join(dir, 'precheck.json');
  if (!existsSync(file)) {
    throw new Error(`no precheck.json in ${dir}: run scripts/verify-app.sh precheck before the report`);
  }
  return readJson(file, 'precheck.json');
}

function runCoverage(runDir, repo, ref, checkIds) {
  const base = resolveBase(repo, ref);
  const claims = readClaims(runDir);
  const cov = coverage(changedFiles(repo, base.sha), claims ?? {}, checkIds);
  return { base, claims, cov };
}

export function reportRun(runDir, repo, ref = process.env.VERIFY_BASE || undefined) {
  const checks = readChecks(runDir);
  const { results, notChecked = [] } = readResults(runDir);
  const precheck = readPrecheck(runDir);
  const ids = checks.map(c => c.id);
  const { base, claims, cov } = runCoverage(runDir, repo, ref, ids);
  const extra = [...notChecked];
  if (!claims) extra.push({ what: 'claims.json', why: 'missing, so no changed file is mapped to a check' });
  for (const id of new Set(results.map(r => r.id))) {
    if (!ids.includes(id)) extra.push({ what: `result ${id}`, why: 'no such check in checks.json; not counted' });
  }
  const text = renderReport({
    classified: classify(runDir, checks, results, precheck),
    coverage: cov,
    notChecked: extra,
    base: `${base.sha.slice(0, 12)} (${base.label})`,
  });
  writeFileSync(join(runDir, 'report.md'), text);
  return text;
}

export function coverageRun(runDir, repo, ref = process.env.VERIFY_BASE || undefined) {
  const checksFile = join(runDir, 'checks.json');
  const ids = existsSync(checksFile) ? readChecks(runDir).map(c => c.id) : [];
  const { base, claims, cov } = runCoverage(runDir, repo, ref, ids);
  writeFileSync(join(runDir, 'coverage.json'), JSON.stringify({ base, ...cov }, null, 2) + '\n');
  const width = Math.max(0, ...cov.files.map(f => f.file.length));
  const lines = [
    `Changed since ${base.sha.slice(0, 12)} (${base.label}), tests left out: ${plural(cov.files.length, 'file')}`,
    ...cov.files.map(f => `  ${f.file.padEnd(width)}  ${f.checks.length ? f.checks.join(', ') : 'no check'}`),
    `${cov.uncovered.length} with no check`,
  ];
  if (!ids.length) lines.push(`no checks.json in ${runDir}: every file counts as having no check`);
  if (!claims) lines.push(`no claims.json in ${runDir}: map each check id to the changed files it covers`);
  for (const id of cov.unknownClaims) lines.push(`claims.json names ${id}, which is no check in checks.json`);
  return lines.map(sanitizeLine).join('\n') + '\n';
}

// Labels from upstream's compare.sh: fails only here is a regression, fails
// on base too is not this change's doing, and a changes check that passes on
// base too would have passed before the change, so it proves nothing.
export function compareLabel(intent, here, base) {
  const settled = v => v === 'proven' || v === 'failed';
  const blocked = (v, where) =>
    v === undefined ? `no result ${where}` : `${v === 'could-not-run' ? 'could not run' : 'not proven'} ${where}`;
  if (!settled(base)) return { label: 'no conclusion', why: blocked(base, 'on base'), side: 'base' };
  if (!settled(here)) return { label: 'no conclusion', why: blocked(here, 'here'), side: 'here' };
  if (here === 'failed') {
    return base === 'failed'
      ? { label: 'pre-existing', why: "fails on base too, so it is not this change's doing (an older bug, the check or the harness)" }
      : { label: 'regression', why: 'passes on base, fails here' };
  }
  if (base === 'proven') {
    return intent === 'changes'
      ? { label: 'proves nothing', why: 'a changes check that passes on base too: it would have passed before the change' }
      : { label: 'held', why: 'passes on base and here, as a preserves check should' };
  }
  return intent === 'changes'
    ? { label: 'intended', why: 'fails on base, passes here: the difference the change made' }
    : { label: 'fixed', why: 'a preserves check that fails on base: its baseline was wrong, or base was broken' };
}

const LABELS = ['regression', 'pre-existing', 'proves nothing', 'intended', 'fixed', 'held', 'no conclusion'];

export function compareRun(runDir) {
  const baseDir = join(runDir, 'base');
  if (!existsSync(baseDir)) throw new Error(`no base side in ${runDir}: run scripts/verify-app.sh compare up`);
  const info = Object.fromEntries(
    (existsSync(join(baseDir, 'base.txt')) ? readFileSync(join(baseDir, 'base.txt'), 'utf8') : '')
      .split('\n')
      .filter(Boolean)
      .map(line => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)])
  );
  const checks = readChecks(runDir);
  const here = classify(runDir, checks, readResults(runDir).results, readPrecheck(runDir));
  const downFile = join(baseDir, 'could-not-run.txt');
  const down = existsSync(downFile) ? readFileSync(downFile, 'utf8').trim() : null;
  const base = down
    ? null
    : new Map(classify(baseDir, checks, readResults(baseDir).results, readPrecheck(baseDir)).map(r => [r.id, r]));
  const width = Math.max(0, ...checks.map(c => c.id.length));
  const counts = Object.fromEntries(LABELS.map(l => [l, 0]));
  const rows = here.map(h => {
    if (down) {
      counts['no conclusion']++;
      return `${h.id.padEnd(width)}  ${'no conclusion'.padEnd(14)}  ${h.title}: base could not run: ${down}`;
    }
    const b = base.get(h.id);
    const { label, why, side } = compareLabel(h.intent, h.verdict, b.verdict);
    counts[label]++;
    const blocker = side === 'base' ? b : side === 'here' ? h : null;
    const because = blocker ? `: ${blocker.reason ?? blocker.observed}` : '';
    return `${h.id.padEnd(width)}  ${label.padEnd(14)}  ${h.title}: ${why}${because}`;
  });
  const text = [
    `Compare against base ${(info.sha ?? 'unknown').slice(0, 12)} (${info.ref ?? 'unknown ref'})`,
    '',
    ...rows,
    '',
    LABELS.map(l => `${counts[l]} ${l}`).join(', '),
  ]
    .map(sanitizeLine)
    .join('\n')
    .concat('\n');
  writeFileSync(join(runDir, 'compare.md'), text);
  return text;
}

export function record(file, check, status, args) {
  appendFileSync(file, JSON.stringify({ check, status: Number(status), args }) + '\n');
}

const display = args => sanitizeLine(args.join(' ')).slice(0, 300);

// Run each recorded command of the given checks (all when none are given)
// on the base app, in the order they ran here. A check stops at the first
// command that fails on base after succeeding here; the next check still
// runs.
export function replay(runDir, script, ids, log = console.log) {
  const file = join(runDir, 'drive.jsonl');
  const steps = existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
    : [];
  for (const id of ids) {
    if (!steps.some(s => s.check === id)) throw new Error(`nothing recorded for ${id} in ${file}`);
  }
  const chosen = ids.length ? steps.filter(s => ids.includes(s.check)) : steps;
  if (!chosen.length) {
    throw new Error(`nothing recorded in ${file}: start each check with scripts/verify-app.sh check <id>`);
  }
  const status = {};
  const out = [];
  for (const { check, status: here = 0, args } of chosen) {
    const s = (status[check] ??= { total: 0, ran: 0 });
    s.total++;
    if (s.stopped) continue;
    log(`${check}: ${display(args)}`);
    const res = spawnSync('bash', [script, '--base', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    out.push(`## ${check}: ${display(args)}\n${res.stdout}${res.stderr}`);
    if (res.status === 0 || here !== 0) {
      s.ran++;
      continue;
    }
    const why = (res.stderr || res.stdout).trim().split('\n').at(-1) ?? '';
    s.stopped = `${display(args)} exited ${res.status ?? res.signal}: ${sanitizeLine(why)}`;
    log(`  stopped: ${s.stopped}`);
  }
  // A later replay of some checks keeps what earlier ones found for the rest.
  appendFileSync(join(runDir, 'base', 'drive.log'), out.join('\n') + '\n');
  const statusFile = join(runDir, 'base', 'replay.json');
  const earlier = existsSync(statusFile) ? JSON.parse(readFileSync(statusFile, 'utf8')) : {};
  writeFileSync(statusFile, JSON.stringify({ ...earlier, ...status }, null, 2) + '\n');
  return status;
}

function main(argv) {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'report': {
      const [runDir, repo] = args;
      if (!runDir || !repo) throw new Error('report <runDir> <repo>');
      process.stdout.write(reportRun(runDir, repo));
      return;
    }
    case 'coverage': {
      const [runDir, repo] = args;
      if (!runDir || !repo) throw new Error('coverage <runDir> <repo>');
      process.stdout.write(coverageRun(runDir, repo));
      return;
    }
    case 'precheck-write': {
      const [runDir, ...pairs] = args;
      if (!runDir || !pairs.length) throw new Error('precheck-write <runDir> <part>=ok|down ...');
      const parts = Object.fromEntries(pairs.map(p => p.split('=')));
      writeFileSync(
        join(runDir, 'precheck.json'),
        JSON.stringify({ at: new Date().toISOString(), parts }, null, 2) + '\n'
      );
      return;
    }
    case 'record': {
      const [file, check, status, ...rest] = args;
      if (!file || !check || !/^\d+$/.test(status ?? '') || !rest.length) {
        throw new Error('record <drive.jsonl> <check> <exit status> <args...>');
      }
      record(file, check, status, rest);
      return;
    }
    case 'base': {
      const [repo, ref] = args;
      if (!repo) throw new Error('base <repo> [branch]');
      const base = resolveBase(repo, ref || process.env.VERIFY_BASE || undefined);
      console.log(`${base.sha}\t${base.label}`);
      return;
    }
    case 'replay': {
      const [runDir, script, ...ids] = args;
      if (!runDir || !script) throw new Error('replay <runDir> <verify-app.sh> [check ...]');
      const status = replay(runDir, script, ids);
      for (const [id, s] of Object.entries(status)) {
        console.log(`${id}: ran ${s.ran} of ${s.total}${s.stopped ? `; stopped at ${s.stopped}` : ''}`);
      }
      return;
    }
    case 'compare': {
      const [runDir] = args;
      if (!runDir) throw new Error('compare <runDir>');
      process.stdout.write(compareRun(runDir));
      return;
    }
    default:
      throw new Error('usage: verify-report.mjs report | coverage | precheck-write | record | replay | compare');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
