import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test from 'ava';

import { wfProjectStep } from '../agent-profiles';

/** Run the step as the runner does: `sh -c`, placeholders filled, in its own HOME. */
function runStep(home: string) {
  const run = wfProjectStep.run
    .replaceAll('{cache}', '/work/cache')
    .replaceAll('{repo}', 'https://github.com/imdark/notes-graph')
    .replaceAll('{base_branch}', 'stage');
  execFileSync('sh', ['-c', run], { env: { ...process.env, HOME: home } });
  return readFileSync(join(home, '.wf', 'config.yaml'), 'utf8');
}

const home = (t: { teardown: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), 'wf-project-'));
  t.teardown(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// wf routes a `#repo:notes-graph` task to the repo whose config names it
// (`notesgraph_project:`), or whose folder is called that. The checkout's
// folder is "checkout", so without the name wf refused every such task
// (RepoNotHere, PERSONAL-511 to 514 on 2026-12-16).
const named =
  /^ {6}\/work\/cache\/checkout:\n(?: {8}.*\n)* {8}notesgraph_project: notes-graph$/m;

test('a new config names the checkout after the runner repo', t => {
  const config = runStep(home(t));
  t.regex(config, named);
  t.regex(config, /^ {8}base_branch: stage$/m);
});

test('a config written before the name gets it, once', t => {
  const dir = home(t);
  mkdirSync(join(dir, '.wf'));
  writeFileSync(
    join(dir, '.wf', 'config.yaml'),
    [
      'backend: markdown',
      'git_enabled: true',
      'github_enabled: true',
      'projects:',
      '  cloud:',
      '    name: CLOUD',
      '    task_backend: markdown',
      '    git_enabled: true',
      '    github_enabled: true',
      '    repositories:',
      '      /work/cache/checkout:',
      '        base_branch: stage',
      '',
    ].join('\n')
  );

  t.regex(runStep(dir), named);
  const again = runStep(dir);
  t.is(again.match(/notesgraph_project:/g)?.length, 1);
  t.regex(again, /^ {8}base_branch: stage$/m);
});
