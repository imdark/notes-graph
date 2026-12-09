import type { Socket } from 'socket.io-client';

/**
 * A terminal session's direct line to its device: a WebRTC data channel, so
 * a keystroke and its echo go straight between this browser and the machine
 * instead of each crossing to the server and back.
 *
 * The socket stays in charge. It carries the handshake, still delivers all
 * output, and takes the keystrokes whenever no channel is open: a device
 * that doesn't offer one, or a network that lets none through, leaves the
 * terminal working as it did. Output arrives on both paths with the same
 * offsets, so whichever copy comes first is shown and the other skipped.
 *
 * Protocol: docs/reference/remote-terminal.md, "Direct channel".
 */

export type PeerFactory = (config: RTCConfiguration) => RTCPeerConnection;

/** This browser's WebRTC, when it has one. */
export const browserPeer: PeerFactory | null =
  typeof RTCPeerConnection === 'undefined'
    ? null
    : config => new RTCPeerConnection(config);

/** Candidates not found by then are done without. */
const GATHER_MS = 2000;
/** A handshake that hasn't opened a channel by then is given up. */
const CONNECT_MS = 20_000;
/** Waits before asking again after a channel is lost; then it stops. */
const RETRY_MS = [5_000, 30_000, 120_000];
/** How soon after asking for a channel it may be asked for again. */
const ASK_AGAIN_MS = 3_000;
/** A paste larger than this goes through the server: a message is small. */
const MAX_INPUT = 16_000;

interface Hooks {
  /** How much of the session's output is already shown. */
  received(): number;
  /** Output that starts at `offset`. */
  output(offset: number, data: string): void;
  changed(open: boolean): void;
}

interface Signal {
  sessionId: string;
  data?: { type?: string; sdp?: unknown; iceServers?: unknown };
}

const iceServers = (value: unknown): RTCIceServer[] =>
  Array.isArray(value)
    ? value.filter(
        (s): s is RTCIceServer =>
          !!s &&
          typeof s === 'object' &&
          (typeof s.urls === 'string' || Array.isArray(s.urls))
      )
    : [];

export class DirectChannel {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  /** Counts handshakes, so what a superseded one still reports is ignored. */
  private attempt = 0;
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private askedAt = -Infinity;
  private readonly onSignal = (m: Signal) => {
    if (m?.sessionId !== this.ref.sessionId) return;
    if (m.data?.type === 'offer' && typeof m.data.sdp === 'string') {
      this.answer(m.data.sdp, iceServers(m.data.iceServers)).catch(() => {});
    }
  };

  constructor(
    private readonly socket: Socket,
    private readonly ref: { workspaceId: string; sessionId: string },
    private readonly peer: PeerFactory,
    private readonly hooks: Hooks
  ) {
    socket.on('terminal:signal', this.onSignal);
  }

  get open() {
    return this.channel !== null;
  }

  /**
   * Ask the device for a channel, unless one is open or on its way. Safe to
   * call often: when the session starts running, after each catch-up.
   */
  want() {
    if (this.stopped || this.pc) return;
    // An offer may be on its way already; asking again would restart it.
    if (Date.now() - this.askedAt < ASK_AGAIN_MS) return;
    this.askedAt = Date.now();
    this.clearRetry();
    this.signal({ type: 'want' });
  }

  /** Send keystrokes on the channel. False when they must go another way. */
  send(data: string): boolean {
    if (!this.channel || data.length > MAX_INPUT) return false;
    try {
      this.channel.send(`i${data}`);
      return true;
    } catch {
      this.lost(this.attempt);
      return false;
    }
  }

  /** The channel has gone quiet while the socket still delivers: drop it. */
  stalled() {
    this.lost(this.attempt);
  }

  close() {
    this.stopped = true;
    this.socket.off('terminal:signal', this.onSignal);
    this.clearRetry();
    if (this.pc) this.signal({ type: 'bye' });
    this.teardown();
  }

  private signal(data: Record<string, unknown>) {
    // Unacknowledged: a server or device that knows nothing of channels
    // just never answers, and the terminal stays on the socket.
    this.socket.emit('terminal:signal', { ...this.ref, data });
  }

  private async answer(sdp: string, servers: RTCIceServer[]) {
    if (this.stopped) return;
    // A new offer replaces whatever was there: the device started over.
    this.teardown();
    const attempt = ++this.attempt;
    const pc = this.peer({ iceServers: servers });
    this.pc = pc;
    this.connectTimer = setTimeout(() => this.lost(attempt), CONNECT_MS);
    pc.ondatachannel = event => this.adopt(attempt, event.channel);
    pc.onconnectionstatechange = () => {
      // "disconnected" may recover, but keystrokes sent meanwhile would
      // wait on it: the socket is the better path until a new channel.
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        this.lost(attempt);
      }
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (attempt !== this.attempt || !pc.localDescription) return;
      this.signal({ type: 'answer', sdp: pc.localDescription.sdp });
    } catch {
      this.lost(attempt);
    }
  }

  private adopt(attempt: number, channel: RTCDataChannel) {
    const opened = () => {
      if (attempt !== this.attempt || this.channel) return;
      try {
        // Where this viewer is: the device sends what follows, then all
        // new output as it is printed.
        channel.send(`s${this.hooks.received()}`);
      } catch {
        return this.lost(attempt);
      }
      this.channel = channel;
      this.retries = 0;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.hooks.changed(true);
    };
    channel.onopen = opened;
    channel.onclose = () => this.lost(attempt);
    channel.onmessage = event => {
      if (attempt !== this.attempt || typeof event.data !== 'string') return;
      const message: string = event.data;
      const end = message.indexOf('\n');
      if (message[0] !== 'o' || end === -1) return;
      const offset = Number(message.slice(1, end));
      if (!Number.isSafeInteger(offset) || offset < 0) return;
      this.hooks.output(offset, message.slice(end + 1));
    };
    if (channel.readyState === 'open') opened();
  }

  /** This handshake's channel is gone: back to the socket, and ask again. */
  private lost(attempt: number) {
    if (attempt !== this.attempt || !this.pc) return;
    this.teardown();
    if (this.stopped || this.retries >= RETRY_MS.length) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.want();
    }, RETRY_MS[this.retries++]);
  }

  private teardown() {
    const wasOpen = this.channel !== null;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    const pc = this.pc;
    this.pc = null;
    this.channel = null;
    // Whatever the old connection still reports is no longer this one's.
    this.attempt++;
    try {
      pc?.close();
    } catch {
      // Already closed.
    }
    if (wasOpen) this.hooks.changed(false);
  }

  private clearRetry() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
}

/** Resolves once the connection has found its candidates, or soon enough. */
const gathered = (pc: RTCPeerConnection) =>
  new Promise<void>(resolve => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const timer = setTimeout(resolve, GATHER_MS);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      resolve();
    };
  });
