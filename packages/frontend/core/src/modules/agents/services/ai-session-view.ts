import { LiveData } from '@notesgraph/infra';
import type { Socket } from 'socket.io-client';

import type { AiSessionInfo } from './ai-sessions';
import type { TerminalSessionInfo } from './terminal';
import { browserPeer, type PeerFactory } from './terminal-direct';
import { TerminalScreen } from './terminal-screen';

/**
 * The screen of a session someone started in a terminal of their own
 * (`wf ai`), watched and typed into from here.
 *
 * Such a session is not relayed by the server the way a terminal opened from
 * the app is. It shares its terminal at a socket on its own machine, and
 * `wf terminal serve` there makes that socket a WebRTC data channel for a
 * viewer elsewhere; the server only passes the handshake along (`ai:signal`).
 * So there is no other path to fall back on: no channel, no screen.
 *
 * On the channel goes the socket's own protocol (workflow/ai_attach.py), as
 * a stream of frames, each a 4-byte big-endian length and UTF-8 text:
 *
 *     viewer -> session   a<id>            the greeting
 *                         z<cols> <rows>   how big this screen is
 *                         s<since>         send what was printed from there
 *                         i<keys>          typed
 *     session -> viewer   o<offset>\n<text>
 *                         r                caught up
 *
 * Offsets count UTF-16 units, as a string's length does here. A channel
 * message is a piece of the stream, cut anywhere, not a frame.
 */

/** A frame of the socket's protocol. */
export function frame(message: string): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(message);
  const out = new Uint8Array(4 + text.length);
  new DataView(out.buffer).setUint32(0, text.length);
  out.set(text, 4);
  return out;
}

/** A frame larger than this is not one: the stream is not the protocol's. */
const MAX_FRAME = 4 * 1024 * 1024;

/** Puts the frames back together from the pieces the channel delivers. */
export class FrameReader {
  private held = new Uint8Array(0);
  private readonly decoder = new TextDecoder();

  /** The whole messages `piece` completes; null when the stream is broken. */
  take(piece: Uint8Array): string[] | null {
    const joined = new Uint8Array(this.held.length + piece.length);
    joined.set(this.held);
    joined.set(piece, this.held.length);
    const view = new DataView(joined.buffer);
    const out: string[] = [];
    let at = 0;
    while (joined.length - at >= 4) {
      const size = view.getUint32(at);
      if (size > MAX_FRAME) return null;
      if (joined.length - at < 4 + size) break;
      out.push(this.decoder.decode(joined.subarray(at + 4, at + 4 + size)));
      at += 4 + size;
    }
    this.held = joined.slice(at);
    return out;
  }
}

/** Candidates not found by then are done without. */
const GATHER_MS = 2000;
/** A handshake that hasn't opened a channel by then is given up. */
const CONNECT_MS = 20_000;
/** Waits before asking again after a channel is lost; then it stops. */
const RETRY_MS = [1_000, 5_000, 20_000];
/** Typed text goes in frames of at most this many characters. */
const MAX_INPUT = 8_000;

export type AiSessionViewState =
  /** Asking the session's machine for a channel, or catching up on it. */
  | 'connecting'
  | 'live'
  /** The machine says the session is no longer there. */
  | 'ended'
  /** No channel could be made; `problem$` says why. */
  | 'failed';

interface Signal {
  sessionId?: string;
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

/** The session as the terminal view names one. */
const asTerminalSession = (
  ai: AiSessionInfo,
  status: TerminalSessionInfo['status']
): TerminalSessionInfo => ({
  id: ai.id,
  deviceKey: ai.deviceKey,
  harness: ai.harness as TerminalSessionInfo['harness'],
  resume: null,
  cwd: ai.cwd,
  title: ai.title ?? ai.taskTitle ?? ai.task,
  number: ai.number,
  status,
  exitCode: null,
  createdAt: ai.startedAt,
  updatedAt: ai.startedAt,
  length: 0,
});

export const NO_WEBRTC =
  'This browser has no WebRTC, which is the only way to a session running in a terminal of its own.';
export const NO_ANSWER =
  "The session's machine did not answer. It needs `wf terminal serve` running there, with aiortc installed (`wf terminal install`).";
export const NO_ROUTE =
  "A direct connection to the session's machine could not be made from this network.";

export class AiSessionConnection {
  readonly screen = new TerminalScreen();
  readonly session$: LiveData<TerminalSessionInfo>;
  /** Bumped whenever the screen changed. */
  readonly tick$ = new LiveData(0);
  readonly state$ = new LiveData<AiSessionViewState>('connecting');
  /** Why there is no screen, once `state$` is `failed`. */
  readonly problem$ = new LiveData<string | null>(null);
  /** For the terminal view, which shows either kind of session. */
  readonly connected$ = new LiveData(false);
  readonly direct$ = new LiveData(false);

  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private reader = new FrameReader();
  /** Counts handshakes, so what a superseded one still reports is ignored. */
  private attempt = 0;
  private retries = 0;
  private received = 0;
  private size: { cols: number; rows: number } | null = null;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly onSignal = (m: Signal) => {
    if (this.stopped || m?.sessionId !== this.info.id) return;
    if (m.data?.type === 'offer' && typeof m.data.sdp === 'string') {
      this.answer(m.data.sdp, iceServers(m.data.iceServers)).catch(() => {});
    } else if (m.data?.type === 'gone') {
      this.finish('ended', null);
    }
  };

  constructor(
    private readonly socket: Socket,
    private readonly workspaceId: string,
    readonly info: AiSessionInfo,
    private readonly peer: PeerFactory | null = browserPeer
  ) {
    this.session$ = new LiveData(asTerminalSession(info, 'starting'));
    socket.on('ai:signal', this.onSignal);
    if (peer) this.want();
    else this.finish('failed', NO_WEBRTC);
  }

  /** Ask the session's machine for a channel. */
  private want() {
    if (this.stopped) return;
    this.teardown();
    const attempt = ++this.attempt;
    this.state$.setValue('connecting');
    this.timer = setTimeout(
      () => this.lost(attempt, this.pc ? NO_ROUTE : NO_ANSWER),
      CONNECT_MS
    );
    this.signal({ type: 'want', kind: 'terminal' }, error => {
      // The server knows the session no more: it ended.
      if (attempt === this.attempt && /no such session/i.test(error)) {
        this.finish('ended', null);
      }
    });
  }

  private signal(
    data: Record<string, unknown>,
    refused?: (message: string) => void
  ) {
    this.socket.emit(
      'ai:signal',
      { workspaceId: this.workspaceId, sessionId: this.info.id, data },
      (res?: { error?: { message?: string } }) => {
        const message = res?.error?.message;
        if (message) refused?.(message);
      }
    );
  }

  private async answer(sdp: string, servers: RTCIceServer[]) {
    if (!this.peer || this.state$.value !== 'connecting') return;
    // An offer is the device starting over: whatever was there is dropped.
    const attempt = this.attempt;
    this.closePeer();
    const pc = this.peer({ iceServers: servers });
    this.pc = pc;
    pc.ondatachannel = event => this.adopt(attempt, event.channel);
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        this.lost(attempt, NO_ROUTE);
      }
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (attempt !== this.attempt || !pc.localDescription) return;
      this.signal({ type: 'answer', sdp: pc.localDescription.sdp });
    } catch {
      this.lost(attempt, NO_ROUTE);
    }
  }

  private adopt(attempt: number, channel: RTCDataChannel) {
    channel.binaryType = 'arraybuffer';
    const opened = () => {
      if (attempt !== this.attempt || this.channel) return;
      this.channel = channel;
      this.reader = new FrameReader();
      this.say(`a${this.info.id}`);
      if (this.size) this.say(`z${this.size.cols} ${this.size.rows}`);
      // What follows what is shown; then all new output as it is printed.
      this.say(`s${this.received}`);
    };
    channel.onopen = opened;
    channel.onclose = () => this.lost(attempt, NO_ROUTE);
    channel.onmessage = event => {
      if (attempt !== this.attempt) return;
      const data: unknown = event.data;
      const piece =
        typeof data === 'string'
          ? new TextEncoder().encode(data)
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : ArrayBuffer.isView(data)
              ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : null;
      const messages = piece && this.reader.take(piece);
      if (!messages) return this.lost(attempt, NO_ROUTE);
      messages.forEach(message => this.heard(message));
    };
    if (channel.readyState === 'open') opened();
  }

  private heard(message: string) {
    if (message === 'r') {
      // Caught up: this is a working channel, so later losses start afresh.
      this.retries = 0;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.state$.setValue('live');
      this.connected$.setValue(true);
      this.direct$.setValue(true);
      this.session$.setValue(asTerminalSession(this.info, 'running'));
      return;
    }
    const end = message.indexOf('\n');
    if (message[0] !== 'o' || end === -1) return;
    const offset = Number(message.slice(1, end));
    if (!Number.isSafeInteger(offset) || offset < 0) return;
    const text = message.slice(end + 1);
    if (offset > this.received) {
      // The session keeps only the end of what it printed: start from there.
      this.screen.reset();
      this.received = offset;
    }
    const fresh = text.slice(this.received - offset);
    if (!fresh) return;
    this.received += fresh.length;
    this.screen.write(fresh);
    this.tick$.setValue(this.tick$.value + 1);
  }

  private say(message: string): boolean {
    if (!this.channel) return false;
    try {
      this.channel.send(frame(message));
      return true;
    } catch {
      this.lost(this.attempt, NO_ROUTE);
      return false;
    }
  }

  /** Keys typed here. Dropped while there is no channel to carry them. */
  send(data: string) {
    if (this.state$.value !== 'live') return;
    for (let at = 0; at < data.length; at += MAX_INPUT) {
      if (!this.say(`i${data.slice(at, at + MAX_INPUT)}`)) return;
    }
  }

  resize(cols: number, rows: number) {
    this.screen.cols = cols;
    this.screen.viewRows = rows;
    this.size = { cols, rows };
    this.say(`z${cols} ${rows}`);
  }

  /** Ask again after a failure. */
  retry() {
    if (this.stopped) return;
    this.retries = 0;
    this.problem$.setValue(null);
    this.session$.setValue(asTerminalSession(this.info, 'starting'));
    this.want();
  }

  /** Stop watching. The session carries on in its own terminal. */
  detach() {
    if (this.stopped) return;
    this.stopped = true;
    this.socket.off('ai:signal', this.onSignal);
    if (this.pc) this.signal({ type: 'bye' });
    this.teardown();
  }

  /** This handshake's channel is gone, or never came: ask again, a few times. */
  private lost(attempt: number, why: string) {
    if (attempt !== this.attempt || this.stopped) return;
    if (['ended', 'failed'].includes(this.state$.value)) return;
    this.teardown();
    this.connected$.setValue(false);
    this.direct$.setValue(false);
    if (this.retries >= RETRY_MS.length) return this.finish('failed', why);
    this.state$.setValue('connecting');
    // Until the retry starts a new handshake, this one's late news is stale.
    this.attempt++;
    this.timer = setTimeout(() => this.want(), RETRY_MS[this.retries++]);
  }

  private finish(state: 'ended' | 'failed', problem: string | null) {
    this.teardown();
    this.attempt++;
    this.connected$.setValue(false);
    this.direct$.setValue(false);
    this.problem$.setValue(problem);
    this.state$.setValue(state);
    if (state === 'ended') {
      this.session$.setValue(asTerminalSession(this.info, 'exited'));
    }
  }

  private teardown() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.closePeer();
  }

  private closePeer() {
    const pc = this.pc;
    this.pc = null;
    this.channel = null;
    try {
      pc?.close();
    } catch {
      // Already closed.
    }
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
