// Mutation check: plant one small defect at a time in a copy of the checkout,
// run the tests on each, and count how many the tests noticed. A defect they
// did not notice is a survivor: either the tests miss it, or the edit changes
// nothing a person could see. Only a reader can tell which, so every survivor
// is listed.
//
// Adapted from DeadInternetStudios/100x-engineer-skill lib/mutate.mjs (MIT,
// Copyright (c) DeadInternetStudios): the tokenizer, the edit sites and the
// measure loop. What changed here: edits are planted only on the lines a
// branch changed, the test command is given, and there is no verify ledger.
//
// It never writes in the checkout: the copy is under the system's temp folder
// and is removed when it is done.
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULTS = { max: 300, seed: 1, base: 'origin/stage' };

export const JS_FILE = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/i;
export const TEST_FILE =
  /(?:^|\/)(?:__tests__|__mocks__|tests?)\/|\.(?:spec|test|stories)\.[^/]+$|\.d\.[cm]?ts$/;
const SYNTAX_CHECKED = /\.(?:mjs|cjs|js)$/i;
const BIGGEST_FILE = 400 * 1024;

// ---- Reading JavaScript well enough to leave strings, comments, regular expressions and template text alone. ----
const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
const KEYWORDS_BEFORE_VALUE = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'import', 'export', 'default', 'function', 'if', 'while', 'for', 'switch', 'with', 'var', 'let', 'const']);
const REGEX_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '=>', '==', '===', '!=', '!==', '&&', '||', '??', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&&=', '||=', '??=', '&=', '|=', '^=', '**', '**=', '<<', '>>', '>>>', '<<=', '>>=', '>>>=', '...']);
// A / after the ) that closes one of these heads starts a regular expression.
const CONTROL_HEADS = new Set(['if', 'while', 'for', 'with']);
// Inside a ${} a / starts a regular expression after one of these characters.
const REGEX_AFTER_CHARS = '(,=:[!&|?{;>';
const NUMBER = /0[xX][0-9a-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y;
const IDENT = /[\p{ID_Start}$_#][\p{ID_Continue}$‌‍]*/uy;
const SPACE = /\s/;

function skipString(source, at) {
  const quote = source[at];
  let j = at + 1;
  while (j < source.length && source[j] !== quote && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
  return Math.min(source[j] === quote ? j + 1 : j, source.length);
}

function skipBraces(source, at) {
  let depth = 0;
  let j = at;
  // The last character that is not white space: it tells a regular expression from a division.
  let last = '';
  while (j < source.length) {
    const c = source[j];
    if (c === "'" || c === '"') { j = skipString(source, j); last = c; continue; }
    if (c === '`') { j = skipTemplate(source, j); last = c; continue; }
    if (c === '/' && source[j + 1] === '/') { while (j < source.length && source[j] !== '\n') j += 1; continue; }
    if (c === '/' && source[j + 1] === '*') { const end = source.indexOf('*/', j + 2); j = end === -1 ? source.length : end + 2; continue; }
    if (c === '/' && (last === '' || REGEX_AFTER_CHARS.includes(last))) {
      const end = skipRegex(source, j);
      if (end > j) { j = end; last = ')'; continue; }
    }
    if (c === '{') depth += 1;
    else if (c === '}') { depth -= 1; if (depth === 0) return j + 1; }
    if (!SPACE.test(c)) last = c;
    j += 1;
  }
  return source.length;
}

function skipTemplate(source, at) {
  let j = at + 1;
  while (j < source.length) {
    const c = source[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '`') return j + 1;
    if (c === '$' && source[j + 1] === '{') { j = skipBraces(source, j + 1); continue; }
    j += 1;
  }
  return source.length;
}

function skipRegex(source, at) {
  let inClass = false;
  for (let j = at + 1; j < source.length; j += 1) {
    const c = source[j];
    if (c === '\n') return at;
    if (c === '\\') { j += 1; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '/') { let end = j + 1; while (/[a-z]/i.test(source[end] ?? '')) end += 1; return end; }
  }
  return at;
}

// Tokens carry their offsets, so an edit replaces one span. A template literal
// is one token, so what is inside a ${} is never edited.
export function tokenize(source) {
  const tokens = [];
  const push = (type, start, end) => tokens.push({ type, text: source.slice(start, end), start, end });
  // For each open (: does it belong to if, while, for or with, and not to a call such as x.while(y)?
  const heads = [];
  const isHead = () => {
    let k = tokens.length - 2;
    if (tokens[k]?.text === 'await' && tokens[k - 1]?.text === 'for') k -= 1;
    return tokens[k]?.type === 'ident' && CONTROL_HEADS.has(tokens[k].text) && !(tokens[k - 1]?.type === 'punct' && (tokens[k - 1].text === '.' || tokens[k - 1].text === '?.'));
  };
  let i = source.startsWith('#!') ? source.indexOf('\n') : 0;
  if (i === -1) i = source.length;
  while (i < source.length) {
    const c = source[i];
    if (SPACE.test(c)) { i += 1; continue; }
    if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end === -1 ? source.length : end + 2; continue; }
    if (c === "'" || c === '"') { const end = skipString(source, i); push('string', i, end); i = end; continue; }
    if (c === '`') { const end = skipTemplate(source, i); push('template', i, end); i = end; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      NUMBER.lastIndex = i;
      const found = NUMBER.exec(source);
      if (found) { push('number', i, i + found[0].length); i += found[0].length; continue; }
    }
    IDENT.lastIndex = i;
    const word = IDENT.exec(source);
    if (word) { push('ident', i, i + word[0].length); i += word[0].length; continue; }
    if (c === '/') {
      const before = tokens[tokens.length - 1];
      const regexHere = !before || (before.type === 'punct' && (REGEX_AFTER.has(before.text) || before.head === true)) || (before.type === 'ident' && KEYWORDS_BEFORE_VALUE.has(before.text));
      const end = regexHere ? skipRegex(source, i) : i;
      if (end > i) { push('regex', i, end); i = end; continue; }
    }
    const text = PUNCT.find(punct => source.startsWith(punct, i)) ?? c;
    push('punct', i, i + text.length);
    if (text === '(') heads.push(isHead());
    else if (text === ')') tokens[tokens.length - 1].head = heads.pop() ?? false;
    i += text.length;
  }
  return tokens;
}

const lineStarts = source => { const starts = [0]; for (let i = 0; i < source.length; i += 1) if (source[i] === '\n') starts.push(i + 1); return starts; };
const lineAt = (starts, offset) => { let low = 0; let high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= offset) low = mid; else high = mid - 1; } return low + 1; };

const opens = token => token?.type === 'punct' && (token.text === '(' || token.text === '[' || token.text === '{');
const closes = token => token?.type === 'punct' && (token.text === ')' || token.text === ']' || token.text === '}');

// The index of the token that closes the bracket opened at index, or -1.
function closer(tokens, index) {
  let depth = 0;
  for (let i = index; i < tokens.length; i += 1) {
    if (opens(tokens[i])) depth += 1;
    else if (closes(tokens[i])) { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

// The first parameter of the function a statement sits in, or null.
function firstParameter(tokens, index) {
  let depth = 0;
  for (let j = index - 1; j >= 0; j -= 1) {
    const token = tokens[j];
    if (closes(token) && token.text === '}') { depth += 1; continue; }
    if (!(opens(token) && token.text === '{')) continue;
    if (depth > 0) { depth -= 1; continue; }
    const before = tokens[j - 1];
    if (before?.type === 'punct' && before.text === ')') {
      let nest = 0;
      let listOpen = -1;
      for (let k = j - 1; k >= 0; k -= 1) {
        if (closes(tokens[k])) nest += 1;
        else if (opens(tokens[k])) { nest -= 1; if (nest === 0) { listOpen = k; break; } }
      }
      const head = tokens[listOpen - 1];
      if (listOpen === -1 || (head?.type === 'ident' && ['if', 'for', 'while', 'switch', 'catch', 'with'].includes(head.text))) continue;
      const first = tokens[listOpen + 1];
      return first?.type === 'ident' && !KEYWORDS_BEFORE_VALUE.has(first.text) ? first.text : null;
    }
    if (before?.type === 'punct' && before.text === '=>') {
      const params = tokens[j - 2];
      if (params?.type === 'ident') return params.text;
      if (params?.type === 'punct' && params.text === ')') {
        let nest = 0;
        for (let k = j - 2; k >= 0; k -= 1) {
          if (closes(tokens[k])) nest += 1;
          else if (opens(tokens[k])) { nest -= 1; if (nest === 0) { const first = tokens[k + 1]; return first?.type === 'ident' ? first.text : null; } }
        }
      }
      return null;
    }
  }
  return null;
}

const COMPARE = { '<': '<=', '<=': '<', '>': '>=', '>=': '>', '===': '!==', '!==': '===', '==': '!=', '!=': '==' };
const LOGIC = { '&&': '||', '||': '&&' };
const ARITHMETIC = { '+': '-', '-': '+', '*': '/', '/': '*', '%': '*' };
const WORDLIKE = /^[\w-]+$/;
const endsOperand = token => token && (['number', 'string', 'template', 'regex'].includes(token.type) || (token.type === 'ident' && !KEYWORDS_BEFORE_VALUE.has(token.text)) || (token.type === 'punct' && (token.text === ')' || token.text === ']')));

const clip = (text, size = 100) => {
  const one = String(text).replace(/\s+/g, ' ').trim();
  return one.length <= size ? one : one.slice(0, size - 3) + '...';
};

// Every single edit the tool knows how to make on the lines `keep` accepts.
// Each is { file, op, start, end, from, to, line, col }: source[start, end) becomes `to`.
//   compare    < for <=, === for !==
//   logic      && for ||
//   arithmetic + for -, * for /
//   boolean    true for false
//   number     a count off by one
//   condition  an if or while that is always true or always false
//   operand    one test dropped from a chain of && or ||
//   throw      a refusal deleted, or turned into handing the first argument back
//   word       a quoted word swapped for another word the changed lines use
export function sitesOf(source, { file = '', keep = () => true } = {}) {
  const tokens = tokenize(source);
  const starts = lineStarts(source);
  const sites = [];
  const add = (op, start, end, replacement) => {
    const line = lineAt(starts, start);
    if (!keep(line) || source.slice(start, end) === replacement) return;
    sites.push({ file, op, start, end, from: source.slice(start, end), to: replacement, line, col: start - starts[line - 1] + 1 });
  };
  const inRegion = token => keep(lineAt(starts, token.start));
  const words = [...new Set(tokens.filter(token => token.type === 'string' && inRegion(token) && WORDLIKE.test(token.text.slice(1, -1))).map(token => token.text.slice(1, -1)))];

  tokens.forEach((token, index) => {
    const before = tokens[index - 1];
    const after = tokens[index + 1];
    if (token.type === 'punct') {
      if (COMPARE[token.text]) add('compare', token.start, token.end, COMPARE[token.text]);
      else if (LOGIC[token.text]) add('logic', token.start, token.end, LOGIC[token.text]);
      else if (ARITHMETIC[token.text] && endsOperand(before) && after) add('arithmetic', token.start, token.end, ARITHMETIC[token.text]);
      return;
    }
    if (token.type === 'number') {
      if (/^\d+(?:\.\d+)?$/.test(token.text) && !(before?.type === 'punct' && before.text === '.')) add('number', token.start, token.end, token.text === '0' ? '1' : token.text === '1' ? '0' : String(Number(token.text) + 1));
      return;
    }
    if (token.type === 'string') {
      const content = token.text.slice(1, -1);
      const moduleName = before?.text === 'from' || before?.text === 'import' || (before?.text === '(' && ['require', 'import'].includes(tokens[index - 2]?.text));
      if (WORDLIKE.test(content) && !moduleName) for (const other of words.filter(word => word !== content).slice(0, 6)) add('word', token.start, token.end, token.text[0] + other + token.text[0]);
      return;
    }
    if (token.type !== 'ident') return;
    if (token.text === 'true' || token.text === 'false') { add('boolean', token.start, token.end, token.text === 'true' ? 'false' : 'true'); return; }
    if ((token.text === 'if' || token.text === 'while') && after?.text === '(' && after.type === 'punct') {
      const close = closer(tokens, index + 1);
      if (close === -1 || close === index + 2) return;
      const inner = source.slice(after.end, tokens[close].start);
      for (const value of token.text === 'if' ? ['true', 'false'] : ['false']) if (inner.trim() !== value) add('condition', after.end, tokens[close].start, value);
      // One test dropped from a chain that uses one kind of operator at its top level.
      const joints = [];
      let depth = 0;
      for (let k = index + 2; k < close; k += 1) {
        const piece = tokens[k];
        if (opens(piece)) depth += 1;
        else if (closes(piece)) depth -= 1;
        else if (depth === 0 && piece.type === 'punct' && ['&&', '||', '??'].includes(piece.text)) joints.push(k);
      }
      if (joints.length && new Set(joints.map(k => tokens[k].text)).size === 1 && tokens[joints[0]].text !== '??') {
        const startOf = n => (n === 0 ? index + 2 : joints[n - 1] + 1);
        const endOf = n => (n === joints.length ? close - 1 : joints[n] - 1);
        for (let n = 0; n <= joints.length; n += 1) {
          if (n === 0) add('operand', tokens[startOf(0)].start, tokens[startOf(1)].start, '');
          else add('operand', tokens[endOf(n - 1)].end, tokens[endOf(n)].end, '');
        }
      }
      return;
    }
    if (token.text === 'throw') {
      // The statement runs to its semicolon, the end of its block, or the end of the line.
      let depth = 0;
      let end = -1;
      for (let k = index + 1; k < tokens.length; k += 1) {
        const piece = tokens[k];
        if (opens(piece)) depth += 1;
        else if (closes(piece)) { if (depth === 0) { end = tokens[k - 1].end; break; } depth -= 1; }
        else if (depth === 0 && piece.type === 'punct' && piece.text === ';') { end = piece.end; break; }
        else if (depth === 0 && source.slice(token.end, piece.start).includes('\n')) { end = tokens[k - 1].end; break; }
      }
      if (end === -1) end = tokens[tokens.length - 1].end;
      add('throw', token.start, end, ';');
      const param = firstParameter(tokens, index);
      if (param) add('throw', token.start, end, `return ${param};`);
    }
  });
  return sites;
}

export const apply = (source, site) => source.slice(0, site.start) + site.to + source.slice(site.end);

export function say(site) {
  const deletes = site.to === '' || (site.op === 'throw' && site.to === ';');
  return `${site.op}: ${deletes ? `delete ${clip(site.from)}` : `${clip(site.from)} becomes ${clip(site.to)}`}`;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A fixed sample: the same seed picks the same edits, so a number can be rerun.
export function sample(sites, max, seed = DEFAULTS.seed) {
  if (sites.length <= max) return sites.slice();
  const random = mulberry32(seed);
  const order = sites.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.slice(0, max).sort((a, b) => a - b).map(index => sites[index]);
}

// ---- The lines a branch changed. ----

// The lines each file has after `git diff -U0`, by file: added or changed, not deleted.
export function parseDiff(diff) {
  const changed = new Map();
  let file = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      const name = line.slice(4);
      file = name === '/dev/null' ? null : name.replace(/^b\//, '');
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !file) continue;
    const from = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (!changed.has(file)) changed.set(file, new Set());
    for (let n = from; n < from + count; n += 1) changed.get(file).add(n);
  }
  return changed;
}

const git = (root, args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

// The code lines changed since the branch left `base`, committed or not: JS and
// TS files only, not tests. Files the caller names narrow it further.
export function changedLines(root, base = DEFAULTS.base, only = []) {
  const from = git(root, ['merge-base', base, 'HEAD']).trim();
  const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', from, '--', ...only]);
  const changed = parseDiff(diff);
  for (const file of [...changed.keys()]) {
    if (!JS_FILE.test(file) || TEST_FILE.test(file) || !existsSync(join(root, file))) changed.delete(file);
  }
  return { from, changed };
}

// ---- Running the tests on a copy. ----

// The files git lists (tracked, and untracked but not ignored), with node_modules linked.
export function copyProject(root, dest) {
  const files = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  mkdirSync(dest, { recursive: true });
  for (const file of new Set(files)) {
    const from = join(root, file);
    let stat;
    try { stat = lstatSync(from); } catch { continue; } // deleted, not yet staged
    if (stat.isDirectory()) continue; // a submodule
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), join(dest, file));
    else cpSync(from, join(dest, file));
  }
  const modules = join(root, 'node_modules');
  if (existsSync(modules) && !existsSync(join(dest, 'node_modules'))) symlinkSync(modules, join(dest, 'node_modules'), 'junction');
}

const running = new Set();
function killTree(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
}

// Runs in its own process group, so a timeout stops what the shell started too.
export function runCommand(cwd, command, timeoutMs) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(command, { shell: true, cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: process.env.CI ?? '1' } });
    running.add(child);
    let output = '';
    let timedOut = false;
    const take = data => { output += data; if (output.length > 4e6) output = output.slice(-2e6); };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    const done = status => { clearTimeout(timer); running.delete(child); resolve({ status, timedOut, output, seconds: (Date.now() - started) / 1000 }); };
    child.on('error', error => { output += String(error.message); done(127); });
    child.on('close', status => done(status));
  });
}

function syntaxProblem(file) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    return null;
  } catch (error) {
    return String(error.stderr ?? '').split('\n').find(line => /Error/.test(line))?.trim() ?? 'it does not parse';
  }
}

// Seconds one planted edit may run: three times the clean run plus five.
export const limitOf = (baselineSeconds, timeoutSec = null) => timeoutSec ?? Math.ceil(baselineSeconds * 3 + 5);

const lastLines = (text, n = 8) => text.trim().split('\n').slice(-n).join('\n');

// Plants the edits and counts. Returns { error } when it will not measure, or
// the counts with every edit and what became of it.
export async function measure(root, { changed, test, max = DEFAULTS.max, seed = DEFAULTS.seed, timeoutSec = null, keep = false, onProgress = () => {} }) {
  if (!String(test ?? '').trim()) return { error: 'no test command: pass --test "<command>"' };
  const all = [];
  for (const [file, lines] of changed) {
    const full = join(root, file);
    if (statSync(full).size > BIGGEST_FILE) continue;
    all.push(...sitesOf(readFileSync(full, 'utf8'), { file, keep: line => lines.has(line) }));
  }
  const files = [...changed.keys()];
  if (!all.length) return { error: `no edit this tool knows how to make is on the changed lines of ${files.join(', ') || 'any JS or TS file'}`, reason: 'no-sites' };
  const planted = sample(all, max, seed);
  const sources = new Map(files.map(file => [file, readFileSync(join(root, file), 'utf8')]));

  const base = mkdtempSync(join(realpathSync.native(tmpdir()), 'mutate-'));
  const copy = join(base, 'copy');
  const cleanup = () => { for (const child of running) killTree(child); rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
  const interrupted = () => { cleanup(); process.exit(130); };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  const answer = result => (keep ? { ...result, kept: copy } : result);
  try {
    copyProject(root, copy);
    const first = await runCommand(copy, test, (timeoutSec ?? 1800) * 1000);
    if (first.status !== 0 || first.timedOut) {
      return answer({ error: `the tests are red on the code as it is (${first.timedOut ? 'timed out' : `exit ${first.status}`}), so there is nothing to measure against. Fix them first. Their last lines:\n${lastLines(first.output)}`, reason: 'red' });
    }
    const limit = limitOf(first.seconds, timeoutSec) * 1000;
    const parses = new Map(files.map(file => [file, SYNTAX_CHECKED.test(file) && syntaxProblem(join(copy, file)) === null]));
    const results = [];
    for (const [index, site] of planted.entries()) {
      const target = join(copy, site.file);
      const original = sources.get(site.file);
      const item = { file: site.file, line: site.line, col: site.col, op: site.op, from: site.from, to: site.to, label: say(site), status: 'survived', seconds: 0 };
      try {
        writeFileSync(target, apply(original, site));
        const problem = parses.get(site.file) ? syntaxProblem(target) : null;
        if (problem) {
          item.status = 'invalid';
          item.how = problem;
        } else {
          const ran = await runCommand(copy, test, limit);
          item.seconds = ran.seconds;
          if (ran.timedOut) { item.status = 'killed'; item.timedOut = true; item.how = 'timed out'; }
          else if (ran.status !== 0) { item.status = 'killed'; item.how = `exit ${ran.status}`; }
        }
      } finally {
        writeFileSync(target, original);
      }
      results.push(item);
      onProgress({ done: index + 1, of: planted.length, alive: results.filter(r => r.status === 'survived').length });
    }
    const count = status => results.filter(item => item.status === status).length;
    const killed = count('killed');
    const survived = count('survived');
    const timedOut = results.filter(item => item.timedOut).length;
    const counted = killed + survived;
    return answer({
      test, files, seed, max, possible: all.length, planted: planted.length,
      killed, survived, invalid: count('invalid'), timedOut,
      // A timeout counts as caught, as in other mutation tools; the score without them is beside it.
      score: counted ? killed / counted : null,
      scoreWithoutTimeouts: counted ? (killed - timedOut) / counted : null,
      baselineSeconds: first.seconds, limitSeconds: limit / 1000, results,
    });
  } finally {
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGTERM', interrupted);
    if (!keep) cleanup();
  }
}

const percent = value => `${Math.round(value * 1000) / 10}%`;

// The one line the verify gate reads (tools/agent-runner/src/verify-gate.ts).
export const SCORE_LINE = /^mutate: killed (\d+) of (\d+)\b.*$/m;

export function scoreLine(result) {
  const counted = result.killed + result.survived;
  const parts = [`mutate: killed ${result.killed} of ${counted}`];
  if (result.score !== null) {
    parts.push(result.timedOut ? ` (${percent(result.score)}; ${percent(result.scoreWithoutTimeouts)} without ${result.timedOut} timed out)` : ` (${percent(result.score)})`);
  }
  parts.push(`, ${result.survived} survived`);
  if (result.invalid) parts.push(`, ${result.invalid} did not parse`);
  if (result.possible > result.planted) parts.push(`, sampled ${result.planted} of ${result.possible} edits (seed ${result.seed})`);
  return parts.join('');
}

export function report(result) {
  const lines = [
    `Tests: ${result.test}`,
    `Clean run ${result.baselineSeconds.toFixed(1)} s, each edit allowed ${result.limitSeconds} s.`,
    `Files: ${result.files.join(', ')}`,
  ];
  const survivors = result.results.filter(item => item.status === 'survived');
  if (survivors.length) {
    lines.push('', 'Survivors (the tests passed with this edit in place):');
    for (const item of survivors) lines.push(`  ${item.file}:${item.line}:${item.col}  ${item.label}`);
  }
  lines.push('', scoreLine(result));
  return lines.join('\n');
}
