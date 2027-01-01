/**
 * Runs as a user of their own. A test can't change user, so a stand-in marks
 * each command it starts instead; container-test/isolation.mjs checks the
 * real thing in the image.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AgentUser, asJob, FileTooLarge, isolationGap } from '../agent-user';
import { type Job, NotesGraphApi } from '../api';
import type { CredentialProxy } from '../credential-proxy';
import { type RunContext, runServer } from '../run-tools';
import { runClaimed, type ServeOptions } from '../serve';
import type { SuspendedRun } from '../suspend';
import { jobPath, readSuspended, saveSuspended } from '../suspend';
import { jobDir } from '../workdir';
import { FakeNotesGraph } from './fake-notesgraph';

const ID = 'job-1234abcd-ffff';
let root: string;
let user: AgentUser;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'agent-user-'));
  user = new AgentUser(
    'agent',
    join(root, 'agent'),
    process.getuid!(),
    (command, args) => ['env', ['AS_AGENT=1', command, ...args]]
  );
  vi.stubEnv('RUNNER_NG_TOKEN', 'the-runners-token');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('a command in a job', () => {
  const shell = { env: { PATH: '/bin', JOB_ID: 'j' } };

  test("gets the job's environment alone when it has its own user", () => {
    expect(asJob({ ...shell, user }, 'git', ['status'])).toEqual({
      command: 'env',
      args: ['AS_AGENT=1', 'git', 'status'],
      env: shell.env,
    });
  });

  test("keeps the runner's when it has not", () => {
    const { command, env } = asJob(shell, 'git', ['status']);
    expect(command).toBe('git');
    expect(env).toMatchObject({ RUNNER_NG_TOKEN: 'the-runners-token' });
  });

  test('drops every capability on the way to the real user', () => {
    const [command, args] = new AgentUser('agent', '/h', 1001).wrap('id', []);
    expect(command).toBe('setpriv');
    expect(args).toEqual(
      expect.arrayContaining([
        '--reuid',
        'agent',
        '--ambient-caps=-all',
        '--inh-caps=-all',
        '--no-new-privs',
      ])
    );
    expect(args.slice(-2)).toEqual(['--', 'id']);
  });
});

describe("a job's files", () => {
  test('are written, read and removed', async () => {
    const dir = join(root, 'a b');
    const file = join(dir, "it's.txt");
    await user.files.mkdir(dir);
    await user.files.write(file, 'two\nlines\n');
    expect((await user.files.read(file)).toString()).toBe('two\nlines\n');
    await user.files.remove(dir);
    expect(await readdir(root)).toEqual([]);
  });

  test('are refused when too large, or no file', async () => {
    await writeFile(join(root, 'big'), 'x'.repeat(300_000));
    const read = user.files.read(join(root, 'big'), 10);
    await expect(read).rejects.toThrow(FileTooLarge);
    await expect(read).rejects.toMatchObject({ size: 300_000 });
    await expect(user.files.read(root)).rejects.toThrow(/is not a file/);
  });

  test('are uploaded as that user reads them', async () => {
    const read = vi
      .spyOn(user.files, 'read')
      .mockRejectedValue(new Error('Permission denied'));
    const { instance } = runServer({
      api: new NotesGraphApi('http://127.0.0.1:1', 'pat'),
      workspaceId: 'ws',
      jobId: ID,
      say: () => {},
      signal: new AbortController().signal,
      files: user.files,
    } as unknown as RunContext) as any;
    await writeFile(join(root, 'out.txt'), 'the runner can read this');
    const reply = await instance._registeredTools.upload_artifact.handler(
      { path: join(root, 'out.txt') },
      {}
    );
    expect(read).toHaveBeenCalledOnce();
    expect(reply.isError).toBe(true);
    expect(reply.content[0].text).toMatch(/Could not read .*Permission denied/);
  });

  test('go with the job, read-only folders included', async () => {
    const job = await jobDir(root, 'j', false, user);
    expect((await stat(job.path)).mode & 0o777).toBe(0o770);
    await mkdir(join(job.path, 'cache'));
    await writeFile(join(job.path, 'cache', 'f'), '');
    await chmod(join(job.path, 'cache'), 0o500);
    await job.dispose();
    expect(await readdir(join(root, 'jobs'))).toEqual([]);
  });
});

describe('the check before the first job', () => {
  const listening = async () => {
    const server = createServer(socket => socket.end());
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    return { server, target: { host: '127.0.0.1', port } };
  };

  test('finds an address the user reaches, and nothing once it does not', async () => {
    const { server, target } = await listening();
    // The stand-in is this process's own user, who may read its environment:
    // Linux has no process 0, so here only the network counts.
    expect(await isolationGap(user, target, 0)).toBe(
      `it can reach 127.0.0.1:${target.port} without the credential proxy`
    );
    await new Promise(r => server.close(r));
    expect(await isolationGap(user, target, 0)).toBeNull();
  });

  test.runIf(process.platform === 'linux')(
    "finds the runner's environment when the user can read it",
    async () => {
      expect(await isolationGap(user, { host: '127.0.0.1', port: 1 })).toBe(
        "it can read the runner's environment"
      );
    }
  );

  test('a user nothing can be run as is not taken for one shut in', async () => {
    const broken = new AgentUser('agent', root, 1, () => ['false', []]);
    expect(await isolationGap(broken, { host: '127.0.0.1', port: 1 })).toMatch(
      /could not run anything as agent/
    );
  });
});

describe("a suspended run's state", () => {
  const file = () => join(jobPath(root, ID), 'suspended.json');

  beforeEach(async () => {
    await mkdir(jobPath(root, ID), { recursive: true });
    await saveSuspended(root, {
      version: 1,
      jobId: ID,
    } as unknown as SuspendedRun);
  });

  test("is read when it is the runner's own", async () => {
    expect(await readSuspended(root, ID)).toMatchObject({ jobId: ID });
  });

  test('is not read through a symlink the run put there', async () => {
    await rename(file(), join(root, 'elsewhere.json'));
    await symlink(join(root, 'elsewhere.json'), file());
    expect(await readSuspended(root, ID)).toBeNull();
  });

  test("is not read when another user, the run's, wrote it", async () => {
    vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1);
    expect(await readSuspended(root, ID)).toBeNull();
  });

  test('is not written through a symlink the run put there', async () => {
    const victim = join(root, 'victim');
    await writeFile(victim, 'as it was');
    await symlink(victim, `${file()}.new`);
    await saveSuspended(root, {
      version: 1,
      jobId: ID,
      turns: 2,
    } as unknown as SuspendedRun);
    expect(await readFile(victim, 'utf8')).toBe('as it was');
    expect(await readSuspended(root, ID)).toMatchObject({ turns: 2 });
  });
});

describe('a run with its own user', () => {
  let ng: FakeNotesGraph;

  beforeEach(async () => {
    ng = await new FakeNotesGraph().start();
  });
  afterEach(() => ng.stop());

  /** Runs a job; what its steps, its model and the proxy did, in order. */
  const run = async (own: boolean) => {
    const events: string[] = [];
    const steps = join(root, 'steps');
    const note = (step: string) =>
      `echo "${step} \${AS_AGENT:-runner} \${HTTPS_PROXY:-none} $HOME \${RUNNER_NG_TOKEN:-no-token}" >> ${steps}`;
    const drain = () => {
      if (!existsSync(steps)) return;
      events.push(...readFileSync(steps, 'utf8').split('\n').filter(Boolean));
      rmSync(steps);
    };
    const query = ((params: { options: Options }) => {
      const generator = (async function* () {
        drain();
        const spawn = params.options.spawnClaudeCodeProcess;
        events.push(
          `claude ${params.options.env!.HTTPS_PROXY} ${params.options.env!.HOME}`
        );
        if (spawn) {
          const child = spawn({
            command: 'sh',
            args: ['-c', 'echo "$AS_AGENT"'],
            env: process.env,
            signal: new AbortController().signal,
          });
          let out = '';
          for await (const chunk of child.stdout) out += chunk;
          events.push(`claude runs as agent: ${out.trim()}`);
        }
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'done',
          num_turns: 1,
          session_id: 's1',
        } as unknown as SDKMessage;
      })();
      return generator;
    }) as unknown as ServeOptions['query'];
    const credentialProxy = {
      register: (id: string) => {
        drain();
        events.push(`signed in ${id}`);
        return {
          env: { HTTPS_PROXY: 'http://proxy' },
          dispose: () => {
            drain();
            events.push('signed out');
          },
        };
      },
    } as unknown as CredentialProxy;
    const outcome = await runClaimed(
      {
        api: new NotesGraphApi(ng.url, 'pat'),
        workspaces: ['ws'],
        deviceKey: 'cloud',
        runnerId: 'r',
        query,
        settings: {
          workRoot: root,
          anthropicApiKey: 'sk-test',
          ...(own ? { agentUser: user } : {}),
        },
        credentialProxy,
        findSession: async () => true,
      },
      'ws',
      {
        id: ID,
        agentName: 'tidy',
        instructions: 'Tidy',
        context: '',
        model: 'claude-code',
        status: 'running',
        title: null,
        profile: {
          systemPrompt: '',
          allowedTools: [],
          mcpServers: [],
          workdir: 'job',
          toolTimeoutMs: 60_000,
          automation: {
            setup: [{ name: 'setup', run: note('setup') }],
            tools: [],
            teardown: [{ name: 'teardown', run: note('teardown') }],
          },
        },
      } as Job
    );
    drain();
    return { outcome, events };
  };

  test('its steps and Claude Code run as that user, behind the proxy from first to last', async () => {
    const home = user.home;
    expect(await run(true)).toEqual({
      outcome: 'done',
      events: [
        `signed in ${ID}`,
        `setup 1 http://proxy ${home} no-token`,
        `claude http://proxy ${home}`,
        'claude runs as agent: 1',
        `teardown 1 http://proxy ${home} no-token`,
        'signed out',
      ],
    });
  });

  test('without one nothing changes: only Claude Code gets the proxy', async () => {
    const home = process.env.HOME;
    expect(await run(false)).toEqual({
      outcome: 'done',
      events: [
        `setup runner none ${home} no-token`,
        `signed in ${ID}`,
        `claude http://proxy ${home}`,
        'signed out',
        `teardown runner none ${home} no-token`,
      ],
    });
  });
});
