#!/usr/bin/env node
// Check that the repo's skills hold together.
//
//   node scripts/check-skills.mjs
//
// The troubleshoot skill is a router: its `*-triage` children inherit its
// rules and report by linking to it. This fails when a child doesn't, and when
// any skill links to a file that is gone. See scripts/lib/skills.mjs.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { skillProblems } from './lib/skills.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = skillProblems(join(root, '.claude/skills'));
for (const problem of problems) console.error(problem);
if (problems.length) {
  console.error(`skills: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log('skills OK');
