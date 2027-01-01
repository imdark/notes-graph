// node --test scripts/lib/skills.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { skillProblems } from './skills.mjs';

const ROUTER = `# Troubleshoot

| Runs | [a-triage](../a-triage/SKILL.md) |

\`\`\`bash
echo "[not a link](../gone/SKILL.md)"
\`\`\`

\`\`\`
Cause:       <one sentence>
Ruled out:   <what>
Confidence:  high | low
Next step:   <one action>
\`\`\`
`;
const CHILD = `# A

Read [troubleshoot](../troubleshoot/SKILL.md) first.

## Extra facts
`;

const problems = changes => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-'));
  const skills = { troubleshoot: ROUTER, 'a-triage': CHILD, ...changes };
  for (const [name, text] of Object.entries(skills)) {
    if (text === null) continue;
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'SKILL.md'), text);
  }
  return skillProblems(dir);
};

test('a router and a child that links to it have no problems', () => {
  assert.deepEqual(problems({}), []);
});

test('a child must link to the router before its first section', () => {
  const expected = [
    'a-triage: must link to troubleshoot before its first section',
  ];
  assert.deepEqual(problems({ 'a-triage': '# A\n\n## Facts\n' }), expected);
  assert.deepEqual(
    problems({
      'a-triage': '# A\n\n## See\n\n[t](../troubleshoot/SKILL.md)\n',
    }),
    expected
  );
});

test('a child must have a row in the router', () => {
  assert.deepEqual(problems({ 'b-triage': CHILD }), [
    'b-triage: has no row in troubleshoot',
  ]);
});

test('a child must not carry its own copy of the report', () => {
  assert.deepEqual(
    problems({
      'a-triage': `${CHILD}\nConfidence:  high\n- **Ruled out:** x\n`,
    }),
    ['a-triage: repeats the report of troubleshoot (Ruled out, Confidence)']
  );
});

test('the report ends with Ruled out, Confidence and Next step', () => {
  const expected = [
    'troubleshoot: the report must end Ruled out, Confidence, Next step',
  ];
  const moved = ROUTER.replace(/^Next step:.*\n/m, '').replace(
    'Cause: ',
    'Next step: x\nCause: '
  );
  assert.deepEqual(problems({ troubleshoot: moved }), expected);
  const dropped = ROUTER.replace(/^Confidence:.*\n/m, '');
  assert.deepEqual(problems({ troubleshoot: dropped }), expected);
});

test('a link to a skill that is gone is named, in any skill', () => {
  assert.deepEqual(
    problems({
      other: '[x](../gone/SKILL.md) [y](https://example.com) [z](#here)',
    }),
    ['other: links to ../gone/SKILL.md, which is not there']
  );
});

test('a missing router is a problem', () => {
  assert.deepEqual(problems({ troubleshoot: null, 'a-triage': null }), [
    'troubleshoot: the router skill is missing',
  ]);
});
