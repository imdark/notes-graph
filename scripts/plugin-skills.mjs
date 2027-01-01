#!/usr/bin/env node
// Keep the Claude Code plugin's skills the same as their source.
//
//   node scripts/plugin-skills.mjs            fail if the copy differs
//   node scripts/plugin-skills.mjs --write    copy the source over it
//   ... --from <dir>                          a local claude/skills folder as
//                                             the source, not GitHub's main
//
// Exits 1 when they differ, 2 when it could not compare them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  copySkills,
  drift,
  PLUGIN_DIR,
  SOURCE_DIR,
  SOURCE_REPO,
} from './lib/plugin-skills.mjs';

const { values } = parseArgs({
  options: { write: { type: 'boolean' }, from: { type: 'string' } },
});
const pluginSkills = resolve(import.meta.dirname, '..', PLUGIN_DIR, 'skills');
const clone = values.from
  ? null
  : mkdtempSync(join(tmpdir(), 'plugin-skills-'));

const git = args =>
  execFileSync('git', args, { stdio: ['ignore', 'ignore', 'inherit'] });

try {
  if (clone) {
    git([
      'clone',
      '--quiet',
      '--depth=1',
      '--filter=blob:none',
      '--sparse',
      SOURCE_REPO,
      clone,
    ]);
    git(['-C', clone, 'sparse-checkout', 'set', SOURCE_DIR]);
  }
  const source = clone ? join(clone, SOURCE_DIR) : resolve(values.from);
  if (!existsSync(source)) throw new Error(`no such folder: ${source}`);

  if (values.write) copySkills(source, pluginSkills);
  const problems = drift(source, pluginSkills);
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    console.error(
      'Change a skill in the workflow repo, then run: node scripts/plugin-skills.mjs --write'
    );
    process.exitCode = 1;
  } else {
    console.log("plugin skills OK: same as the workflow repo's");
  }
} catch (error) {
  console.error(`could not compare the plugin's skills: ${error.message}`);
  process.exitCode = 2;
} finally {
  if (clone) rmSync(clone, { recursive: true, force: true });
}
