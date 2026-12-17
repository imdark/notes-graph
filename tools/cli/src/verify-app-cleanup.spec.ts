import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, expect, test } from 'vitest';

// scripts/verify-app.sh cleanup stops the dev server started from its own
// checkout and leaves other checkouts' servers alone, even when another
// checkout's server is the last one pgrep lists.

const SCRIPT = resolve(__dirname, '../../../scripts/verify-app.sh');

const started: ChildProcess[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const child of started.splice(0)) child.kill('SIGKILL');
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const checkout = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'verify-app-')));
  dirs.push(root);
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, '.verify'));
  copyFileSync(SCRIPT, join(root, 'scripts/verify-app.sh'));
  return root;
};

/** A process whose command line reads like `... dev -p <app>`, run from `cwd`. */
const fakeServer = (cwd: string, app: string) => {
  const child = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)', '--', 'dev', '-p', app],
    { cwd, stdio: 'ignore' }
  );
  started.push(child);
  return child;
};

const alive = (child: ChildProcess) => {
  try {
    process.kill(child.pid!, 0);
    return true;
  } catch {
    return false;
  }
};

const waitFor = async (check: () => boolean) => {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise(r => setTimeout(r, 100));
  }
};

test('cleanup stops this checkout’s server when another checkout’s is listed last', async () => {
  const ours = checkout();
  const theirs = checkout();
  const app = `@notesgraph/verify-app-test-${process.pid}-${Date.now()}`;
  writeFileSync(
    join(ours, '.verify/state.env'),
    `PORT=1\nCDP_PORT=1\nAPP=${app}\nAPI_TARGET=\n`
  );

  const mine = fakeServer(ours, app);
  // Started second, so pgrep lists it last.
  const other = fakeServer(theirs, app);
  await new Promise(r => setTimeout(r, 500));

  const run = spawnSync(
    'bash',
    [join(ours, 'scripts/verify-app.sh'), 'cleanup'],
    {
      cwd: ours,
      encoding: 'utf8',
    }
  );

  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  expect(run.stdout).toContain(
    `stopped this checkout's dev server (pids ${mine.pid}`
  );
  await waitFor(() => !alive(mine));
  expect(alive(mine)).toBe(false);
  expect(alive(other)).toBe(true);
}, 20_000);
