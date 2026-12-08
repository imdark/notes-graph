import { LiveData, Service } from '@notesgraph/infra';
import { io, type Socket } from 'socket.io-client';

import type { WorkspaceServerService } from '../../cloud';
import type { WorkspaceService } from '../../workspace';
import { TerminalScreen } from './terminal-screen';

export const TERMINAL_HARNESSES = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'gemini', name: 'Gemini CLI' },
  { id: 'shell', name: 'Shell' },
] as const;
export type TerminalHarnessId = (typeof TERMINAL_HARNESSES)[number]['id'];

export interface TerminalSessionInfo {
  id: string;
  deviceKey: string;
  harness: TerminalHarnessId;
  resume: string | null;
  /**
   * The folder device it was opened in and that folder's path; null or
   * absent (an older server) when it started in the device's own folder.
   */
  folderKey?: string | null;
  cwd?: string | null;
  /**
   * What the harness last called its window: Claude Code and the like name
   * it after the task once they are on one. Null or absent until then.
   */
  title?: string | null;
  /** What whoever opened it called it, when they gave it a name. */
  name?: string | null;
  /** The model the harness was started on; null or absent is its default. */
  model?: string | null;
  /** What it goes by until it has a title: "Claude Session (2)". */
  number?: number;
  status: 'starting' | 'running' | 'exited';
  exitCode: number | null;
  createdAt: number;
  updatedAt: number;
  length: number;
}

/**
 * Where the terminal socket gets a token to sign in with. The web app needs
 * none (its cookie goes along); the phone app has no cookie for the server,
 * so it hands over the token it signs its other requests with.
 */
let readSocketToken: ((endpoint: string) => Promise<string | null>) | null =
  null;

export function configureTerminalSocketAuth(
  read: (endpoint: string) => Promise<string | null>
) {
  readSocketToken = read;
}

interface Ack<T> {
  data?: T;
  error?: { message: string };
}

/**
 * The app's side of a remote terminal: one socket to the server, relayed to
 * a harness running under `wf` on a device. The screen is rebuilt from the
 * server's recent output on every attach, so leaving and coming back (or
 * reloading the page) lands on the same conversation.
 */
export class TerminalConnection {
  readonly screen = new TerminalScreen();
  readonly session$: LiveData<TerminalSessionInfo>;
  /** Bumped whenever the screen changed. */
  readonly tick$ = new LiveData(0);
  readonly connected$ = new LiveData(false);
  private received = 0;
  private syncing: Promise<void> | null = null;
  private syncAgain = false;
  private listeners: (() => void)[] = [];

  constructor(
    private readonly socket: Socket,
    private readonly workspaceId: string,
    session: TerminalSessionInfo
  ) {
    this.session$ = new LiveData(session);
    const on = (event: string, fn: (...args: any[]) => void) => {
      socket.on(event, fn);
      this.listeners.push(() => socket.off(event, fn));
    };
    on(
      'terminal:output',
      (m: { sessionId: string; data: string; offset: number }) => {
        if (m.sessionId !== session.id) return;
        // A gap means output was missed (a reconnect, or output that came
        // in while catching up): fetch it again.
        if (!this.take(m.offset, m.data)) this.sync().catch(() => {});
      }
    );
    on('terminal:status', (m: { session: TerminalSessionInfo }) => {
      if (m.session.id === session.id) this.session$.setValue(m.session);
    });
    on('terminal:exit', (m: { sessionId: string; code: number | null }) => {
      if (m.sessionId !== session.id) return;
      this.session$.setValue({
        ...this.session$.value,
        status: 'exited',
        exitCode: m.code,
      });
    });
    on('connect', () => {
      this.connected$.setValue(true);
      this.sync().catch(() => {});
    });
    on('disconnect', () => this.connected$.setValue(false));
    this.connected$.setValue(socket.connected);
  }

  /**
   * Show output that starts at `offset` in the session. What is already on
   * screen is skipped, so a frame that overlaps a catch-up is not written
   * twice. Returns false when there is a gap before it.
   */
  private take(offset: number, data: string): boolean {
    if (offset > this.received) return false;
    const fresh = data.slice(this.received - offset);
    if (!fresh) return true;
    this.received += fresh.length;
    this.screen.write(fresh);
    this.tick$.setValue(this.tick$.value + 1);
    return true;
  }

  /**
   * Join the session and catch up on what was printed meanwhile. One
   * catch-up runs at a time; asking during one runs another after it.
   */
  sync(): Promise<void> {
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      do {
        this.syncAgain = false;
        await this.catchUp();
      } while (this.syncAgain);
    })().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async catchUp() {
    const res = await emit<{
      session: TerminalSessionInfo;
      data: string;
      from: number;
    }>(this.socket, 'terminal:attach', {
      workspaceId: this.workspaceId,
      sessionId: this.session$.value.id,
      since: this.received,
    });
    this.session$.setValue(res.session);
    if (res.from > this.received) {
      // What we had scrolled out of the server's buffer: start over.
      this.screen.reset();
      this.received = res.from;
    }
    this.take(res.from, res.data);
  }

  send(data: string) {
    emit(this.socket, 'terminal:input', {
      workspaceId: this.workspaceId,
      sessionId: this.session$.value.id,
      data,
    }).catch(() => {});
  }

  resize(cols: number, rows: number) {
    this.screen.cols = cols;
    this.screen.viewRows = rows;
    emit(this.socket, 'terminal:resize', {
      workspaceId: this.workspaceId,
      sessionId: this.session$.value.id,
      cols,
      rows,
    }).catch(() => {});
  }

  /** End the harness; on an ended session, forget it. */
  async close() {
    await emit(this.socket, 'terminal:close', {
      workspaceId: this.workspaceId,
      sessionId: this.session$.value.id,
    });
  }

  /** Stop watching. The harness keeps running on the device. */
  detach() {
    this.listeners.forEach(off => off());
    this.listeners = [];
    emit(this.socket, 'terminal:detach', {
      workspaceId: this.workspaceId,
      sessionId: this.session$.value.id,
    }).catch(() => {});
  }
}

const emit = <T>(socket: Socket, event: string, body: unknown) =>
  new Promise<T>((resolve, reject) => {
    socket.timeout(15_000).emit(event, body, (err: unknown, res: Ack<T>) => {
      if (err) return reject(new Error('The server did not answer'));
      if (res?.error) return reject(new Error(res.error.message));
      resolve(res?.data as T);
    });
  });

export class TerminalService extends Service {
  constructor(
    private readonly workspaceServerService: WorkspaceServerService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  private socket: Socket | null = null;
  private readonly connections = new Map<string, TerminalConnection>();

  get hasServer(): boolean {
    return !!this.workspaceServerService.server;
  }

  private get workspaceId(): string {
    const id = this.workspaceService.workspace?.id;
    if (!id) throw new Error('No workspace is open');
    return id;
  }

  private getSocket(): Socket {
    if (this.socket) return this.socket;
    const server = this.workspaceServerService.server;
    if (!server) throw new Error('This workspace has no server to connect to.');
    const endpoint = server.baseUrl;
    this.socket = io(endpoint, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      // Read on every (re)connect, so a refreshed token is picked up.
      auth: cb => {
        if (!readSocketToken) return cb({});
        readSocketToken(endpoint)
          .then(token => cb(token ? { token, tokenType: 'jwt' } : {}))
          .catch(() => cb({}));
      },
    });
    return this.socket;
  }

  /** Sessions in this workspace, and the devices ready to start one. */
  async list(deviceKey?: string) {
    return emit<{ sessions: TerminalSessionInfo[]; devices: string[] }>(
      this.getSocket(),
      'terminal:list',
      { workspaceId: this.workspaceId, deviceKey }
    );
  }

  /**
   * Hear about the workspace's sessions and devices as they change: the
   * server sends the new list to every socket that has listed them. A
   * reconnect lands in a new room, so `onReconnect` should list again.
   */
  watch(
    onChange: (res: {
      sessions: TerminalSessionInfo[];
      devices: string[];
    }) => void,
    onReconnect: () => void
  ): () => void {
    const socket = this.getSocket();
    const workspaceId = this.workspaceId;
    const changed = (m: {
      workspaceId: string;
      sessions: TerminalSessionInfo[];
      devices: string[];
    }) => {
      if (m.workspaceId === workspaceId) onChange(m);
    };
    socket.on('terminal:sessions', changed);
    socket.io.on('reconnect', onReconnect);
    return () => {
      socket.off('terminal:sessions', changed);
      socket.io.off('reconnect', onReconnect);
    };
  }

  /**
   * The workspace's sessions and the devices ready to start one, current
   * while something {@link follow}s them.
   */
  readonly sessions$ = new LiveData<TerminalSessionInfo[]>([]);
  readonly devices$ = new LiveData<string[]>([]);
  private followers = 0;
  private stopFollowing: (() => void) | null = null;

  /**
   * The session the terminal view should show: one started or picked
   * somewhere without a screen of its own (the sidebar). The view attaches
   * to it and clears this.
   */
  readonly wanted$ = new LiveData<TerminalSessionInfo | null>(null);

  /** Keep {@link sessions$} and {@link devices$} current until called off. */
  follow(): () => void {
    if (this.followers++ === 0 && this.hasServer) {
      const show = (res: {
        sessions: TerminalSessionInfo[];
        devices: string[];
      }) => {
        this.sessions$.setValue(res.sessions);
        this.devices$.setValue(res.devices);
      };
      // Listing subscribes: the server pushes every change after that.
      const relist = () => {
        this.list()
          .then(show)
          .catch(() => {});
      };
      try {
        this.stopFollowing = this.watch(show, relist);
        relist();
      } catch {
        // No workspace open: nothing to list.
      }
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      if (--this.followers === 0) {
        this.stopFollowing?.();
        this.stopFollowing = null;
      }
    };
  }

  /**
   * Start a session on a device, in one of its registered folders when
   * `folderKey` names one, without watching it: see {@link attach}.
   */
  async start(input: {
    deviceKey: string;
    harness: TerminalHarnessId;
    folderKey?: string;
    resume?: string;
    /** What to call it; unset leaves that to the harness. */
    title?: string;
    /** The model to start the harness on; unset is its default. */
    model?: string;
    cols?: number;
    rows?: number;
  }): Promise<TerminalSessionInfo> {
    const { session } = await emit<{ session: TerminalSessionInfo }>(
      this.getSocket(),
      'terminal:open',
      { workspaceId: this.workspaceId, ...input }
    );
    return session;
  }

  async open(input: Parameters<TerminalService['start']>[0]) {
    return this.connect(await this.start(input));
  }

  /** Watch a session that is already running (a resume after a reload). */
  async attach(session: TerminalSessionInfo) {
    const connection = this.connect(session);
    await connection.sync();
    return connection;
  }

  private connect(session: TerminalSessionInfo) {
    this.connections.get(session.id)?.detach();
    const connection = new TerminalConnection(
      this.getSocket(),
      this.workspaceId,
      session
    );
    this.connections.set(session.id, connection);
    return connection;
  }

  override dispose() {
    this.connections.forEach(c => c.detach());
    this.connections.clear();
    this.stopFollowing?.();
    this.stopFollowing = null;
    this.socket?.disconnect();
    this.socket = null;
    super.dispose();
  }
}
