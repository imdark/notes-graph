// node --test scripts/lib/explore-claims.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { absencePhrase, unpairedClaims } from './explore-claims.mjs';

const here = dirname(fileURLToPath(import.meta.url));

test('observations that say the app showed nothing are absence claims', () => {
  for (const text of [
    'Clicking Share did nothing',
    'Pressing Enter does nothing in an empty title',
    'nothing happened after the click',
    'Nothing changed in the sidebar',
    'nothing showed up under Inbox',
    'the button had no effect',
    'no visible change after Move to Trash',
    'Save showed no feedback',
    'no loading spinner while the import ran',
    'it closed without any feedback',
    "the menu didn't respond to the click",
    'the editor never reacted',
    'the panel is unresponsive',
    'the screen stayed the same',
    'The page remained unchanged',
    'no toast appeared',
    'no confirmation message was shown',
  ]) {
    assert.ok(absencePhrase(text), `should be an absence claim: ${text}`);
  }
});

test('ordinary observations, and absences read from the console or the DOM, are not', () => {
  for (const text of [
    'shot: an empty note, caret in the title; sidebar shows it under Inbox',
    'no console errors',
    'no error message in the console',
    'Trash with nothing deleted shows an empty state',
    'Trash shows no items',
    'the text stayed the same after the reload',
    'No blocks were lost: 500 after the reload',
    "the sidebar didn't scroll",
    'the title came out enachrichtigungs, missing its B',
  ]) {
    assert.equal(absencePhrase(text), null, `should not be an absence claim: ${text}`);
  }
});

const report = `# Explore report: explore-x (quick)

The run found that Share did nothing.

## Charters

| C1 | Escape in the title does nothing | low | @/all | none | one look | pass |

## Findings

### F1: Share does nothing on a local workspace

- Evidence: pair \`explore-x-p03-before.png\` and \`explore-x-p03.png\`

### F2: Move to Trash shows no feedback

- Evidence: \`explore-x-p05.png\`
- The undo bar had no effect, unclear: no pair

\`\`\`
# not a heading: did nothing
\`\`\`

## Not checked

### P07: Export did nothing

No pair; left unclear.
`;

test('the report check lists absence claims with no pair, outside Charters and Not checked', () => {
  const found = unpairedClaims(report);
  assert.deepEqual(
    found.map(f => [f.line, f.section, f.phrase]),
    [
      [3, 'Explore report: explore-x (quick)', 'did nothing'],
      [15, 'F2: Move to Trash shows no feedback', 'no feedback'],
      [21, 'F2: Move to Trash shows no feedback', 'did nothing'],
    ],
    'F1 names its pair; the "unclear" line and Not checked pass; a fenced "#" line is not a heading'
  );
});

test("a product call's numbered options are proposals, not claims; its other lines are still checked", () => {
  const report = [
    '## Product calls',
    '### PC1: X is off with no reason shown',
    '- Asked (recommended first):',
    '  1. Say why (Recommended): the smallest change',
    '  2. Leave it: people get stuck the same way, and',
    '     no change for anyone',
    '- Evidence: clicking X did nothing',
    '## Findings',
    '  1. Share did nothing',
  ].join('\n');
  assert.deepEqual(
    unpairedClaims(report).map(c => c.line),
    [7, 9]
  );
});

test("the report template and the example runs' reports have no unpaired absence claims", () => {
  for (const file of ['report-template.md', 'example-run/report.md', 'example-run/run3-report.md']) {
    const text = readFileSync(join(here, '../../.claude/skills/explore-notes-graph', file), 'utf8');
    assert.deepEqual(unpairedClaims(text), [], file);
  }
});

test('the command line answers with its exit code', () => {
  const cli = (...args) => spawnSync('node', [join(here, 'explore-claims.mjs'), ...args], { encoding: 'utf8' });
  const yes = cli('absence', 'the Share button did nothing');
  assert.equal(yes.status, 0);
  assert.equal(yes.stdout.trim(), 'did nothing');
  assert.equal(cli('absence', 'the share menu opened').status, 1);

  const file = join(mkdtempSync(join(tmpdir(), 'explore-claims-')), 'report.md');
  writeFileSync(file, report);
  const r = cli('report', file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /report\.md:15 \(F2: Move to Trash shows no feedback\): "no feedback" claims an absence/);
  writeFileSync(file, '# Report\n\n## Findings\n\nNone.\n');
  assert.equal(cli('report', file).status, 0);
  assert.equal(cli().status, 2);
});
