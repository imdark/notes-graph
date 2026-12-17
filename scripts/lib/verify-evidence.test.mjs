// node --test scripts/lib/verify-evidence.test.mjs
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  consoleEntry,
  listSteps,
  nextStep,
  pruneAroundFailure,
  readConsoleSince,
} from './verify-evidence.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'verify-evidence-'));

test('consoleEntry keeps errors and drops the rest', () => {
  const err = consoleEntry(
    'Runtime.consoleAPICalled',
    {
      type: 'error',
      args: [{ type: 'string', value: 'boom' }, { type: 'object', description: 'Error: x' }],
      stackTrace: { callFrames: [{ url: 'http://localhost:8090/js/index.js', lineNumber: 9 }] },
    },
    1
  );
  assert.deepEqual(err, {
    t: 1,
    kind: 'console.error',
    text: 'boom Error: x',
    url: 'http://localhost:8090/js/index.js',
    line: 10,
  });
  assert.equal(consoleEntry('Runtime.consoleAPICalled', { type: 'log', args: [] }), null);
  assert.equal(consoleEntry('Runtime.consoleAPICalled', { type: 'warning', args: [] }), null);

  const ex = consoleEntry(
    'Runtime.exceptionThrown',
    { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: y' }, url: 'u', lineNumber: 0 } },
    2
  );
  assert.deepEqual(ex, { t: 2, kind: 'exception', text: 'TypeError: y', url: 'u', line: 1 });

  const net = consoleEntry('Log.entryAdded', { entry: { level: 'error', source: 'network', text: '404', url: 'v' } }, 3);
  assert.deepEqual(net, { t: 3, kind: 'log.network', text: '404', url: 'v' });
  assert.equal(consoleEntry('Log.entryAdded', { entry: { level: 'error', source: 'javascript', text: 'dup' } }), null);
  assert.equal(consoleEntry('Log.entryAdded', { entry: { level: 'warning', source: 'network', text: 'w' } }), null);
});

test('readConsoleSince returns only what came after the previous call', () => {
  const dir = tmp();
  const log = join(dir, 'console.jsonl');
  const offset = join(dir, '.console-offset');

  assert.deepEqual(readConsoleSince(log, offset), []); // no log yet

  appendFileSync(log, JSON.stringify({ text: 'a' }) + '\n' + JSON.stringify({ text: 'b' }) + '\n');
  assert.deepEqual(readConsoleSince(log, offset).map(e => e.text), ['a', 'b']);
  assert.deepEqual(readConsoleSince(log, offset), []);

  // A line still being written waits for the next shot.
  appendFileSync(log, JSON.stringify({ text: 'c' }) + '\n{"text":"d"');
  assert.deepEqual(readConsoleSince(log, offset).map(e => e.text), ['c']);
  appendFileSync(log, '}\n');
  assert.deepEqual(readConsoleSince(log, offset).map(e => e.text), ['d']);

  // A log started again (cleanup, then launch) is read from its start.
  writeFileSync(log, JSON.stringify({ text: 'e' }) + '\n');
  assert.deepEqual(readConsoleSince(log, offset).map(e => e.text), ['e']);
});

function runWith(names) {
  const run = tmp();
  const index = [];
  for (const name of names) {
    const step = nextStep(run, name);
    mkdirSync(join(run, step));
    for (const ext of ['png', 'html', 'console.json']) writeFileSync(join(run, step, `${name}.${ext}`), '');
    index.push(`2026-12-15 10:00:00\t${step}\tabc123\thttp://localhost:8090/\t0`);
  }
  writeFileSync(join(run, 'index.tsv'), index.join('\n') + '\n');
  return run;
}

test('nextStep numbers the steps of a run in order', () => {
  const run = runWith(['open', 'type']);
  assert.deepEqual(listSteps(run), ['001-open', '002-type']);
  assert.equal(nextStep(run, 'after'), '003-after');
});

test('a failed run keeps the failed step and one either side', () => {
  const run = runWith(['a', 'b', 'c', 'd', 'e']);
  const res = pruneAroundFailure(run, 'c');
  assert.equal(res.failed, '003-c');
  assert.deepEqual(res.kept, ['002-b', '003-c', '004-d']);
  assert.deepEqual(listSteps(run), ['002-b', '003-c', '004-d']);
  assert.ok(existsSync(join(run, '003-c', 'c.html')));
  const indexSteps = readFileSync(join(run, 'index.tsv'), 'utf8').trim().split('\n').map(l => l.split('\t')[1]);
  assert.deepEqual(indexSteps, ['002-b', '003-c', '004-d']);
  assert.match(readFileSync(join(run, 'result.txt'), 'utf8'), /^failed at 003-c\n/);
});

test('the failed step defaults to the last, and takes a number', () => {
  const last = runWith(['a', 'b', 'c', 'd']);
  assert.deepEqual(pruneAroundFailure(last).kept, ['003-c', '004-d']);

  const first = runWith(['a', 'b', 'c', 'd']);
  assert.deepEqual(pruneAroundFailure(first, '1').kept, ['001-a', '002-b']);

  const unknown = runWith(['a']);
  assert.throws(() => pruneAroundFailure(unknown, 'zzz'), /no step "zzz"/);
  assert.deepEqual(listSteps(unknown), ['001-a']);
});
