import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { BadRequest } from '../../base';
import { SessionNumbers } from './session-numbers';

/** Harnesses a device is asked to run, each launched through `wf`. */
export const TERMINAL_HARNESSES = [
  'claude',
  'codex',
  'gemini',
  'shell',
] as const;
export type TerminalHarness = (typeof TERMINAL_HARNESSES)[number];

/** Output kept per session so a browser that reconnects sees the screen. */
export const SCROLLBACK_LIMIT = 512 * 1024;
const MAX_SESSIONS_PER_DEVICE = 8;
const MAX_DIMENSION = 500;

export type TerminalStatus =
  /** Waiting for the device to start the harness. */
  'starting' | 'running' | 'exited';

export interface TerminalSession {
  id: string;
  workspaceId: string;
  deviceKey: string;
  harness: TerminalHarness;
  /** A harness conversation to pick up again, when the device has one. */
  resume: string | null;
  /**
   * The folder device the session was opened in, and that folder's path on
   * the machine, where the harness starts; null starts it in the device's
   * own folder.
   */
  folderKey: string | null;
  /**
   * Where the harness works: where it started, and then where the device
   * says it went (`terminal:device:place`), a worktree say, so that one
   * started again in its place starts there.
   */
  cwd: string | null;
  /** The harness conversation it is in, once the device has said; what to resume. */
  conversation: string | null;
  /** The folder that conversation began in, which is where it can be resumed. */
  conversationCwd: string | null;
  /**
   * What the harness last called its window (see takeTitle): Claude Code
   * and the like name it after the task once they are on one. Null until
   * then.
   */
  title: string | null;
  /** What whoever opened it called it; null leaves the naming to `title`. */
  name: string | null;
  /** The model the harness was asked to start on; null is its own default. */
  model: string | null;
  /** What it goes by until it has a title or a name; see SessionNumbers. */
  number: number;
  userId: string;
  cols: number;
  rows: number;
  status: TerminalStatus;
  exitCode: number | null;
  createdAt: number;
  updatedAt: number;
  /** Total characters ever output; a viewer asks for what follows its own. */
  length: number;
}

interface Stored extends TerminalSession {
  scrollback: string;
  /** The start of a title the last output ended in the middle of. */
  titlePending: string;
}

const MAX_TITLE = 80;
/** Longer than any title worth keeping; an unfinished one past it is dropped. */
const MAX_TITLE_PENDING = 1024;
// OSC 0 (icon and title) and OSC 2 (title), ended by BEL or ESC \.
// eslint-disable-next-line no-control-regex
const TITLE_SEQUENCE = /\x1b\](?:0|2);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

/** A title as a line of a list: no control characters, spinner or padding. */
export const cleanTitle = (raw: string): string | null => {
  const title = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    // Harnesses lead with a status glyph that changes as they work.
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  return title ? title.slice(0, MAX_TITLE) : null;
};

/**
 * The window title in a session's output, the way a terminal reads it: the
 * last "set title" escape sequence. Output arrives in pieces, so a sequence
 * cut off at the end of one is carried in `pending` to the next. `title` is
 * null when this piece set none.
 */
export function takeTitle(
  pending: string,
  data: string
): { title: string | null; pending: string } {
  const text = pending + data;
  let title: string | null = null;
  let end = 0;
  for (const match of text.matchAll(TITLE_SEQUENCE)) {
    title = cleanTitle(match[1]) ?? title;
    end = match.index + match[0].length;
  }
  // A sequence begun and not ended yet (its ESC \\ may itself be cut in
  // two), or a last ESC that may begin one.
  const rest = text.slice(end);
  const open = rest.lastIndexOf('\x1b]');
  const tail = open === -1 ? '' : rest.slice(open);
  if (
    // eslint-disable-next-line no-control-regex
    /^\x1b\](?:0|2)?;?[^\x07\x1b]*\x1b?$/.test(tail) &&
    tail.length <= MAX_TITLE_PENDING
  ) {
    return { title, pending: tail };
  }
  return { title, pending: rest.endsWith('\x1b') ? '\x1b' : '' };
}

const clampSize = (value: unknown, fallback: number) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= MAX_DIMENSION ? n : fallback;
};

export const parseHarness = (value: unknown): TerminalHarness => {
  if ((TERMINAL_HARNESSES as readonly string[]).includes(value as string)) {
    return value as TerminalHarness;
  }
  throw new BadRequest(
    `harness must be one of ${TERMINAL_HARNESSES.join(', ')}`
  );
};

/**
 * The folder a session asked to start in: a folder device registered on the
 * machine the session opens on. The path comes from the registry, never from
 * the viewer, so a browser can't point a harness at a folder of its choosing.
 */
export function terminalFolder(
  folder: {
    key: string;
    kind: string;
    parentKey: string | null;
    path: string | null;
  } | null,
  deviceKey: string
): { key: string; path: string } {
  if (
    !folder ||
    folder.kind !== 'folder' ||
    folder.parentKey !== deviceKey ||
    !folder.path
  ) {
    throw new BadRequest('That folder is not registered on this device.');
  }
  return { key: folder.key, path: folder.path };
}

/**
 * A model as a harness takes it on its command line: an alias ("haiku") or
 * a full id, kept to an alphabet that is one argument and nothing else.
 */
export const parseModel = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9._[\]-]{1,64}$/.test(value)) {
    throw new BadRequest('model must be a model name');
  }
  return value;
};

/** The name someone gave a session when opening it. */
export const parseName = (value: unknown): string | null =>
  typeof value === 'string' ? cleanTitle(value) : null;

/**
 * Where a shell is to start, as a path on its device: an absolute one, of
 * one line. (A shell can go anywhere once it runs; this only saves typing
 * `cd` into it. The device refuses a folder it does not have.)
 */
export const parseCwd = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.length > 4096 ||
    // eslint-disable-next-line no-control-regex
    /[\x00-\x1f]/.test(value)
  ) {
    throw new BadRequest('cwd must be an absolute path');
  }
  return value;
};

/** Opaque id a harness resumes by: kept to a shell-safe alphabet. */
export const parseResume = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value)) {
    throw new BadRequest('resume must be a conversation id');
  }
  return value;
};

/**
 * Terminal sessions on devices, and the screen each has shown.
 *
 * The harness runs on the device; this keeps only the recent output, so a
 * browser can leave and come back to the same session. Held in memory: a
 * server restart ends the sessions' scrollback, not the harness, which the
 * device can offer again through `resume`.
 */
@Injectable()
export class TerminalSessionService {
  private readonly sessions = new Map<string, Stored>();

  constructor(
    private readonly numbers: SessionNumbers = new SessionNumbers()
  ) {}

  open(input: {
    workspaceId: string;
    deviceKey: string;
    userId: string;
    harness: unknown;
    resume?: unknown;
    /** What to call it, and the model to start the harness on. */
    title?: unknown;
    model?: unknown;
    /** A folder registered on the device; the gateway reads it from there. */
    folder?: { key: string; path: string } | null;
    /** For a shell with no folder: a path on the device to start in. */
    cwd?: unknown;
    cols?: unknown;
    rows?: unknown;
  }): TerminalSession {
    const live = this.list(input.workspaceId, input.deviceKey).filter(
      s => s.status !== 'exited'
    );
    if (live.length >= MAX_SESSIONS_PER_DEVICE) {
      throw new BadRequest(
        `${MAX_SESSIONS_PER_DEVICE} sessions are open on this device already`
      );
    }
    const now = Date.now();
    const id = randomUUID();
    const harness = parseHarness(input.harness);
    const resume = parseResume(input.resume);
    // A shell has no model to start on.
    const model = harness === 'shell' ? null : parseModel(input.model);
    const session: Stored = {
      id,
      workspaceId: input.workspaceId,
      deviceKey: input.deviceKey,
      harness,
      resume,
      folderKey: input.folder?.key ?? null,
      cwd:
        input.folder?.path ??
        (harness === 'shell' ? parseCwd(input.cwd) : null),
      conversation: null,
      conversationCwd: null,
      title: null,
      name: parseName(input.title),
      model,
      // Taken last: nothing above can throw and leave a number held.
      number: this.numbers.take(input.workspaceId, harness, id),
      userId: input.userId,
      cols: clampSize(input.cols, 120),
      rows: clampSize(input.rows, 32),
      status: 'starting',
      exitCode: null,
      createdAt: now,
      updatedAt: now,
      length: 0,
      scrollback: '',
      titlePending: '',
    };
    this.sessions.set(session.id, session);
    return this.view(session);
  }

  get(workspaceId: string, id: string): TerminalSession | null {
    const s = this.sessions.get(id);
    return s && s.workspaceId === workspaceId ? this.view(s) : null;
  }

  list(workspaceId: string, deviceKey?: string): TerminalSession[] {
    return [...this.sessions.values()]
      .filter(
        s =>
          s.workspaceId === workspaceId &&
          (deviceKey === undefined || s.deviceKey === deviceKey)
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(s => this.view(s));
  }

  /** Sessions the device has not started yet. */
  pending(workspaceId: string, deviceKey: string): TerminalSession[] {
    return this.list(workspaceId, deviceKey).filter(
      s => s.status === 'starting'
    );
  }

  /**
   * Where the device says a session's harness works now, and its
   * conversation; null when the session is gone or nothing changed. What is
   * not one (a path that isn't absolute, an id that isn't one) is left out.
   */
  place(
    workspaceId: string,
    id: string,
    place: { cwd?: unknown; conversation?: unknown; conversationCwd?: unknown }
  ) {
    const s = this.find(workspaceId, id);
    if (!s || s.status === 'exited') return null;
    const valid = <T>(parse: (v: unknown) => T | null, value: unknown) => {
      try {
        return parse(value);
      } catch {
        return null;
      }
    };
    const cwd = valid(parseCwd, place.cwd) ?? s.cwd;
    const conversation =
      valid(parseResume, place.conversation) ?? s.conversation;
    const conversationCwd =
      valid(parseCwd, place.conversationCwd) ?? s.conversationCwd;
    if (
      cwd === s.cwd &&
      conversation === s.conversation &&
      conversationCwd === s.conversationCwd
    ) {
      return null;
    }
    s.cwd = cwd;
    s.conversation = conversation;
    s.conversationCwd = conversationCwd;
    s.updatedAt = Date.now();
    return this.view(s);
  }

  markRunning(workspaceId: string, id: string) {
    const s = this.find(workspaceId, id);
    if (!s || s.status === 'exited') return null;
    s.status = 'running';
    s.updatedAt = Date.now();
    return this.view(s);
  }

  /**
   * Add output. `offset` is where the device says it starts: the device
   * numbers its output itself, since it also sends it straight to viewers
   * over a direct channel and both copies must agree. Ahead of what is held
   * here means output never arrived (the device dropped it while this
   * server was unreachable): what is kept no longer leads up to it, so it
   * goes, and viewers start over from there.
   */
  append(workspaceId: string, id: string, data: string, offset?: unknown) {
    const s = this.find(workspaceId, id);
    if (!s) return null;
    if (
      typeof offset === 'number' &&
      Number.isSafeInteger(offset) &&
      offset > s.length
    ) {
      s.scrollback = '';
      s.length = offset;
      s.titlePending = '';
    }
    s.scrollback += data;
    s.length += data.length;
    if (s.scrollback.length > SCROLLBACK_LIMIT) {
      s.scrollback = s.scrollback.slice(-SCROLLBACK_LIMIT);
    }
    const taken = takeTitle(s.titlePending, data);
    s.titlePending = taken.pending;
    if (taken.title) s.title = taken.title;
    s.status = s.status === 'starting' ? 'running' : s.status;
    s.updatedAt = Date.now();
    return this.view(s);
  }

  resize(workspaceId: string, id: string, cols: unknown, rows: unknown) {
    const s = this.find(workspaceId, id);
    if (!s) return null;
    s.cols = clampSize(cols, s.cols);
    s.rows = clampSize(rows, s.rows);
    return this.view(s);
  }

  /** Call a session something else; no name leaves the naming to its title. */
  rename(workspaceId: string, id: string, name: unknown) {
    const s = this.find(workspaceId, id);
    if (!s) return null;
    s.name = parseName(name);
    s.updatedAt = Date.now();
    return this.view(s);
  }

  exit(workspaceId: string, id: string, code: unknown) {
    const s = this.find(workspaceId, id);
    if (!s) return null;
    s.status = 'exited';
    this.numbers.release(s.workspaceId, s.harness, s.id);
    s.exitCode = Number.isFinite(Number(code)) ? Number(code) : null;
    s.updatedAt = Date.now();
    return this.view(s);
  }

  /** The output a viewer is missing, and where it now stands. */
  snapshot(workspaceId: string, id: string, since = 0) {
    const s = this.find(workspaceId, id);
    if (!s) return null;
    const start = s.length - s.scrollback.length;
    // Asked from before what is kept: start from the oldest kept.
    const from = Math.min(Math.max(since, start), s.length);
    return {
      session: this.view(s),
      data: s.scrollback.slice(from - start),
      from,
    };
  }

  remove(workspaceId: string, id: string) {
    const s = this.find(workspaceId, id);
    if (!s) return false;
    this.numbers.release(s.workspaceId, s.harness, s.id);
    return this.sessions.delete(id);
  }

  private find(workspaceId: string, id: string) {
    const s = this.sessions.get(id);
    return s && s.workspaceId === workspaceId ? s : undefined;
  }

  private view({
    scrollback: _,
    titlePending: __,
    ...session
  }: Stored): TerminalSession {
    return { ...session };
  }
}
