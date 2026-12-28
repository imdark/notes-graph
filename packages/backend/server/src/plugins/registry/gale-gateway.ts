import { randomUUID } from 'node:crypto';

import { applyDecorators, UseInterceptors } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage as RawSubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { ClsInterceptor } from 'nestjs-cls';
import type { Server, Socket } from 'socket.io';

import { BadRequest, Config, GatewayErrorWrapper } from '../../base';
import { CurrentUser } from '../../core/auth';
import { PermissionAccess } from '../../core/permission';

const SubscribeMessage = (event: string) =>
  applyDecorators(GatewayErrorWrapper(event), RawSubscribeMessage(event));

/** Gale editors open in a workspace, that agents can drive. */
const galeRoom = (workspaceId: string) => `gale:open:${workspaceId}`;
/** Sockets that asked a Gale to do something, and may be answered. */
const callerRoom = (workspaceId: string) => `gale:callers:${workspaceId}`;

/** What is asked of a Gale, and what it answers: a widget's page or a file sent to it fits. */
const MAX_CALL = 8 * 1024 * 1024;
const MAX_NAME = 120;

/** What a Gale says of itself, kept on its socket. */
export interface GaleInfo {
  workspaceId: string;
  name: string;
  platform: string;
  /** When it was last brought to the front, or said hello: the one used when none is named. */
  active: number;
}

interface Found {
  id: string;
  data: { gale?: GaleInfo };
}

/**
 * Agents driving Gale, the editor: showing files and pages in it, laying
 * out its panes, putting widgets in it.
 *
 * A Gale says hello when it joins the workspace's live channel, and again
 * whenever it is brought to the front. An agent (through `wf`) lists the
 * Gales there are and calls one, by name or the one used last; the call
 * goes to that Gale's socket with the caller's socket id, and the Gale's
 * answer goes straight back to that socket. Nothing waits here, so the
 * call and its answer may pass through different servers.
 *
 * Driving an editor opens files and runs what its widgets run, so this
 * needs the same access as the terminals: workspace settings.
 */
@WebSocketGateway()
@UseInterceptors(ClsInterceptor)
export class GaleGateway {
  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly ac: PermissionAccess,
    private readonly config: Config
  ) {}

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

  private async gales(workspaceId: string) {
    const sockets = (await this.server
      .in(galeRoom(workspaceId))
      .fetchSockets()) as unknown as Found[];
    return sockets
      .filter(s => s.data?.gale?.workspaceId === workspaceId)
      .map(s => ({ id: s.id, ...(s.data.gale as GaleInfo) }));
  }

  /** A Gale is open, or was just brought to the front. */
  @SubscribeMessage('gale:hello')
  async hello(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: { workspaceId: string; name?: unknown; platform?: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const text = (value: unknown, fallback: string) =>
      typeof value === 'string' && value.trim()
        ? value.trim().slice(0, MAX_NAME)
        : fallback;
    client.data.gale = {
      workspaceId: body.workspaceId,
      name: text(body.name, 'gale'),
      platform: text(body.platform, 'unknown'),
      active: Date.now(),
    } satisfies GaleInfo;
    await client.join(galeRoom(body.workspaceId));
    return { data: { ok: true, id: client.id } };
  }

  /** The Gales open in the workspace, the one used last first. */
  @SubscribeMessage('gale:list')
  async list(
    @CurrentUser() user: CurrentUser,
    @MessageBody() body: { workspaceId: string }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const gales = await this.gales(body.workspaceId);
    gales.sort((a, b) => b.active - a.active);
    return { data: { gales } };
  }

  /**
   * Ask a Gale to do something. `gale` names it (its socket id, its name
   * or its platform); without it, the one used last. The answer comes
   * later, as `gale:reply` with the `callId` returned here.
   */
  @SubscribeMessage('gale:call')
  async call(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: { workspaceId: string; gale?: unknown; op?: unknown; args?: unknown }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    if (typeof body.op !== 'string' || !/^[a-z][a-z_]{0,31}$/.test(body.op)) {
      throw new BadRequest('op must be a short lower-case name');
    }
    const args = body.args ?? {};
    if (typeof args !== 'object' || JSON.stringify(args).length > MAX_CALL) {
      throw new BadRequest('args must be an object under 8 MB');
    }
    const gales = await this.gales(body.workspaceId);
    gales.sort((a, b) => b.active - a.active);
    const named = typeof body.gale === 'string' ? body.gale.trim() : '';
    const plain = (s: string) => s.toLowerCase();
    const gale = named
      ? (gales.find(g => g.id === named) ??
        gales.find(g => plain(g.name) === plain(named)) ??
        gales.find(g => plain(g.platform) === plain(named)))
      : gales[0];
    if (!gale) {
      throw new BadRequest(
        named
          ? `No Gale called ${named} is open (${gales.map(g => g.name).join(', ') || 'none is'})`
          : 'No Gale is open in this workspace'
      );
    }
    await client.join(callerRoom(body.workspaceId));
    const callId = randomUUID();
    this.server.to(gale.id).emit('gale:call', {
      callId,
      from: client.id,
      op: body.op,
      args,
    });
    return {
      data: {
        callId,
        gale: { id: gale.id, name: gale.name, platform: gale.platform },
      },
    };
  }

  /** A Gale's answer to a call: sent on to the socket that made it, if that one asked in this workspace. */
  @SubscribeMessage('gale:reply')
  async reply(
    @CurrentUser() user: CurrentUser,
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: {
      workspaceId: string;
      callId?: unknown;
      to?: unknown;
      ok?: unknown;
      data?: unknown;
      error?: unknown;
    }
  ) {
    await this.assertAllowed(user, body?.workspaceId);
    const gale = client.data?.gale as GaleInfo | undefined;
    if (gale?.workspaceId !== body.workspaceId) {
      throw new BadRequest('Say gale:hello first');
    }
    if (typeof body.callId !== 'string' || typeof body.to !== 'string') {
      throw new BadRequest('callId and to are required');
    }
    if (JSON.stringify(body.data ?? null).length > MAX_CALL) {
      throw new BadRequest('An answer must be under 8 MB');
    }
    const callers = (await this.server
      .in(callerRoom(body.workspaceId))
      .fetchSockets()) as unknown as Found[];
    if (!callers.some(c => c.id === body.to)) {
      return { data: { ok: false } };
    }
    this.server.to(body.to).emit('gale:reply', {
      callId: body.callId,
      gale: client.id,
      ok: body.ok === true,
      data: body.data ?? null,
      error: typeof body.error === 'string' ? body.error : undefined,
    });
    return { data: { ok: true } };
  }
}
