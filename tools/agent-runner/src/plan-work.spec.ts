import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  commitLeftovers,
  gitFor,
  inLane,
  laneHooks,
  prepareWork,
  pushWork,
  refusal,
  type StepWork,
  workOf,
} from './plan-work';

const work = (over: Partial<StepWork> = {}): StepWork => ({
  branch: 'plan/abc/backend',
  merge: [],
  writablePaths: ['server/**'],
  fresh: false,
  ...over,
});

describe('workOf', () => {
  it('reads a job’s work, and nothing from a job without one', () => {
    expect(workOf(undefined)).toBeNull();
    expect(workOf(null)).toBeNull();
    expect(workOf({ branch: 'plan/a/b', merge: ['plan/a/c'] })).toEqual({
      branch: 'plan/a/b',
      merge: ['plan/a/c'],
      writablePaths: null,
      fresh: false,
    });
  });

  it('refuses a branch name that is not one', () => {
    expect(() => workOf({ branch: '--upload-pack=x', merge: [] })).toThrow();
    expect(() => workOf({ branch: null, merge: ['a..b'] })).toThrow();
    expect(() => workOf({ branch: null, merge: ['a b'] })).toThrow();
  });
});

describe('lanes', () => {
  it('matches globs the way the server does', () => {
    expect(inLane('server/src/a.ts', ['server/**'])).toBe(true);
    expect(inLane('serverX/a.ts', ['server/**'])).toBe(false);
    expect(inLane('docs/a.md', ['docs/*.md'])).toBe(true);
    expect(inLane('docs/deep/a.md', ['docs/*.md'])).toBe(false);
    expect(inLane('tools/x.spec.ts', ['tools/**/*.spec.ts'])).toBe(true);
  });

  it('refuses an edit outside the paths, and lets files outside the repo be', () => {
    const top = '/work/repo';
    expect(refusal('server/a.ts', top, top, work())).toBeNull();
    expect(refusal('/work/repo/server/a.ts', top, top, work())).toBeNull();
    expect(refusal('web/a.ts', top, top, work())).toMatch(/outside the paths/);
    expect(refusal('../a.ts', `${top}/server`, top, work())).toMatch(/a\.ts/);
    expect(refusal('/tmp/scratch.txt', top, top, work())).toBeNull();
    expect(refusal('web/a.ts', top, top, work({ writablePaths: null }))).toBe(
      null
    );
    expect(
      refusal(
        'server/a.ts',
        top,
        top,
        work({ branch: null, writablePaths: [] })
      )
    ).toMatch(/only reads/);
  });

  it('the hook denies the edit with the reason', async () => {
    const hooks = laneHooks('/work/repo', '/work/repo', work());
    const [{ hooks: callbacks, matcher }] = hooks!.PreToolUse!;
    expect(matcher).toContain('Write');
    const call = (file_path: string) =>
      callbacks[0](
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'Edit',
          tool_input: { file_path },
        } as never,
        undefined,
        { signal: new AbortController().signal }
      );
    expect(await call('server/a.ts')).toEqual({});
    expect(await call('web/a.ts')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    expect(laneHooks('/r', '/r', work({ writablePaths: null }))).toEqual({});
  });
});

describe('branches', () => {
  let root: string;
  let origin: string;
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const git = gitFor({ env });
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const said: string[] = [];
  const say = (line: string) => said.push(line);

  /** A clone of origin, as a job's checkout is. */
  const checkout = (name: string) => {
    const dir = join(root, name);
    sh(root, 'clone', '-q', origin, dir);
    return dir;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'plan-work-'));
    origin = join(root, 'origin.git');
    sh(root, 'init', '-q', '--bare', '-b', 'main', origin);
    const seed = join(root, 'seed');
    sh(root, 'init', '-q', '-b', 'main', seed);
    writeFileSync(join(seed, 'README.md'), 'base\n');
    sh(seed, 'add', '-A');
    sh(seed, 'commit', '-q', '-m', 'base');
    sh(seed, 'remote', 'add', 'origin', origin);
    sh(seed, 'push', '-q', 'origin', 'main');
    said.length = 0;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('a step’s work reaches the next step through its branch', async () => {
    const first = checkout('first');
    const a = work({ branch: 'plan/abc/backend' });
    expect(await prepareWork(first, a, git, say)).toContain('first');
    expect(sh(first, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'plan/abc/backend'
    );
    // Left uncommitted by the agent: the runner commits it.
    writeFileSync(join(first, 'server.ts'), 'api\n');
    await commitLeftovers(first, a, git, say);
    expect(sh(first, 'status', '--porcelain')).toBe('');
    await pushWork(first, a, git, say);

    const second = checkout('second');
    await prepareWork(
      second,
      work({ branch: 'plan/abc/web', merge: ['plan/abc/backend'] }),
      git,
      say
    );
    expect(readFileSync(join(second, 'server.ts'), 'utf8')).toBe('api\n');
    expect(sh(second, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'plan/abc/web'
    );
  });

  it('a later attempt goes on from the branch, or starts it again', async () => {
    const first = checkout('first');
    const a = work();
    await prepareWork(first, a, git, say);
    writeFileSync(join(first, 'one.ts'), '1\n');
    await commitLeftovers(first, a, git, say);
    await pushWork(first, a, git, say);

    const again = checkout('again');
    await prepareWork(again, a, git, say);
    expect(readFileSync(join(again, 'one.ts'), 'utf8')).toBe('1\n');

    const fresh = checkout('fresh');
    await prepareWork(fresh, work({ fresh: true }), git, say);
    expect(() => readFileSync(join(fresh, 'one.ts'))).toThrow();
    // Its push replaces the rejected attempt's branch.
    writeFileSync(join(fresh, 'two.ts'), '2\n');
    await commitLeftovers(fresh, a, git, say);
    await pushWork(fresh, a, git, say);
    expect(sh(origin, 'ls-tree', '--name-only', 'plan/abc/backend')).toBe(
      'README.md\ntwo.ts'
    );
  });

  it('a reading step gets the code and no branch', async () => {
    const first = checkout('first');
    const a = work();
    await prepareWork(first, a, git, say);
    writeFileSync(join(first, 'one.ts'), '1\n');
    await commitLeftovers(first, a, git, say);
    await pushWork(first, a, git, say);

    const reader = checkout('reader');
    const r = work({ branch: null, merge: [a.branch!], writablePaths: [] });
    await prepareWork(reader, r, git, say);
    expect(readFileSync(join(reader, 'one.ts'), 'utf8')).toBe('1\n');
    expect(sh(reader, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    await pushWork(reader, r, git, say);
    expect(sh(origin, 'branch', '--list')).not.toContain('reader');
  });

  it('says which branch does not merge, and leaves no merge half done', async () => {
    for (const [name, text] of [
      ['a', 'from a\n'],
      ['b', 'from b\n'],
    ]) {
      const dir = checkout(name);
      const w = work({ branch: `plan/abc/${name}` });
      await prepareWork(dir, w, git, say);
      writeFileSync(join(dir, 'README.md'), text);
      await commitLeftovers(dir, w, git, say);
      await pushWork(dir, w, git, say);
    }
    const both = checkout('both');
    await expect(
      prepareWork(
        both,
        work({ branch: null, merge: ['plan/abc/a', 'plan/abc/b'] }),
        git,
        say
      )
    ).rejects.toThrow(/plan\/abc\/b conflicts/);
    expect(sh(both, 'status', '--porcelain')).toBe('');
  });

  it('fails in words outside a checkout, and for a branch that is not there', async () => {
    await expect(prepareWork(root, work(), git, say)).rejects.toThrow(
      /no checkout/
    );
    const dir = checkout('dir');
    await expect(
      prepareWork(dir, work({ merge: ['plan/abc/gone'] }), git, say)
    ).rejects.toThrow(/Couldn't fetch plan\/abc\/gone/);
  });
});
