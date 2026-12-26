import { Injectable } from '@nestjs/common';

import { BadRequest } from '../../base';
import { SessionNumbers } from './session-numbers';
import { cleanTitle } from './terminal-sessions';

/**
 * A harness session someone started in their own terminal with `wf ai`,
 * as `wf` reports it. There is no screen to attach to: the row says that it
 * is running, where, and on what.
 */
export interface AiSession {
  id: string;
  workspaceId: string;
  /** The machine it runs on, as `wf` knows it (a registry key when registered). */
  deviceKey: string;
  harness: string;
  /** The folder it works in: where it started, then where its agent went (a worktree say). */
  cwd: string | null;
  /** The harness conversation it is in, once `wf` has said: what to resume should it be started again. */
  conversation: string | null;
  /** The folder that conversation began in, which is where it can be resumed. */
  conversationCwd: string | null;
  /** The wf task it is on, when it has one: its key and its title. */
  task: string | null;
  taskTitle: string | null;
  /** What the harness calls its window once it is on something. */
  title: string | null;
  /** What it goes by until it has a title; see SessionNumbers. */
  number: number;
  startedAt: number;
  /** When `wf` last said it was still running. */
  seenAt: number;
  /** Who reports it: the user whose `wf` started it, who is told when it needs them. */
  userId: string | null;
  /**
   * What its agent is doing, as the harness's hooks tell `wf`: working, waiting
   * on the person (it asks leave or a question), or done with its turn. Null
   * for a `wf` that doesn't say.
   */
  state: AiSessionState | null;
  /** What it asked, or the end of what it said, with the state. */
  stateMessage: string | null;
  /** When the state began, by the session's machine. */
  stateAt: number | null;
}

export const AI_SESSION_STATES = ['working', 'needs-input', 'done'] as const;
export type AiSessionState = (typeof AI_SESSION_STATES)[number];
const isState = (value: unknown): value is AiSessionState =>
  (AI_SESSION_STATES as readonly unknown[]).includes(value);

/** `wf` reports every 30 seconds; three missed and the session is gone. */
export const AI_SESSION_TTL_MS = 100_000;
const MAX_SESSIONS_PER_WORKSPACE = 200;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
const HARNESS = /^[a-z0-9_-]{1,32}$/;

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
};

/**
 * The `wf ai` sessions running now, by workspace. `wf` says a session is
 * running every so often and says when it ends; one that stops saying so
 * (a closed laptop, a killed terminal) drops off after AI_SESSION_TTL_MS.
 * In memory: after a server restart the next report lists it again.
 */
@Injectable()
export class AiSessionService {
  private readonly sessions = new Map<string, AiSession>();
  private readonly listeners = new Set<(session: AiSession) => void>();

  constructor(
    private readonly numbers: SessionNumbers = new SessionNumbers()
  ) {}

  private key(workspaceId: string, id: string) {
    return `${workspaceId}\n${id}`;
  }

  /** Be told each time a session's agent changes what it is doing. */
  onStateChange(listener: (session: AiSession) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A session's report, by `userId`: still running, or (`ended`) over. */
  report(
    workspaceId: string,
    body: Record<string, unknown>,
    now = Date.now(),
    userId: string | null = null
  ): AiSession | null {
    const id = body.id;
    if (typeof id !== 'string' || !ID.test(id)) {
      throw new BadRequest('id must be 8 to 64 letters, digits, - or _');
    }
    const key = this.key(workspaceId, id);
    const known = this.sessions.get(key);
    if (body.ended) {
      if (known) this.drop(known);
      return null;
    }
    const deviceKey = body.deviceKey;
    if (typeof deviceKey !== 'string' || !DEVICE_KEY.test(deviceKey)) {
      throw new BadRequest('deviceKey is required');
    }
    const harness =
      typeof body.harness === 'string' && HARNESS.test(body.harness)
        ? body.harness
        : 'claude';
    if (
      !known &&
      this.list(workspaceId, now).length >= MAX_SESSIONS_PER_WORKSPACE
    ) {
      throw new BadRequest('Too many sessions are reported in this workspace');
    }
    const startedAt = Number(body.startedAt);
    const title = text(body.title, 400);
    // A state is taken when it is one, and no older than the one had: reports
    // may cross. A report that says none keeps it.
    const stateAt = Number(body.stateAt);
    const fresh =
      isState(body.state) &&
      Number.isFinite(stateAt) &&
      stateAt > 0 &&
      (known?.stateAt == null || stateAt >= known.stateAt);
    const session: AiSession = {
      id,
      workspaceId,
      deviceKey,
      // What it is doesn't change under it; the first report stands.
      harness: known?.harness ?? harness,
      cwd: text(body.cwd, 1024),
      conversation: text(body.conversation, 128) ?? known?.conversation ?? null,
      conversationCwd:
        text(body.conversationCwd, 1024) ?? known?.conversationCwd ?? null,
      task: text(body.task, 64),
      taskTitle: text(body.taskTitle, 200),
      // A report with no title (the window wasn't renamed in what `wf` read)
      // keeps the one it had.
      title: (title ? cleanTitle(title) : null) ?? known?.title ?? null,
      number:
        known?.number ??
        this.numbers.take(workspaceId, known?.harness ?? harness, id),
      startedAt:
        known?.startedAt ??
        (Number.isFinite(startedAt) && startedAt > 0 && startedAt <= now
          ? Math.floor(startedAt)
          : now),
      seenAt: now,
      userId: known?.userId ?? userId,
      state: fresh ? (body.state as AiSessionState) : (known?.state ?? null),
      stateMessage: fresh
        ? text(body.stateMessage, 300)
        : (known?.stateMessage ?? null),
      stateAt: fresh ? Math.floor(stateAt) : (known?.stateAt ?? null),
    };
    this.sessions.set(key, session);
    if (
      session.state &&
      (session.state !== known?.state || session.stateAt !== known?.stateAt)
    ) {
      for (const listener of this.listeners) {
        try {
          listener({ ...session });
        } catch {
          // One listener's trouble is not the report's.
        }
      }
    }
    return { ...session };
  }

  /** The sessions still reporting, newest first. */
  list(workspaceId: string, now = Date.now()): AiSession[] {
    const live: AiSession[] = [];
    for (const session of this.sessions.values()) {
      if (now - session.seenAt > AI_SESSION_TTL_MS) {
        this.drop(session);
      } else if (session.workspaceId === workspaceId) {
        live.push({ ...session });
      }
    }
    return live.sort((a, b) => b.startedAt - a.startedAt);
  }

  private drop(session: AiSession) {
    this.sessions.delete(this.key(session.workspaceId, session.id));
    this.numbers.release(session.workspaceId, session.harness, session.id);
  }
}
