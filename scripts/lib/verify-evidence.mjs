#!/usr/bin/env node
// The evidence folder of scripts/verify-app.sh: a folder per run under
// .verify/evidence/, and in it a folder per shot (NNN-<name>/) holding the
// screenshot, the page's HTML and the console errors since the previous shot.
//
//   node scripts/lib/verify-evidence.mjs next-step <runDir> <name>
//   node scripts/lib/verify-evidence.mjs console-since <console.jsonl> <offsetFile> <out.json>
//   node scripts/lib/verify-evidence.mjs fail <runDir> [step]
//
// The HTML can hold what the page held (tokens, note text), so it stays on
// this machine: .verify/ is gitignored and upload_artifact refuses it.

import {
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  closeSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STEP = /^(\d{3})-(.+)$/;
const MAX_TEXT = 2000;

// One console error from a CDP event, or null when the event is not an error.
export function consoleEntry(method, params, now = Date.now()) {
  const at = frame => (frame ? { url: frame.url, line: frame.lineNumber + 1 } : {});
  const cut = s => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '…' : s);
  if (method === 'Runtime.consoleAPICalled') {
    if (params.type !== 'error' && params.type !== 'assert') return null;
    const text = (params.args ?? [])
      .map(a => ('value' in a ? String(a.value) : (a.description ?? a.type)))
      .join(' ');
    return { t: now, kind: `console.${params.type}`, text: cut(text), ...at(params.stackTrace?.callFrames?.[0]) };
  }
  if (method === 'Runtime.exceptionThrown') {
    const d = params.exceptionDetails ?? {};
    const text = d.exception?.description ?? d.text ?? 'exception';
    return {
      t: now,
      kind: 'exception',
      text: cut(text),
      ...(d.url ? { url: d.url, line: (d.lineNumber ?? 0) + 1 } : at(d.stackTrace?.callFrames?.[0])),
    };
  }
  if (method === 'Log.entryAdded') {
    const e = params.entry ?? {};
    // source "javascript" repeats what Runtime already reported.
    if (e.level !== 'error' || e.source === 'javascript') return null;
    return { t: now, kind: `log.${e.source}`, text: cut(e.text ?? ''), ...(e.url ? { url: e.url } : {}) };
  }
  return null;
}

// The entries appended to the log since the offset in offsetFile, and moves
// the offset past them. A half-written last line waits for the next call.
export function readConsoleSince(logFile, offsetFile) {
  let offset = existsSync(offsetFile) ? Number(readFileSync(offsetFile, 'utf8')) || 0 : 0;
  const size = existsSync(logFile) ? statSync(logFile).size : 0;
  if (size < offset) offset = 0; // the log was started again
  const entries = [];
  if (size > offset) {
    const buf = Buffer.alloc(size - offset);
    const fd = openSync(logFile, 'r');
    try {
      readSync(fd, buf, 0, buf.length, offset);
    } finally {
      closeSync(fd);
    }
    const end = buf.lastIndexOf(0x0a) + 1;
    for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        entries.push({ kind: 'unreadable', text: line.slice(0, MAX_TEXT) });
      }
    }
    offset += end;
  }
  writeFileSync(offsetFile, String(offset));
  return entries;
}

export function listSteps(runDir) {
  if (!existsSync(runDir)) return [];
  return readdirSync(runDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && STEP.test(d.name))
    .map(d => d.name)
    .sort();
}

export function nextStep(runDir, name) {
  const last = listSteps(runDir).at(-1);
  const n = last ? Number(STEP.exec(last)[1]) + 1 : 1;
  return `${String(n).padStart(3, '0')}-${name}`;
}

// Which step failed: a number ("4", "004"), a shot name, a folder name, or
// the last step when none is given.
function findStep(steps, which) {
  if (!which) return steps.length - 1;
  if (/^\d+$/.test(which)) return steps.findIndex(s => Number(STEP.exec(s)[1]) === Number(which));
  return steps.findIndex(s => s === which || STEP.exec(s)[2] === which);
}

// A failed run keeps the failed step and one step either side; the other
// step folders and their index lines go.
export function pruneAroundFailure(runDir, which) {
  const steps = listSteps(runDir);
  if (!steps.length) throw new Error(`no shots in ${runDir}`);
  const i = findStep(steps, which);
  if (i < 0) throw new Error(`no step "${which}" in ${runDir} (steps: ${steps.join(', ')})`);
  const kept = steps.slice(Math.max(0, i - 1), i + 2);
  const removed = steps.filter(s => !kept.includes(s));
  for (const s of removed) rmSync(join(runDir, s), { recursive: true, force: true });
  const index = join(runDir, 'index.tsv');
  if (existsSync(index)) {
    const lines = readFileSync(index, 'utf8').split('\n').filter(Boolean);
    const keep = lines.filter(l => !removed.includes(l.split('\t')[1]));
    writeFileSync(index, keep.length ? keep.join('\n') + '\n' : '');
  }
  const failed = steps[i];
  writeFileSync(
    join(runDir, 'result.txt'),
    `failed at ${failed}\nkept ${kept.join(' ')}\nremoved ${removed.length} step(s)\n`
  );
  return { failed, kept, removed };
}

function main(argv) {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'next-step': {
      const [runDir, name] = args;
      if (!runDir || !name) throw new Error('next-step <runDir> <name>');
      console.log(nextStep(runDir, name));
      return;
    }
    case 'console-since': {
      const [logFile, offsetFile, out] = args;
      if (!logFile || !offsetFile || !out) throw new Error('console-since <log> <offsetFile> <out.json>');
      const entries = readConsoleSince(logFile, offsetFile);
      writeFileSync(out, JSON.stringify(entries, null, 2) + '\n');
      console.log(entries.length);
      return;
    }
    case 'fail': {
      const [runDir, which] = args;
      if (!runDir) throw new Error('fail <runDir> [step]');
      const { failed, kept, removed } = pruneAroundFailure(runDir, which);
      console.log(`failed at ${failed}; kept ${kept.join(', ')}; removed ${removed.length} step(s)`);
      return;
    }
    default:
      throw new Error('usage: verify-evidence.mjs next-step | console-since | fail');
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
