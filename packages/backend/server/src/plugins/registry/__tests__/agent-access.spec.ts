import test from 'ava';

import { alwaysAsks, parseAccess, profileFor } from '../agent-profiles';
import { monthStart } from '../jobs';

const bash = (command: string) => JSON.stringify({ command });

test('a level narrows or widens the profile it starts from', t => {
  const base = profileFor('claude-code')!;
  t.true(base.allowedTools.includes('mcp__notesgraph'));

  const read = profileFor('claude-code', undefined, 'read')!;
  t.false(read.allowedTools.includes('mcp__notesgraph'));
  t.true(read.allowedTools.includes('mcp__notesgraph__read_document'));
  t.false(read.allowedTools.includes('mcp__notesgraph__update_document'));
  t.true(read.allowedTools.includes('WebSearch'));
  // wf lookups run at every level; wf writes need "write".
  t.true(read.allowedTools.includes('Bash(wf project list:*)'));
  t.false(read.allowedTools.includes('Bash(wf task create:*)'));
  t.true(base.allowedTools.includes('Bash(wf task create:*)'));
  t.true(base.allowedTools.includes('Bash(wf done:*)'));
  t.false(read.allowedTools.includes('Bash(wf done:*)'));
  // GitHub lookups on the run's own PR and CI run at every level; anything
  // that changes GitHub still asks.
  t.true(read.allowedTools.includes('Bash(gh pr view:*)'));
  t.true(read.allowedTools.includes('Bash(gh pr checks:*)'));
  t.true(read.allowedTools.includes('Bash(gh run view:*)'));
  for (const command of [
    'pr merge',
    'pr close',
    'pr create',
    'api',
    'run rerun',
  ]) {
    t.false(
      base.allowedTools.some(tool => tool.startsWith(`Bash(gh ${command}`)),
      command
    );
  }
  // Commands that delete, deploy or run any tool still ask.
  for (const command of ['task delete', 'deploy', 'notes call', 'prune']) {
    t.false(
      base.allowedTools.some(tool => tool.startsWith(`Bash(wf ${command}`)),
      command
    );
  }

  t.deepEqual(
    profileFor('claude-code', undefined, 'write')!.allowedTools,
    base.allowedTools
  );

  const manage = profileFor('claude-code', undefined, 'manage')!;
  t.true(manage.allowedTools.includes('Edit'));
  t.false(manage.allowedTools.includes('Bash'));

  // Research keeps OmniSeek, which only reads, at every level.
  t.true(
    profileFor('research', undefined, 'read')!.allowedTools.includes(
      'mcp__omniseek'
    )
  );
});

test('an unknown level leaves the profile as it is', t => {
  t.is(parseAccess('root'), null);
  t.deepEqual(
    profileFor('claude-code', undefined, 'root'),
    profileFor('claude-code')
  );
  t.is(profileFor('command', undefined, 'full'), null);
});

test('deploying, spending and deleting always ask', t => {
  for (const command of [
    'scripts/deploy-bg.sh prod',
    'gh pr merge 12 --squash',
    'npm publish',
    'rm -rf build',
    'git push --force origin main',
    'git push origin --delete old-branch',
    'git reset --hard origin/main',
    'kubectl delete pod web-1',
    'terraform apply',
    'curl -X DELETE https://api.example.com/things/1',
  ]) {
    t.true(alwaysAsks('Allow Bash?', bash(command)), command);
  }
  t.true(alwaysAsks('Allow mcp__stripe__create_payment?', '{}'));
  t.true(alwaysAsks('Allow mcp__github__delete_file?', '{}'));
});

// The server's cap on a permission's detail (jobs.ts cuts it there).
const CAP = 200_000;

test('a Bash command cut at the cap, or one that cannot be read, asks', t => {
  // The runner and the server cut the JSON at the cap: what is left no longer
  // parses, and the risky end is gone.
  const cut = bash(`echo ${'a'.repeat(CAP)}; rm -rf ~`).slice(0, CAP);
  t.is(cut.length, CAP);
  t.true(alwaysAsks('Allow Bash?', cut));
  // Exactly at the cap it may have been cut, even if it parses.
  const atCap = bash(`echo ${'a'.repeat(CAP - bash('echo ').length)}`);
  t.is(atCap.length, CAP);
  t.true(alwaysAsks('Allow Bash?', atCap));
  // One short of it is whole, and a long harmless command is let through.
  t.false(alwaysAsks('Allow Bash?', bash(`echo ${'a'.repeat(CAP - 20)}`)));
  for (const detail of [
    null,
    '',
    'ls',
    '{"command": "ls',
    '{}',
    '["ls"]',
    JSON.stringify({ command: 1 }),
  ]) {
    t.true(alwaysAsks('Allow Bash?', detail), String(detail));
  }
});

test('pushing a branch and everyday work are covered by "Allow all"', t => {
  for (const command of [
    'git push -u origin feat/x',
    'wf done --task PERSONAL-114',
    'yarn vitest --run',
    'rm notes.tmp',
    'curl https://example.com',
  ]) {
    t.false(alwaysAsks('Allow Bash?', bash(command)), command);
  }
  t.false(
    alwaysAsks('Allow Edit?', JSON.stringify({ file_path: 'deploy.md' }))
  );
  t.false(alwaysAsks('Allow mcp__notesgraph__update_document?', '{}'));
  t.false(alwaysAsks('What should I name it?', null));
});

test('the budget month starts on the 1st, UTC', t => {
  t.is(
    monthStart(new Date('2026-10-14T23:30:00-07:00')).toISOString(),
    '2026-10-01T00:00:00.000Z'
  );
});
