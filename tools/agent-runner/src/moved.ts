/**
 * A run moved here from another device (docs/MOBILE_AGENTS.md in the
 * workflow repo): its laptop was shut, or the person moved it. Before the
 * agent starts, the newest checkpoint the first device sent is restored:
 *
 *   - the work: its git bundle is fetched into the job's worktree, which is
 *     put at the commit the run was on, with the snapshot's changes
 *     uncommitted again and the run's branch name;
 *   - the conversation: Claude Code's session file is placed where the SDK
 *     looks for this working directory, so the run resumes with its whole
 *     context instead of starting over;
 *   - the old transcript, as a file the agent can read.
 *
 * Whatever can't be restored is said in the transcript, and the agent is
 * told what it has to work from.
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { asJob, type JobFiles, ownFiles } from './agent-user';
import type { Job, NotesGraphApi } from './api';
import type { ShellEnv } from './automation';
import { repoFromUrl } from './github';

/** The files a checkpoint may hold; anything else in its tar is ignored. */
export const CHECKPOINT_FILES = [
  'manifest.json',
  'work.bundle',
  'session.jsonl',
  'handoff.md',
] as const;
type CheckpointFile = (typeof CHECKPOINT_FILES)[number];

/** Most a checkpoint may unpack to: a 50 MB bundle and a long session. */
const MAX_UNPACKED_BYTES = 400 * 1024 * 1024;
/** Longest working-directory slug the SDK uses as is; longer ones it hashes. */
const MAX_SLUG = 200;
const GIT_TIMEOUT_MS = 120_000;

const text = (bytes: Uint8Array, start: number, length: number) => {
  const field = bytes.subarray(start, start + length);
  const end = field.indexOf(0);
  return Buffer.from(end < 0 ? field : field.subarray(0, end)).toString('utf8');
};

/** The `path` record of a pax extended header, if it has one. */
function paxPath(body: Uint8Array): string | null {
  for (const line of Buffer.from(body).toString('utf8').split('\n')) {
    const match = /^\d+ path=(.*)$/.exec(line);
    if (match) return match[1];
  }
  return null;
}

/**
 * The checkpoint's files from its gzipped tar: regular files with one of
 * CHECKPOINT_FILES as their name (a leading `./` allowed). Directories,
 * links, other names and anything with a path in it are skipped, so a tar
 * can't write anywhere but where its files are put.
 */
export function readCheckpoint(gz: Uint8Array): Map<CheckpointFile, Buffer> {
  const tar = gunzipSync(gz, { maxOutputLength: MAX_UNPACKED_BYTES });
  const files = new Map<CheckpointFile, Buffer>();
  const wanted = new Set<string>(CHECKPOINT_FILES);
  let offset = 0;
  let longName: string | null = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const size = parseInt(text(header, 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error('The checkpoint is not a readable tar');
    }
    const type = String.fromCharCode(header[156] || 0x30);
    const body = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      longName = paxPath(body) ?? longName;
      continue;
    }
    if (type === 'g' || type === 'L') {
      if (type === 'L') longName = text(body, 0, body.length);
      continue;
    }
    const prefix = text(header, 345, 155);
    const name =
      longName ??
      (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100));
    longName = null;
    const bare = name.replace(/^\.\//, '');
    if ((type === '0' || type === '\0') && wanted.has(bare)) {
      files.set(bare as CheckpointFile, Buffer.from(body));
    }
  }
  return files;
}

/** What a checkpoint's manifest says (wf's checkpoint.py writes it). */
export interface CheckpointManifest {
  seq?: number;
  takenAt?: string;
  why?: string;
  /** The machine it was taken on. */
  device?: string;
  /** The agent's working directory there. */
  cwd?: string;
  session?: { id?: string; copied?: boolean };
  repo?: {
    /** The repo's top level there, so `cwd` maps into this checkout. */
    top?: string;
    remote?: string;
    /** The commit the run started from, and the one it was on. */
    base?: string;
    head?: string;
    /** The snapshot commit in work.bundle: `head` plus everything uncommitted. */
    checkpoint?: string;
    /** The branch checked out when it was taken. */
    headBranch?: string;
    branch?: string;
    bundleSkipped?: string;
    filesSkipped?: string[];
  };
  /** Files the run changed outside the repo; they don't come along. */
  outside?: string[];
}

export function parseManifest(raw: Buffer | undefined): CheckpointManifest {
  if (!raw) throw new Error('The checkpoint has no manifest');
  const value = JSON.parse(raw.toString('utf8')) as unknown;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error("The checkpoint's manifest is not an object");
  }
  return value as CheckpointManifest;
}

/**
 * The folder Claude Code keeps a working directory's sessions in: every
 * character but letters and digits becomes `-` (the SDK's own rule). Null
 * past MAX_SLUG, where the SDK adds a hash this doesn't reproduce.
 */
export function sessionDir(configDir: string, cwd: string): string | null {
  const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  return slug.length > MAX_SLUG ? null : join(configDir, 'projects', slug);
}

interface Git {
  (
    cwd: string,
    args: string[]
  ): Promise<{ ok: boolean; out: string; err: string }>;
}

/** Git as whoever the job runs as; it goes on with the job's files. */
export const movedGit =
  (shell: Pick<ShellEnv, 'env' | 'user'>): Git =>
  (cwd, gitArgs) =>
    new Promise(resolve => {
      const { command, args, env } = asJob(shell, 'git', gitArgs);
      execFile(
        command,
        args,
        { cwd, env, timeout: GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) =>
          resolve({
            ok: !err,
            out: String(stdout ?? '').trim(),
            err: String(stderr ?? '').trim(),
          })
      );
    });

const short = (sha?: string) => (sha ? sha.slice(0, 8) : '?');

export interface RestoreDeps {
  api: NotesGraphApi;
  workspaceId: string;
  /** The job's own directory; the checkpoint is unpacked under it. */
  jobDir: string;
  /** Where setup left the agent to work: the job's checkout, or its directory. */
  cwd: string;
  /** The repo this runner works in (RUNNER_REPO). */
  repo?: string;
  say: (line: string) => void;
  /** Claude Code's config folder (CLAUDE_CONFIG_DIR, else ~/.claude). */
  configDir?: string;
  /** Whether the SDK finds the session for `cwd`; getSessionInfo in the runner. */
  findSession?: (sessionId: string, cwd: string) => Promise<boolean>;
  git?: Git;
  /** Writes what is restored, as whoever the job runs as. */
  files?: JobFiles;
}

export interface Restored {
  /** Where the agent works: `cwd`, or the same subfolder the run was in. */
  cwd: string;
  /** The session to resume, when it is back where Claude Code finds it. */
  resume?: string;
  /** The run's first message here. */
  prompt: string;
  /** The commit its changes count from, when the work came back. */
  base?: string;
}

/**
 * Restore the run `job` goes on from (`job.movedFrom`) into `cwd`. Throws
 * when the work can't go on here at all (another repo); anything less is
 * said, and the run goes on with what there is.
 */
export async function restoreMoved(
  job: Job,
  original: string,
  deps: RestoreDeps
): Promise<Restored> {
  const from = job.movedFrom;
  if (!from) throw new Error('This run was not moved');
  const { api, workspaceId, say } = deps;
  const git = deps.git ?? movedGit({ env: {} });
  const own = deps.files ?? ownFiles;
  const dir = join(deps.jobDir, 'moved-from');
  await own.mkdir(dir);

  // The old transcript, for the agent to read what happened.
  const transcript = join(dir, 'transcript.log');
  let hasTranscript = false;
  try {
    const old = await api.getJob(workspaceId, from, 0);
    if (old.log) {
      await own.write(transcript, old.log);
      hasTranscript = true;
    }
  } catch (err) {
    say(`  Couldn't read the first run's transcript (${err}).`);
  }

  const packed = await api.downloadCheckpoint(workspaceId, from);
  if (!packed) {
    say(
      `↪ Job ${from} sent no checkpoint, so this run starts over from the task.`
    );
    return {
      cwd: deps.cwd,
      prompt: freshPrompt(original, {
        transcript: hasTranscript ? transcript : null,
        restoredWork: false,
      }),
    };
  }
  const files = readCheckpoint(packed);
  const manifest = parseManifest(files.get('manifest.json'));
  for (const [name, bytes] of files) await own.write(join(dir, name), bytes);
  say(
    `↪ Restoring checkpoint #${manifest.seq ?? '?'} of job ${from}` +
      (manifest.device ? `, taken on ${manifest.device}` : '') +
      (manifest.takenAt ? ` at ${manifest.takenAt}` : '') +
      '.'
  );

  // The work.
  const work = await restoreWork(manifest, files, dir, deps, git);
  const cwd = workingDir(manifest, work.top, deps.cwd);

  // The conversation.
  const resume = await restoreSession(manifest, files, cwd, deps);

  const handoff = files.get('handoff.md')?.toString('utf8').trim();
  const where = {
    device: manifest.device ?? 'the other device',
    oldCwd: manifest.cwd,
    cwd,
    branch: work.branch,
    outside: manifest.outside ?? [],
    handoff: handoff || null,
    transcript: hasTranscript ? transcript : null,
    restoredWork: work.restored,
    workNote: work.note,
  };
  return {
    cwd,
    resume,
    base: work.restored ? manifest.repo?.base : undefined,
    prompt: resume ? resumedPrompt(where) : freshPrompt(original, where),
  };
}

interface RestoredWork {
  restored: boolean;
  /** The checkout's top level here, when there is one. */
  top?: string;
  branch?: string;
  /** What the agent should know when the work didn't fully come back. */
  note?: string;
}

async function restoreWork(
  manifest: CheckpointManifest,
  files: Map<CheckpointFile, Buffer>,
  dir: string,
  deps: RestoreDeps,
  git: Git
): Promise<RestoredWork> {
  const { say } = deps;
  const repo = manifest.repo;
  const topHere = await git(deps.cwd, ['rev-parse', '--show-toplevel']);
  // Git gives the top with symlinks resolved; keep the path setup gave when
  // it is the top, so the agent's cwd reads as the job's.
  const top = !topHere.ok
    ? undefined
    : (await realpath(deps.cwd).catch(() => deps.cwd)) === topHere.out
      ? deps.cwd
      : topHere.out;
  if (!repo?.checkpoint) {
    return { restored: false, top };
  }
  const theirs = repoFromUrl(repo.remote)?.toLowerCase();
  const ours = repoFromUrl(deps.repo)?.toLowerCase();
  if (theirs && ours && theirs !== ours) {
    throw new Error(
      `This run worked in ${theirs}, and the cloud runner only has ${ours}, so it can't go on here. Move it to a device with a checkout of ${theirs}.`
    );
  }
  if (!top) {
    throw new Error(
      `The run worked in a git checkout${theirs ? ` of ${theirs}` : ''}, and this agent has none to restore it into.`
    );
  }
  if (!files.has('work.bundle')) {
    const why = repo.bundleSkipped ?? 'the checkpoint has no bundle';
    say(`  Work: not restored (${why}); the checkout is at the base branch.`);
    return {
      restored: false,
      top,
      note: `The work the run had done could not come along (${why}).`,
    };
  }
  const bundle = join(dir, 'work.bundle');
  const heads = await git(top, ['bundle', 'list-heads', bundle]);
  const ref = heads.out
    .split('\n')
    .map(line => line.trim().split(/\s+/))
    .find(([sha]) => sha === repo.checkpoint)?.[1];
  const fetched =
    heads.ok && ref
      ? await git(top, ['fetch', '--no-tags', '--quiet', bundle, ref])
      : heads;
  if (!fetched.ok || !ref) {
    const why = (fetched.err || 'the bundle has no checkpoint commit').split(
      '\n'
    )[0];
    say(`  Work: not restored (git: ${why}).`);
    return {
      restored: false,
      top,
      note:
        `The work the run had done could not be restored here (git: ${why}). ` +
        'It most likely started from a commit that was never pushed.',
    };
  }
  // At the snapshot, then back to the commit it sits on: the run's
  // uncommitted changes are uncommitted again, its own commits as they were.
  const atSnapshot = await git(top, [
    'reset',
    '--quiet',
    '--hard',
    repo.checkpoint,
  ]);
  const unwound =
    atSnapshot.ok &&
    (await git(top, ['reset', '--quiet', `${repo.checkpoint}^`])).ok;
  if (!unwound) {
    say(`  Work: not restored (git: ${atSnapshot.err.split('\n')[0]}).`);
    return {
      restored: false,
      top,
      note: 'The work could not be checked out here.',
    };
  }
  let branch = (await git(top, ['branch', '--show-current'])).out || undefined;
  const wanted = repo.headBranch || repo.branch;
  if (wanted && wanted !== branch) {
    const renamed = await git(top, ['branch', '-M', wanted]);
    if (renamed.ok) branch = wanted;
    else say(`  Kept branch ${branch} (${wanted} is taken here).`);
  }
  const status = await git(top, ['status', '--porcelain']);
  const changed = status.out ? status.out.split('\n').length : 0;
  say(
    `  Work: restored at ${short(repo.head)} on ${branch ?? 'a detached HEAD'}` +
      `, ${changed} file${changed === 1 ? '' : 's'} uncommitted.`
  );
  const skipped = repo.filesSkipped?.length
    ? `Big untracked files that didn't come along: ${repo.filesSkipped.join(', ')}.`
    : undefined;
  return { restored: true, top, branch, note: skipped };
}

/** The same subfolder of the checkout the run worked in, when it can be told. */
function workingDir(
  manifest: CheckpointManifest,
  top: string | undefined,
  fallback: string
): string {
  const { cwd } = manifest;
  const theirTop = manifest.repo?.top;
  if (!top || !cwd || !theirTop) return fallback;
  const inside = relative(theirTop, cwd);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return fallback;
  return join(top, inside);
}

async function restoreSession(
  manifest: CheckpointManifest,
  files: Map<CheckpointFile, Buffer>,
  cwd: string,
  deps: RestoreDeps
): Promise<string | undefined> {
  const id = manifest.session?.id;
  const session = files.get('session.jsonl');
  if (!id || !/^[\w-]+$/.test(id) || !session) {
    deps.say(
      '  Conversation: not in the checkpoint, so it starts from the task.'
    );
    return undefined;
  }
  const configDir =
    deps.configDir ??
    process.env.CLAUDE_CONFIG_DIR ??
    join(process.env.HOME || homedir(), '.claude');
  const folder = sessionDir(configDir, cwd);
  if (!folder) {
    deps.say('  Conversation: the working directory is too long to resume in.');
    return undefined;
  }
  const own = deps.files ?? ownFiles;
  await own.mkdir(folder);
  await own.write(join(folder, `${id}.jsonl`), session);
  if (deps.findSession && !(await deps.findSession(id, cwd))) {
    deps.say(
      "  Conversation: Claude Code doesn't find the restored session, so it starts from the task."
    );
    return undefined;
  }
  deps.say(`  Conversation: resumed (session ${short(id)}).`);
  return id;
}

interface Where {
  device: string;
  oldCwd?: string;
  cwd: string;
  branch?: string;
  outside: string[];
  handoff: string | null;
  transcript: string | null;
  restoredWork: boolean;
  workNote?: string;
}

const common = (where: Where) =>
  [
    where.oldCwd && where.oldCwd !== where.cwd
      ? `The working directory is now ${where.cwd} (it was ${where.oldCwd} on ${where.device}): a path above that starts with the old one now starts with the new one.`
      : `The working directory is ${where.cwd}.`,
    where.branch ? `You are on branch ${where.branch}.` : '',
    where.workNote ?? '',
    where.outside.length
      ? `Files you changed outside the repo stayed on ${where.device}: ${where.outside.join(', ')}.`
      : '',
    `This machine is not ${where.device}: commands or files that only exist there (wf, local scripts and services, other checkouts) may be missing. If a step needs one, do it another way (git and gh are here) and say in your answer what you did instead.`,
    where.handoff
      ? `Before it moved, you wrote this about where you were:\n\n<handoff>\n${where.handoff}\n</handoff>`
      : '',
    'If you were waiting on an answer from the user, ask again: it may have been given meanwhile and will come straight back.',
  ]
    .filter(Boolean)
    .join('\n\n');

/** What a resumed run is told first, under its own restored conversation. */
export function resumedPrompt(where: Where): string {
  return [
    `This run was moved from ${where.device} to the cloud runner, and goes on here: ${where.device} was shut or lost contact, or the user moved it. Your conversation above is restored from the last checkpoint ${where.device} sent, ` +
      (where.restoredWork
        ? 'and the repo is as it was then, uncommitted changes included. '
        : 'but the repo could not be restored (see below). ') +
      'Anything you did after that checkpoint is lost, and a tool call you were in the middle of may not have completed, so check what is already done before redoing anything.',
    common(where),
    'Carry on with the task from where you were.',
  ].join('\n\n');
}

/** What a run that couldn't resume its conversation is told, after the task. */
export function freshPrompt(
  original: string,
  where: Partial<Where> & { transcript: string | null; restoredWork: boolean }
): string {
  const lines = [
    original.trim(),
    '---',
    `You are continuing a run that was moved here from ${where.device ?? 'another device'}; its conversation could not be restored. ` +
      (where.restoredWork
        ? 'The work it had done is restored in the working directory: read git status, git diff and git log before going on, and build on it rather than starting over.'
        : 'Its work did not come along, so start the task from what is in the working directory.') +
      (where.transcript
        ? ` What it did, step by step, is in its transcript at ${where.transcript}; read the end of it first.`
        : ''),
  ];
  if (where.cwd) lines.push(common(where as Where));
  return lines.join('\n\n');
}
