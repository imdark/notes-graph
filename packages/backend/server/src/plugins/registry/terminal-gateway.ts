import { applyDecorators, UseInterceptors } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage as RawSubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { ClsInterceptor } from 'nestjs-cls';
import type { Server, Socket } from 'socket.io';

import { BadRequest, Config, GatewayErrorWrapper } from '../../base';
import { CurrentUser } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';
import { AiSessionService } from './ai-sessions';
import { RegistryService } from './service';
import { terminalFolder, TerminalSessionService } from './terminal-sessions';

const SubscribeMessage = (event: string) =>
  applyDecorators(GatewayErrorWrapper(event), RawSubscribeMessage(event));

/** Keystrokes and pastes are small; refuse anything that is not. */
const MAX_INPUT = 64 * 1024;
const MAX_OUTPUT = 256 * 1024;
/** A WebRTC offer or answer with its candidates is a few KB. */
const MAX_SIGNAL = 64 * 1024;
/** How long a device may take to answer a handshake a viewer began. */
const AI_SIGNAL_TTL_MS = 2 * 60 * 1000;
const MAX_AI_ASKED = 2000;

const viewerRoom = (workspaceId: string, sessionId: string) =>
  `terminal:view:${workspaceId}:${sessionId}`;
const deviceRoom = (workspaceId: string, deviceKey: string) =>
  `terminal:device:${workspaceId}:${deviceKey}`;
/** Viewers that listed the workspace's sessions, told when they change. */
const watchRoom = (workspaceId: string) => `terminal:watch:${workspaceId}`;

interface SessionRef {
  workspaceId: string;
  sessionId: string;
}

/**
 * Remote terminals: a harness (Claude Code and the like) runs under `wf` on
 * a registered device, and this relays its screen to browsers and their
 * keystrokes back, over websockets.
 *
 * Two kinds of peer join. A viewer (the app) opens, attaches to and drives
 * sessions. A device (`wf terminal serve`, on a PAT) announces itself, is told
 * which sessions to start, and sends what each prints. Closing a browser
 * only detaches: the session and its recent output stay for the next attach.
 *
 * Running a shell on a machine is the strongest thing the registry offers,
 * so viewers need workspace settings access, the same bar as editing the
 * fleet; devices need the same, since a token that can attach as a device
 * can read every keystroke sent to it.
 *
 * A viewer that lists sessions is sent `terminal:sessions` with the new list
 * whenever a session or device comes or goes, so it never has to poll.
 *
 * A viewer and the device may also set up a WebRTC data channel between
 * themselves, so keystrokes and their echo skip the trip through here. This
 * only passes their handshake along (`terminal:signal`); output still comes
 * here too, for the replay on attach and for viewers without a channel.
 *
 * The same is passed along for a session someone started on a device
 * themselves (`wf ai`; see AiSessionService), as `ai:signal`. Such a session
 * is not relayed here at all: the channel is a pipe to the socket it serves
 * itself at on its machine, and is the only way to it from anywhere else.
 */
@WebSocketGateway()
@UseInterceptors(ClsInterceptor)
export class TerminalGateway implements OnGatewayDisconnect {
  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly sessions: TerminalSessionService,
    private readonly registry: RegistryService,
    private readonly ac: PermissionAccess,
    private readonly config: Config,
    private readonly aiSessions: AiSessionService
  ) {
    // Viewers of the workspace's sessions see at once what a `wf ai` session's agent is doing.
    this.aiSessions.onStateChange(session => {
      this.server
        ?.to(watchRoom(session.workspaceId))
        .emit('ai:state', { workspaceId: session.workspaceId, session });
    });
  }

  /**
   * The handshakes viewers began for `wf ai` sessions, and until when each
   * may be answered: `workspace:session:viewer socket`. A device's signal is
   * passed only to a socket that asked that device for one.
   */
  private readonly aiAsked = new Map<string, number>();

  handleDisconnect(client: Socket) {
    // Rooms are left with the socket; sessions deliberately outlive it.
    const device = client.data?.terminalDevice as
      | { workspaceId: string; deviceKey: string }
      | undefined;
    if (device) this.announce(device.workspaceId);
  }

  /** Send watching viewers the workspace's sessions and online devices. */
  private announce(workspaceId: string) {
    this.onlineDevices(workspaceId)
      .then(devices =>
        this.server.to(watchRoom(workspaceId)).emit('terminal:sessions', {
          workspaceId,
          sessions: this.sessions.list(workspaceId),
          devices,
        })
      )
      .catch(() => {});
  }

  private async assertAllowed(user: CurrentUser, workspaceId: unknown) {
    if (!this.config.registry.enabled) {
      throw new BadRequest('Registry API is not enabled on this server');
    }
    if (typeof workspaceId !== 'string' || !workspaceId) {
      throw new BadRequest('workspaceId is required');
    }
    await this.ac
      .user(user.id)
      .workspace(workspaceId)
      .assert('Workspace.Settings.Update');
  }

  private session({ workspaceId, sessionId }: SessionRef) {
    const session = this.sessions.get(workspaceId, String(sessionId));
    if (!session) throw new BadRequest('No such terminal session');
    return session;
  }

  // ── viewer (the app) ──────────────────────────────────────────────────

  @SubscribeMessage('terminal:list')
  async list(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { workspaceId: string; deviceKey?: string }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    await client.join(watchRoom(body.workspaceId));
    return {
      data: {
        sessions: this.sessions.list(body.workspaceId, body.deviceKey),
        devices: await this.onlineDevices(body.workspaceId),
      },
    };
  }

  @SubscribeMessage('terminal:open')
  async open(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: {
      workspaceId: string;
      deviceKey: string;
      harness: string;
      resume?: string;
      /** What to call the session, and the model to start the harness on. */
      title?: string;
      model?: string;
      /** A folder device on `deviceKey` to start the harness in. */
      folderKey?: string;
      /** For a shell with no folder: where on the device to start it. */
      cwd?: string;
      cols?: number;
      rows?: number;
    }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    if (!body.deviceKey) throw new BadRequest('deviceKey is required');
    if (
      !(await this.onlineDevices(body.workspaceId)).includes(body.deviceKey)
    ) {
      throw new BadRequest(
        'That device is not connected. Run `wf terminal serve` on it.'
      );
    }
    const folder = body.folderKey
      ? terminalFolder(
          await this.registry.get(body.workspaceId, String(body.folderKey)),
          body.deviceKey
        )
      : null;
    const session = this.sessions.open({ ...body, folder, userId: user.id });
    await client.join(viewerRoom(session.workspaceId, session.id));
    this.server
      .to(deviceRoom(session.workspaceId, session.deviceKey))
      .emit('terminal:spawn', session);
    this.announce(session.workspaceId);
    return { data: { session } };
  }

  /** Join a session's screen; returns what has been shown so far. */
  @SubscribeMessage('terminal:attach')
  async attach(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef & { since?: number }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    this.session(body);
    await client.join(viewerRoom(body.workspaceId, body.sessionId));
    return {
      data: this.sessions.snapshot(
        body.workspaceId,
        body.sessionId,
        Number(body.since) || 0
      ),
    };
  }

  @SubscribeMessage('terminal:detach')
  async detach(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    await client.leave(viewerRoom(body.workspaceId, body.sessionId));
    return { data: { ok: true } };
  }

  @SubscribeMessage('terminal:input')
  async input(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef & { data: string }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    if (typeof body.data !== 'string' || body.data.length > MAX_INPUT) {
      throw new BadRequest('input must be a string under 64 KB');
    }
    if (session.status === 'exited') throw new BadRequest('Session has ended');
    this.server
      .to(deviceRoom(session.workspaceId, session.deviceKey))
      .emit('terminal:stdin', { sessionId: session.id, data: body.data });
    return { data: { ok: true } };
  }

  @SubscribeMessage('terminal:resize')
  async resize(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef & { cols: number; rows: number }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    const next = this.sessions.resize(
      session.workspaceId,
      session.id,
      body.cols,
      body.rows
    );
    if (next) {
      this.server
        .to(deviceRoom(session.workspaceId, session.deviceKey))
        .emit('terminal:resize', {
          sessionId: session.id,
          cols: next.cols,
          rows: next.rows,
        });
    }
    return { data: { ok: true } };
  }

  /** Call a session something else; everyone listing sessions is told. */
  @SubscribeMessage('terminal:rename')
  async rename(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef & { name?: string | null }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    if (typeof body.name === 'string' && body.name.length > MAX_INPUT) {
      throw new BadRequest('name is too long');
    }
    const renamed = this.sessions.rename(
      session.workspaceId,
      session.id,
      body.name
    );
    this.announce(session.workspaceId);
    return { data: { session: renamed } };
  }

  /** End the harness (and, once it has exited, forget the session). */
  @SubscribeMessage('terminal:close')
  async close(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    if (session.status === 'exited') {
      this.sessions.remove(session.workspaceId, session.id);
    } else {
      this.server
        .to(deviceRoom(session.workspaceId, session.deviceKey))
        .emit('terminal:kill', { sessionId: session.id });
      // A session the device never started has nobody to end it.
      if (session.status === 'starting') {
        this.sessions.exit(session.workspaceId, session.id, null);
        this.server
          .to(viewerRoom(session.workspaceId, session.id))
          .emit('terminal:exit', { sessionId: session.id, code: null });
      }
    }
    this.announce(session.workspaceId);
    return { data: { ok: true } };
  }

  // ── device (`wf terminal serve`) ──────────────────────────────────────

  /**
   * A device says it is ready. Replies with sessions still waiting for it,
   * and with the live ones so it can tell which it lost track of.
   */
  @SubscribeMessage('terminal:device:attach')
  async deviceAttach(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { workspaceId: string; deviceKey: string }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    if (!body.deviceKey) throw new BadRequest('deviceKey is required');
    await client.join(deviceRoom(body.workspaceId, body.deviceKey));
    client.data.terminalDevice = {
      workspaceId: body.workspaceId,
      deviceKey: body.deviceKey,
    };
    this.announce(body.workspaceId);
    return {
      data: {
        pending: this.sessions.pending(body.workspaceId, body.deviceKey),
        live: this.sessions
          .list(body.workspaceId, body.deviceKey)
          .filter(s => s.status === 'running'),
      },
    };
  }

  @SubscribeMessage('terminal:device:output')
  async deviceOutput(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef & { data: string; offset?: number }
  ) {
    // One piece at a time per session, in the order they came: the check
    // below waits, and a piece whose check ends sooner must not be added
    // before one sent ahead of it, or the output is kept and relayed in
    // another order than the device printed it.
    const key = `${body?.workspaceId}:${body?.sessionId}`;
    const turn = (this.outputTurns.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.takeOutput(user, body));
    this.outputTurns.set(key, turn);
    turn
      .finally(() => {
        if (this.outputTurns.get(key) === turn) this.outputTurns.delete(key);
      })
      .catch(() => {});
    return turn;
  }

  /** Each session's last piece of output being taken: the next waits for it. */
  private readonly outputTurns = new Map<string, Promise<unknown>>();

  private async takeOutput(
    user: CurrentUser,
    body: SessionRef & { data: string; offset?: number }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    if (typeof body.data !== 'string' || body.data.length > MAX_OUTPUT) {
      throw new BadRequest('output must be a string under 256 KB');
    }
    const session = this.session(body);
    const after = this.sessions.append(
      session.workspaceId,
      session.id,
      body.data,
      body.offset
    );
    // Where it starts: the device's own count when it is ahead of ours.
    const before = (after?.length ?? session.length) - body.data.length;
    // The first output also marks it running, and the harness may have
    // named its window: both show in the viewers' lists.
    if (session.status === 'starting' || after?.title !== session.title) {
      this.announce(session.workspaceId);
    }
    this.server
      .to(viewerRoom(session.workspaceId, session.id))
      .emit('terminal:output', {
        sessionId: session.id,
        data: body.data,
        offset: before,
      });
    return { data: { ok: true } };
  }

  /**
   * A viewer's part of the handshake for a direct channel to the device
   * running its session: passed on with the socket to answer.
   */
  @SubscribeMessage('terminal:signal')
  async signal(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef & { data: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    this.assertSignal(body.data);
    if (session.status === 'exited') throw new BadRequest('Session has ended');
    // The answer comes back to this socket as a viewer of the session.
    if (!client.rooms.has(viewerRoom(session.workspaceId, session.id))) {
      throw new BadRequest('Attach to the session first');
    }
    this.server
      .to(deviceRoom(session.workspaceId, session.deviceKey))
      .emit('terminal:signal', {
        sessionId: session.id,
        viewer: client.id,
        data: body.data,
      });
    return { data: { ok: true } };
  }

  /**
   * The device's part, for one viewer. It says where that viewer's
   * keystrokes will go, so it is taken only from the device the session
   * runs on, and given only to a socket watching that session.
   */
  @SubscribeMessage('terminal:device:signal')
  async deviceSignal(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef & { viewer: string; data: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.session(body);
    this.assertSignal(body.data);
    const device = client.data?.terminalDevice as
      | { workspaceId: string; deviceKey: string }
      | undefined;
    if (
      device?.workspaceId !== session.workspaceId ||
      device.deviceKey !== session.deviceKey
    ) {
      throw new BadRequest('That session runs on another device');
    }
    const viewers = await this.server
      .in(viewerRoom(session.workspaceId, session.id))
      .fetchSockets();
    // A viewer that left meanwhile: nothing to tell it.
    if (!viewers.some(s => s.id === body.viewer)) {
      return { data: { ok: false } };
    }
    this.server
      .to(body.viewer)
      .emit('terminal:signal', { sessionId: session.id, data: body.data });
    return { data: { ok: true } };
  }

  private aiSession({ workspaceId, sessionId }: SessionRef) {
    return this.aiSessions
      .list(workspaceId)
      .find(session => session.id === String(sessionId));
  }

  /**
   * A viewer's part of the handshake for a channel to a session someone
   * started on a device themselves. It goes to that device's
   * `wf terminal serve`, with the socket to answer.
   */
  @SubscribeMessage('ai:signal')
  async aiSignal(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef & { data: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    this.assertSignal(body.data);
    const session = this.aiSession(body);
    if (!session) throw new BadRequest('No such session');
    const now = Date.now();
    for (const [key, until] of this.aiAsked) {
      if (until < now) this.aiAsked.delete(key);
    }
    if (this.aiAsked.size >= MAX_AI_ASKED) {
      throw new BadRequest('Too many channels are being set up');
    }
    this.aiAsked.set(
      `${session.workspaceId}:${session.id}:${client.id}`,
      now + AI_SIGNAL_TTL_MS
    );
    this.server
      .to(deviceRoom(session.workspaceId, session.deviceKey))
      .emit('ai:signal', {
        sessionId: session.id,
        viewer: client.id,
        data: body.data,
      });
    return { data: { ok: true } };
  }

  /**
   * The device's part, for one viewer: taken only from the device the
   * session runs on, and given only to a socket that asked it.
   */
  @SubscribeMessage('ai:device:signal')
  async aiDeviceSignal(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SessionRef & { viewer: string; data: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    this.assertSignal(body.data);
    const device = client.data?.terminalDevice as
      | { workspaceId: string; deviceKey: string }
      | undefined;
    if (device?.workspaceId !== body.workspaceId) {
      throw new BadRequest('Attach as a device first');
    }
    const session = this.aiSession(body);
    // A session that is not on this device, or is not known (it ended, or
    // never was): the viewer is told only what its own device says.
    if (session && session.deviceKey !== device.deviceKey) {
      throw new BadRequest('That session runs on another device');
    }
    const key = `${body.workspaceId}:${String(body.sessionId)}:${body.viewer}`;
    const until = this.aiAsked.get(key);
    if (!until || until < Date.now()) {
      this.aiAsked.delete(key);
      return { data: { ok: false } };
    }
    this.server.to(body.viewer).emit('ai:signal', {
      sessionId: String(body.sessionId),
      data: body.data,
    });
    return { data: { ok: true } };
  }

  private assertSignal(data: unknown) {
    if (
      !data ||
      typeof data !== 'object' ||
      JSON.stringify(data).length > MAX_SIGNAL
    ) {
      throw new BadRequest('signal must be an object under 64 KB');
    }
  }

  @SubscribeMessage('terminal:device:started')
  async deviceStarted(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.sessions.markRunning(
      body.workspaceId,
      String(body.sessionId)
    );
    if (session) {
      this.server
        .to(viewerRoom(session.workspaceId, session.id))
        .emit('terminal:status', { session });
      this.announce(session.workspaceId);
    }
    return { data: { ok: true } };
  }

  /** Where a session's harness works now, and its conversation, as the device sees them change. */
  @SubscribeMessage('terminal:device:place')
  async devicePlace(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: SessionRef & {
      cwd?: string;
      conversation?: string;
      conversationCwd?: string;
    }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    // Only the device it runs on says where it is: a session is started again there.
    const known = this.session(body);
    const device = client.data?.terminalDevice as
      | { workspaceId: string; deviceKey: string }
      | undefined;
    if (
      device?.workspaceId !== known.workspaceId ||
      device.deviceKey !== known.deviceKey
    ) {
      throw new BadRequest('That session runs on another device');
    }
    const session = this.sessions.place(
      body.workspaceId,
      String(body.sessionId),
      body
    );
    if (session) {
      this.server
        .to(viewerRoom(session.workspaceId, session.id))
        .emit('terminal:status', { session });
      this.announce(session.workspaceId);
    }
    return { data: { ok: true } };
  }

  @SubscribeMessage('terminal:device:exit')
  async deviceExit(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: SessionRef & { code?: number }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const session = this.sessions.exit(
      body.workspaceId,
      String(body.sessionId),
      body.code
    );
    if (session) {
      this.server
        .to(viewerRoom(session.workspaceId, session.id))
        .emit('terminal:exit', {
          sessionId: session.id,
          code: session.exitCode,
        });
      this.announce(session.workspaceId);
    }
    return { data: { ok: true } };
  }

  private async onlineDevices(workspaceId: string): Promise<string[]> {
    const sockets = await this.server
      .in(
        // Every device room of this workspace: listed by prefix below.
        [...this.server.sockets.adapter.rooms.keys()].filter(room =>
          room.startsWith(`terminal:device:${workspaceId}:`)
        )
      )
      .fetchSockets();
    return [
      ...new Set(
        sockets.flatMap(s => {
          const d = s.data.terminalDevice as
            | { workspaceId: string; deviceKey: string }
            | undefined;
          return d?.workspaceId === workspaceId ? [d.deviceKey] : [];
        })
      ),
    ];
  }
}
