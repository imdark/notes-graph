// node --test scripts/lib/break-tally.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseRows, render, tally } from './break-tally.mjs';

const tsv = rows => rows.map(r => r.join('\t')).join('\n') + '\n';

test('counts held N of M per attack and overall, leaving unexercised attempts out', () => {
  const rows = parseRows(
    tsv([
      ['10:00:01', 'A1', '1', 'no_lost_text', 'held', 'both tabs show brk-x 1 and 2'],
      ['10:00:02', 'A1', '1', 'tabs_agree', 'held', 'same 4 blocks'],
      ['10:01:00', 'A1', '2', 'no_lost_text', 'broke', 'tab 2 lacks brk-x 2'],
      ['10:01:01', 'A1', '2', 'tabs_agree', 'held', 'same 3 blocks'],
      ['10:02:00', 'A2', '1', 'no_lost_text', 'held', 'server copy has both lines'],
      ['10:02:01', 'A2', '1', 'tabs_agree', 'unexercised', 'tab 2 was closed'],
      ['10:02:02', 'A2', '1', 'one_note', 'could-not-run', 'backend down'],
    ])
  );
  const { cell, notExercised } = tally(rows);
  assert.deepEqual(cell('no_lost_text', 'A1'), { held: 1, of: 2, notRun: 0 });
  assert.deepEqual(cell('no_lost_text'), { held: 2, of: 3, notRun: 0 });
  assert.deepEqual(cell('tabs_agree', 'A2'), { held: 0, of: 0, notRun: 1 });
  assert.deepEqual(notExercised, ['one_note']);

  const table = render(rows);
  assert.match(table, /\| no_lost_text \| held 1 of 2 \| held 1 of 1 \| held 2 of 3 \|/);
  assert.match(table, /\| tabs_agree \| held 2 of 2 \| not exercised \(\+1 not run\) \| held 2 of 2 \(\+1 not run\) \|/);
  assert.match(table, /- no_lost_text, attack A1 attempt 2: tab 2 lacks brk-x 2/);
  assert.match(table, /Not exercised by any attempt: one_note/);
});

test('a re-recorded check replaces the earlier row for the same attempt', () => {
  const rows = parseRows(
    tsv([
      ['10:00:01', 'A1', '1', 'no_lost_text', 'broke', 'probe read the wrong tab'],
      ['10:00:09', 'A1', '1', 'no_lost_text', 'held', 'read tab 2 by target id'],
    ])
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(tally(rows).cell('no_lost_text'), { held: 1, of: 1, notRun: 0 });
});

test('an unknown result is refused, and an empty file says so', () => {
  assert.throws(() => parseRows('t\tA1\t1\tg\tpassed\tx\n'), /unknown result "passed"/);
  assert.equal(render([]), 'No guarantee checks recorded yet.\n');
});
