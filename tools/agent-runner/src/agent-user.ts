/**
 * The user agent runs run as when RUNNER_ISOLATE=1 (start.sh). The runner
 * keeps its own user, whose environment holds every key; Claude Code and
 * whatever else runs in a job's folder (setup steps, tools, git) runs as this
 * one, which the firewall lets reach nothing but the credential proxy.
 *
 * The runner also reads and writes a job's files as this user. The agent
 * names those paths and can put a symlink at any of them, so with its own
 * rights the runner would read out, or overwrite, what it keeps from the run.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Wraps a command so that it runs as the agent's user. */
export type Wrap = (command: string, args: string[]) => [string, string[]];

/** Most the runner reads of a file unless the caller says otherwise. */
const MAX_READ_BYTES = 64 * 1024 * 1024;

export class FileTooLarge extends Error {
  constructor(
    path: string,
    readonly size: number
  ) {
    super(`${path} is too large (${size} bytes)`);
  }
}

/** A job's files. Every path may have been chosen by the agent. */
export interface JobFiles {
  /** Throws for anything but a regular file, and FileTooLarge past `max`. */
  read(path: string, max?: number): Promise<Buffer>;
  write(path: string, data: string | Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  mkdtemp(prefix: string): Promise<string>;
  remove(path: string): Promise<void>;
}

/** The files as the runner's own user: no isolation. */
export const ownFiles: JobFiles = {
  async read(path, max = MAX_READ_BYTES) {
    const info = await stat(path);
    if (!info.isFile()) throw new Error(`${path} is not a file`);
    if (info.size > max) throw new FileTooLarge(path, info.size);
    return await readFile(path);
  },
  write: (path, data) => writeFile(path, data),
  async mkdir(path) {
    await mkdir(path, { recursive: true });
  },
  mkdtemp: prefix => mkdtemp(join(tmpdir(), prefix)),
  remove: path => rm(path, { recursive: true, force: true }),
};

/**
 * `setpriv` rather than spawn's `uid`: the runner's capabilities are ambient,
 * so they would survive a plain change of user.
 */
const setpriv =
  (user: string): Wrap =>
  (command, args) => [
    'setpriv',
    [
      '--reuid',
      user,
      '--regid',
      user,
      '--init-groups',
      '--inh-caps=-all',
      '--ambient-caps=-all',
      '--no-new-privs',
      '--',
      command,
      ...args,
    ],
  ];

/**
 * How to start a command in a job's folder: as the agent's user with the
 * job's environment alone when there is one, else as the runner always did.
 */
export function asJob(
  shell: { env: Record<string, string | undefined>; user?: AgentUser },
  command: string,
  args: string[]
): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (!shell.user) {
    return { command, args, env: { ...process.env, ...shell.env } };
  }
  const [wrapped, wrappedArgs] = shell.user.wrap(command, args);
  return {
    command: wrapped,
    args: wrappedArgs,
    env: shell.env as NodeJS.ProcessEnv,
  };
}

export class AgentUser {
  readonly wrap: Wrap;
  readonly files: JobFiles;

  constructor(
    readonly name: string,
    /** Its HOME: Claude's sessions, wf's tickets. Not the runner's. */
    readonly home: string,
    readonly uid: number,
    /** A stand-in in tests, which can't change user. */
    wrap?: Wrap
  ) {
    this.wrap = wrap ?? setpriv(name);
    this.files = {
      read: (path, max) => this.read(path, max ?? MAX_READ_BYTES),
      write: async (path, data) => {
        await this.sh('cat > "$1"', [path], { input: data });
      },
      mkdir: async path => {
        await this.sh('mkdir -p -- "$1"', [path]);
      },
      mkdtemp: async prefix =>
        (await this.sh('mktemp -d "/tmp/$1XXXXXX"', [prefix]))
          .toString()
          .trim(),
      remove: async path => {
        await this.sh('rm -rf -- "$1"', [path]);
      },
    };
  }

  static find(name: string, home: string): AgentUser {
    const uid = Number(execFileSync('id', ['-u', name], { encoding: 'utf8' }));
    return new AgentUser(name, home, uid);
  }

  /** Empties a folder of the agent's, read-only subfolders included. */
  async clear(dir: string): Promise<void> {
    await this.sh(
      'chmod -R u+rwX -- "$1" 2>/dev/null; find "$1" -mindepth 1 -delete',
      [dir]
    );
  }

  /** Just what a command needs; nothing of the runner's environment. */
  private get env() {
    return { PATH: process.env.PATH, HOME: this.home, LANG: 'C.UTF-8' };
  }

  private async read(path: string, max: number): Promise<Buffer> {
    const size = Number(
      await this.sh(
        '[ -f "$1" ] || { echo "$1 is not a file" >&2; exit 1; }; wc -c < "$1"',
        [path]
      )
    );
    if (size > max) throw new FileTooLarge(path, size);
    return await this.sh('exec cat -- "$1"', [path], { max });
  }

  private sh(
    script: string,
    args: string[],
    {
      input,
      max = 1024 * 1024,
    }: { input?: string | Uint8Array; max?: number } = {}
  ): Promise<Buffer> {
    const [command, argv] = this.wrap('sh', ['-c', script, 'sh', ...args]);
    return new Promise((resolve, reject) => {
      const child = spawn(command, argv, {
        cwd: '/',
        env: this.env as NodeJS.ProcessEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out: Buffer[] = [];
      let size = 0;
      let err = '';
      let tooLarge = false;
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > max) {
          tooLarge = true;
          child.kill('SIGKILL');
        } else out.push(chunk);
      });
      child.stderr
        .setEncoding('utf8')
        .on('data', (text: string) => (err = (err + text).slice(-2000)));
      child.stdin.on('error', () => {});
      child.on('error', reject);
      child.on('close', code => {
        if (tooLarge) reject(new FileTooLarge(args[0], size));
        else if (code !== 0)
          reject(new Error(err.trim() || `${command} exited with ${code}`));
        else resolve(Buffer.concat(out));
      });
      child.stdin.end(input ?? '');
    });
  }

  /** Run a Node script as the agent; its exit code and output. */
  node(
    script: string,
    args: string[],
    options: { cwd?: string; timeoutMs?: number } = {}
  ): Promise<{ code: number; out: string }> {
    const [command, argv] = this.wrap(process.execPath, [
      '--input-type=module',
      '-e',
      script,
      '--',
      ...args,
    ]);
    return new Promise(resolve => {
      execFile(
        command,
        argv,
        {
          cwd: options.cwd ?? '/',
          env: this.env as NodeJS.ProcessEnv,
          timeout: options.timeoutMs ?? 20_000,
        },
        (error, stdout, stderr) => {
          const code = (error as { code?: unknown } | null)?.code;
          resolve({
            code: !error ? 0 : typeof code === 'number' ? code : -1,
            out: `${stdout}${stderr}`.trim(),
          });
        }
      );
    });
  }
}

const PROBE = `
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
const [pid, host, port] = process.argv.slice(1);
let open = '';
try { readFileSync('/proc/' + pid + '/environ'); open = "it can read the runner's environment"; } catch {}
const done = () => { console.log('probed:' + open); process.exit(0); };
const socket = connect({ host, port: Number(port) });
socket.on('connect', () => { open ||= 'it can reach ' + host + ':' + port + ' without the credential proxy'; done(); });
socket.on('error', done);
setTimeout(done, 5000);
`;

/**
 * What the agent's user can do that it must not, or null when it is shut in:
 * read this process's environment, or connect to `target`, an address this
 * process reaches. The runner asks before it takes a job, so a missing
 * firewall rule stops it instead of going unnoticed.
 */
export async function isolationGap(
  user: AgentUser,
  target: { host: string; port: number },
  /** The process whose environment must stay out of reach: this one. */
  pid = process.pid
): Promise<string | null> {
  const { code, out } = await user.node(PROBE, [
    String(pid),
    target.host,
    String(target.port),
  ]);
  const probed = /^probed:(.*)$/m.exec(out);
  if (code !== 0 || !probed) {
    return `could not run anything as ${user.name}: ${out.slice(-300)}`;
  }
  return probed[1] || null;
}
