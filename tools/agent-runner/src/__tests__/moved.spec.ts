import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type Job, NotesGraphApi } from '../api';
import { readCheckpoint, restoreMoved, sessionDir } from '../moved';
import { runJob } from '../run-job';

/**
 * A run moved from a laptop to the cloud runner: the laptop's checkpoint
 * (made the way wf's checkpoint.py makes it) is restored into the cloud's
 * own checkout of the same repo.
 */

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@x',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@x',
  // No AppleDouble files from macOS tar.
  COPYFILE_DISABLE: '1',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

/** One tar entry, as a 512-byte ustar header and its padded body. */
function tarEntry(name: string, body: Buffer, type = '0', link = '') {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write(type, 156);
  header.write(link, 157, 100);
  header.write('ustar\0', 257);
  header.write('00', 263);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return Buffer.concat([header, padded]);
}

const tarGz = (...entries: Buffer[]) =>
  gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));

describe('reading a checkpoint', () => {
  test('only its own files, by name, as regular files', () => {
    const files = readCheckpoint(
      tarGz(
        tarEntry('./manifest.json', Buffer.from('{"seq":3}')),
        tarEntry('session.jsonl', Buffer.from('{}\n')),
        tarEntry('../evil', Buffer.from('x')),
        tarEntry('nested/work.bundle', Buffer.from('x')),
        tarEntry('work.bundle', Buffer.alloc(0), '2', '/etc/passwd'),
        tarEntry('notes.txt', Buffer.from('x'))
      )
    );
    expect([...files.keys()].sort()).toEqual([
      'manifest.json',
      'session.jsonl',
    ]);
    expect(files.get('manifest.json')?.toString()).toBe('{"seq":3}');
  });

  test("a working directory's sessions folder, as the SDK names it", () => {
    expect(sessionDir('/h/.claude', '/work/jobs/ab-12/repo')).toBe(
      '/h/.claude/projects/-work-jobs-ab-12-repo'
    );
    expect(sessionDir('/h/.claude', `/${'x'.repeat(300)}`)).toBeNull();
  });
});

describe('running a moved job', () => {
  let root: string;
  let saved: string | undefined;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'moved-run-'));
    saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
  });
  afterEach(async () => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
    await rm(root, { recursive: true, force: true });
  });

  class MovedApi extends NotesGraphApi {
    constructor(private readonly checkpoint: Uint8Array) {
      super('http://127.0.0.1:9', 'pat');
    }
    override async getJob() {
      return { log: 'what the laptop did\n' } as Job;
    }
    override async downloadCheckpoint() {
      return this.checkpoint;
    }
  }

  test('resumes the session it brought, told where it is now', async () => {
    const checkpoint = tarGz(
      tarEntry(
        'manifest.json',
        Buffer.from(
          JSON.stringify({
            seq: 2,
            device: 'laptop',
            session: { id: 'sess-9' },
          })
        )
      ),
      tarEntry('session.jsonl', Buffer.from('{"type":"user"}\n'))
    );
    const seen: { options?: Options; prompt?: string } = {};
    const query = ((params: { prompt: any; options?: Options }) => {
      seen.options = params.options;
      return (async function* () {
        const first = await params.prompt[Symbol.asyncIterator]().next();
        seen.prompt = first.value?.message.content;
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'carried on',
          num_turns: 1,
        } as unknown as SDKMessage;
      })();
    }) as any;
    const lines: string[] = [];
    const outcome = await runJob(
      {
        id: 'job-5678',
        movedFrom: 'job-1',
        agentName: 'Claude Code',
        instructions: 'go',
        context: 'the task',
        model: 'claude-code',
        status: 'running',
        title: null,
        profile: {
          systemPrompt: 'Be the agent.',
          allowedTools: [],
          mcpServers: [],
          workdir: 'job',
          toolTimeoutMs: 60_000,
          automation: { setup: [], tools: [], teardown: [] },
        },
      },
      {
        api: new MovedApi(checkpoint),
        workspaceId: 'ws',
        settings: { workRoot: root, anthropicApiKey: 'sk-test' },
        query,
        say: line => lines.push(line),
        signal: new AbortController().signal,
        findSession: async () => true,
      }
    );
    expect(outcome.result).toBe('carried on');
    expect(seen.options?.resume).toBe('sess-9');
    expect(seen.prompt).toContain('moved from laptop to the cloud runner');
    expect(lines.join('\n')).toContain('Conversation: resumed');
  });
});

describe('restoring a moved run', () => {
  let root: string;
  let origin: string;
  let laptop: string;
  let cloud: string;
  let jobDir: string;
  let configDir: string;
  let base: string;
  let head: string;
  let snapshot: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'moved-'));
    origin = join(root, 'origin.git');
    laptop = join(root, 'laptop');
    cloud = join(root, 'cloud');
    jobDir = join(root, 'job');
    configDir = join(root, 'claude');
    await mkdir(jobDir);
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'clone', '-q', origin, laptop);
    await writeFile(join(laptop, 'a.txt'), 'one\n');
    await mkdir(join(laptop, 'pkg'));
    await writeFile(join(laptop, 'pkg', 'b.txt'), 'b\n');
    git(laptop, 'add', '-A');
    git(laptop, 'commit', '-q', '-m', 'start');
    git(laptop, 'push', '-q', 'origin', 'main');
    base = git(laptop, 'rev-parse', 'HEAD');

    // The run on the laptop: a branch, a commit of its own, then changes
    // it hadn't committed when the lid closed.
    git(laptop, 'checkout', '-q', '-b', 'personal-1-feature');
    await writeFile(join(laptop, 'a.txt'), 'two\n');
    git(laptop, 'commit', '-q', '-am', 'run commit');
    head = git(laptop, 'rev-parse', 'HEAD');
    await writeFile(join(laptop, 'a.txt'), 'three, uncommitted\n');
    await writeFile(join(laptop, 'pkg', 'new.txt'), 'untracked\n');

    // wf's snapshot: a private index, a commit on HEAD, a bundle from base.
    const index = { ...env, GIT_INDEX_FILE: join(root, 'ckpt.index') };
    execFileSync('git', ['add', '-A'], { cwd: laptop, env: index });
    const tree = execFileSync('git', ['write-tree'], {
      cwd: laptop,
      env: index,
      encoding: 'utf8',
    }).trim();
    snapshot = git(
      laptop,
      'commit-tree',
      tree,
      '-p',
      head,
      '-m',
      'wf checkpoint'
    );
    git(laptop, 'update-ref', 'refs/wf/checkpoints/job-1', snapshot);
    const packed = join(root, 'packed');
    await mkdir(packed);
    git(
      laptop,
      'bundle',
      'create',
      join(packed, 'work.bundle'),
      `${base}..refs/wf/checkpoints/job-1`
    );
    await writeFile(
      join(packed, 'manifest.json'),
      JSON.stringify({
        version: 1,
        jobId: 'job-1',
        seq: 4,
        takenAt: '2026-11-28T10:00:00+00:00',
        device: 'laptop',
        cwd: join(laptop, 'pkg'),
        session: { id: 'sess-1', copied: true },
        repo: {
          top: laptop,
          remote: 'git@github.com:imdark/notes-graph.git',
          base,
          head,
          checkpoint: snapshot,
          headBranch: 'personal-1-feature',
        },
        outside: ['/Users/me/.zshrc'],
      })
    );
    await writeFile(join(packed, 'session.jsonl'), '{"type":"user"}\n');
    execFileSync(
      'tar',
      [
        '-czf',
        join(root, 'checkpoint.tgz'),
        '-C',
        packed,
        'manifest.json',
        'work.bundle',
        'session.jsonl',
      ],
      { env }
    );

    // The cloud's checkout: the repo at origin's main, on a branch of its own.
    git(root, 'clone', '-q', origin, cloud);
    git(cloud, 'checkout', '-q', '-b', 'cloud/abc');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const job = { id: 'job-2', movedFrom: 'job-1' } as Job;
  const api = (checkpoint: Uint8Array | null) =>
    ({
      getJob: async () => ({ log: 'what the laptop did\n' }),
      downloadCheckpoint: async () => checkpoint,
    }) as unknown as NotesGraphApi;

  const restore = async (
    checkpoint: Uint8Array | null,
    overrides: Partial<Parameters<typeof restoreMoved>[2]> = {}
  ) => {
    const said: string[] = [];
    const restored = await restoreMoved(job, 'THE TASK', {
      api: api(checkpoint),
      workspaceId: 'ws',
      jobDir,
      cwd: cloud,
      repo: 'https://github.com/imdark/notes-graph',
      say: line => said.push(line),
      configDir,
      findSession: async () => true,
      ...overrides,
    });
    return { restored, said: said.join('\n') };
  };

  test('the work comes back uncommitted on the run’s branch, and the conversation resumes', async () => {
    const { restored, said } = await restore(
      await readFile(join(root, 'checkpoint.tgz'))
    );
    expect(git(cloud, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(cloud, 'branch', '--show-current')).toBe('personal-1-feature');
    expect(await readFile(join(cloud, 'a.txt'), 'utf8')).toBe(
      'three, uncommitted\n'
    );
    // Unstaged, as the laptop had it (the helper trims the leading space).
    expect(git(cloud, 'status', '--porcelain')).toBe('M a.txt\n?? pkg/new.txt');
    expect(git(cloud, 'diff', '--cached', '--name-only')).toBe('');
    // The same subfolder it worked in.
    expect(restored.cwd).toBe(join(cloud, 'pkg'));
    expect(restored.base).toBe(base);
    expect(restored.resume).toBe('sess-1');
    const placed = join(
      sessionDir(configDir, restored.cwd) as string,
      'sess-1.jsonl'
    );
    expect(await readFile(placed, 'utf8')).toBe('{"type":"user"}\n');
    expect(restored.prompt).toContain('moved from laptop to the cloud runner');
    expect(restored.prompt).toContain(`now ${join(cloud, 'pkg')}`);
    expect(restored.prompt).toContain('/Users/me/.zshrc');
    expect(said).toContain('Restoring checkpoint #4 of job job-1');
    expect(said).toContain('2 files uncommitted');
    expect(
      await readFile(join(jobDir, 'moved-from', 'transcript.log'), 'utf8')
    ).toBe('what the laptop did\n');
  });

  test("a session the SDK doesn't find starts from the task, with the work and the transcript", async () => {
    const { restored } = await restore(
      await readFile(join(root, 'checkpoint.tgz')),
      { findSession: async () => false }
    );
    expect(restored.resume).toBeUndefined();
    expect(restored.prompt.startsWith('THE TASK')).toBe(true);
    expect(restored.prompt).toContain('git status');
    expect(restored.prompt).toContain('transcript.log');
    expect(git(cloud, 'rev-parse', 'HEAD')).toBe(head);
  });

  test('no checkpoint: it starts over from the task, told it moved', async () => {
    const { restored, said } = await restore(null);
    expect(restored.resume).toBeUndefined();
    expect(restored.cwd).toBe(cloud);
    expect(restored.prompt.startsWith('THE TASK')).toBe(true);
    expect(restored.prompt).toContain('did not come along');
    expect(said).toContain('sent no checkpoint');
  });

  test('a run in another repo is refused', async () => {
    await expect(
      restore(await readFile(join(root, 'checkpoint.tgz')), {
        repo: 'https://github.com/imdark/workflow',
      })
    ).rejects.toThrow(/only has imdark\/workflow/);
  });

  test("a base origin never had: the work doesn't come back, and the agent is told", async () => {
    // A bundle whose prerequisite is a commit only the laptop has.
    const local = git(laptop, 'rev-parse', 'HEAD');
    const packed = join(root, 'packed');
    await rm(join(packed, 'work.bundle'));
    git(
      laptop,
      'bundle',
      'create',
      join(packed, 'work.bundle'),
      `${local}..refs/wf/checkpoints/job-1`
    );
    execFileSync(
      'tar',
      [
        '-czf',
        join(root, 'checkpoint.tgz'),
        '-C',
        packed,
        'manifest.json',
        'work.bundle',
        'session.jsonl',
      ],
      { env }
    );
    const { restored, said } = await restore(
      await readFile(join(root, 'checkpoint.tgz'))
    );
    expect(said).toContain('Work: not restored');
    expect(restored.base).toBeUndefined();
    expect(restored.prompt).toContain('could not be restored');
    expect(git(cloud, 'branch', '--show-current')).toBe('cloud/abc');
  });
});
