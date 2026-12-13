import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  AiSessionConnection,
  frame,
  FrameReader,
  NO_ANSWER,
  NO_ROUTE,
  NO_WEBRTC,
} from './ai-session-view';
import type { AiSessionInfo } from './ai-sessions';
import type { PeerFactory } from './terminal-direct';

// Clicking a `wf ai` session in the sidebar did nothing (2026-12-13): the
// device and the server could make a channel to it, and the app never asked.

const SESSION: AiSessionInfo = {
  id: 'ai1',
  deviceKey: 'laptop',
  harness: 'claude',
  cwd: '/code/notes',
  task: 'PERSONAL-486',
  taskTitle: 'Sessions',
  title: null,
  number: 2,
  startedAt: 1,
};

const fakeSocket = () => {
  const handlers = new Map<string, ((...args: any[]) => void)[]>();
  const sent: { event: string; body: any }[] = [];
  let refuse: string | null = null;
  const socket = {
    on(event: string, fn: (...args: any[]) => void) {
      handlers.set(event, [...(handlers.get(event) ?? []), fn]);
    },
    off(event: string, fn: (...args: any[]) => void) {
      handlers.set(
        event,
        (handlers.get(event) ?? []).filter(h => h !== fn)
      );
    },
    emit(event: string, body: any, ack?: (res: unknown) => void) {
      sent.push({ event, body });
      ack?.(refuse ? { error: { message: refuse } } : { data: { ok: true } });
    },
  };
  return {
    socket: socket as unknown as Socket,
    sent,
    signals: () => sent.map(m => m.body.data),
    /** What the session's machine answers, through the server. */
    deliver: (data: unknown, sessionId = 'ai1') =>
      handlers.get('ai:signal')?.forEach(fn => fn({ sessionId, data })),
    refuseWith: (message: string) => {
      refuse = message;
    },
    listeners: () => handlers.get('ai:signal')?.length ?? 0,
  };
};

const fakePeer = () => {
  const peers: any[] = [];
  const peer: PeerFactory = () => {
    const channel = {
      readyState: 'open',
      binaryType: 'blob',
      sent: [] as Uint8Array[],
      send(message: Uint8Array) {
        channel.sent.push(message);
      },
      onopen: null as null | (() => void),
      onclose: null as null | (() => void),
      onmessage: null as null | ((e: { data: unknown }) => void),
    };
    const pc = {
      iceGatheringState: 'complete',
      connectionState: 'new',
      localDescription: null as null | { sdp: string },
      closed: false,
      channel,
      ondatachannel: null as null | ((e: { channel: typeof channel }) => void),
      onconnectionstatechange: null as null | (() => void),
      onicegatheringstatechange: null as null | (() => void),
      async setRemoteDescription() {},
      async createAnswer() {
        return { type: 'answer', sdp: 'answer-sdp' };
      },
      async setLocalDescription(d: { sdp: string }) {
        pc.localDescription = d;
      },
      close() {
        pc.closed = true;
      },
    };
    peers.push(pc);
    return pc as unknown as RTCPeerConnection;
  };
  const last = () => peers[peers.length - 1];
  return {
    peer,
    peers,
    last,
    /** The machine's channel arrives. */
    open: () => last().ondatachannel({ channel: last().channel }),
    /** What this viewer said on the channel, frame by frame. */
    said: () => {
      const reader = new FrameReader();
      return last().channel.sent.flatMap(
        (piece: Uint8Array) => reader.take(piece) ?? []
      );
    },
    /** The session says `messages`, delivered as one piece of the stream. */
    hear: (...messages: string[]) => {
      const frames = messages.map(frame);
      const piece = new Uint8Array(frames.reduce((n, f) => n + f.length, 0));
      let at = 0;
      for (const f of frames) {
        piece.set(f, at);
        at += f.length;
      }
      last().channel.onmessage({ data: piece.buffer });
    },
    hearPiece: (piece: Uint8Array) =>
      last().channel.onmessage({ data: piece.slice().buffer }),
    fail: () => {
      last().connectionState = 'failed';
      last().onconnectionstatechange();
    },
  };
};

const settle = () => vi.advanceTimersByTimeAsync(0);

const shown = (c: AiSessionConnection) =>
  c.screen
    .spans()
    .map(r => r.map(x => x.text).join(''))
    .join('\n')
    .trim();

/** A viewer whose channel is open and caught up. */
const live = async () => {
  const server = fakeSocket();
  const rtc = fakePeer();
  const c = new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
  server.deliver({ type: 'offer', sdp: 'offer-sdp', iceServers: [] });
  await settle();
  rtc.open();
  rtc.hear('o0\nhello', 'r');
  return { server, rtc, c };
};

describe('frames', () => {
  test('a frame is a 4-byte length and UTF-8 text', () => {
    expect([...frame('ié')]).toEqual([0, 0, 0, 3, 0x69, 0xc3, 0xa9]);
  });

  test('pieces cut anywhere give the same messages', () => {
    const stream = new Uint8Array([
      ...frame('o0\nhéllo'),
      ...frame('r'),
      ...frame(''),
    ]);
    for (let cut = 1; cut < stream.length; cut++) {
      const reader = new FrameReader();
      const got = [
        ...(reader.take(stream.slice(0, cut)) ?? ['broken']),
        ...(reader.take(stream.slice(cut)) ?? ['broken']),
      ];
      expect(got).toEqual(['o0\nhéllo', 'r', '']);
    }
  });

  test('a length no frame has breaks the stream', () => {
    expect(
      new FrameReader().take(new Uint8Array([0xff, 0xff, 0xff, 0xff]))
    ).toBe(null);
  });
});

describe('a session in a terminal of its own, watched from here', () => {
  afterEach(() => vi.useRealTimers());

  test('asks its machine for a channel, answers the offer, and catches up', async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const rtc = fakePeer();
    const c = new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
    expect(server.sent[0]).toEqual({
      event: 'ai:signal',
      body: {
        workspaceId: 'ws',
        sessionId: 'ai1',
        data: { type: 'want', kind: 'terminal' },
      },
    });
    expect(c.state$.value).toBe('connecting');
    expect(c.session$.value.status).toBe('starting');

    c.resize(120, 40);
    server.deliver({ type: 'offer', sdp: 'offer-sdp', iceServers: [] });
    await settle();
    expect(server.signals()[1]).toEqual({ type: 'answer', sdp: 'answer-sdp' });

    rtc.open();
    expect(rtc.last().channel.binaryType).toBe('arraybuffer');
    expect(rtc.said()).toEqual(['aai1', 'z120 40', 's0']);

    rtc.hear('o0\nhello ');
    expect(c.state$.value).toBe('connecting');
    rtc.hear('o6\nworld', 'r');
    expect(shown(c)).toBe('hello world');
    expect(c.state$.value).toBe('live');
    expect(c.session$.value.status).toBe('running');
    expect(c.direct$.value).toBe(true);
  });

  test("another session's offer is not this one's", async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const rtc = fakePeer();
    new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
    server.deliver({ type: 'offer', sdp: 'x', iceServers: [] }, 'other');
    await settle();
    expect(rtc.peers).toHaveLength(0);
  });

  test('typed keys and a new size go on the channel, once it is live', async () => {
    vi.useFakeTimers();
    const { rtc, c } = await live();
    c.send('ls\r');
    c.resize(90, 30);
    expect(rtc.said().slice(-2)).toEqual(['ils\r', 'z90 30']);
    expect(c.screen.cols).toBe(90);
  });

  test('a long paste goes in several frames', async () => {
    vi.useFakeTimers();
    const { rtc, c } = await live();
    c.send('x'.repeat(20_000));
    const typed = rtc.said().filter((m: string) => m.startsWith('i'));
    expect(typed.map((m: string) => m.length - 1)).toEqual([8000, 8000, 4000]);
  });

  test('keys typed before it is live are dropped, not sent early', async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const rtc = fakePeer();
    const c = new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
    server.deliver({ type: 'offer', sdp: 'offer-sdp', iceServers: [] });
    await settle();
    rtc.open();
    c.send('rm -rf\r');
    expect(rtc.said()).toEqual(['aai1', 's0']);
  });

  test('output that overlaps what is shown is not written twice', async () => {
    vi.useFakeTimers();
    const { rtc, c } = await live();
    rtc.hear('o3\nlo there');
    expect(shown(c)).toBe('hello there');
  });

  test('a session that kept only the end of its output starts the screen there', async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const rtc = fakePeer();
    const c = new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
    server.deliver({ type: 'offer', sdp: 'offer-sdp', iceServers: [] });
    await settle();
    rtc.open();
    rtc.hear('o5000\ntail', 'r');
    expect(shown(c)).toBe('tail');
    rtc.hear('o5004\n end');
    expect(shown(c)).toBe('tail end');
  });

  test('a lost channel is asked for again, from where the screen is', async () => {
    vi.useFakeTimers();
    const { server, rtc, c } = await live();
    rtc.fail();
    expect(c.state$.value).toBe('connecting');
    expect(c.direct$.value).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.signals().at(-1)).toEqual({ type: 'want', kind: 'terminal' });
    server.deliver({ type: 'offer', sdp: 'again', iceServers: [] });
    await settle();
    rtc.open();
    expect(rtc.peers).toHaveLength(2);
    expect(rtc.said()).toEqual(['aai1', 's5']);
    rtc.hear('o5\n again', 'r');
    expect(shown(c)).toBe('hello again');
    expect(c.state$.value).toBe('live');
  });

  test('a machine that never answers is a failure that says what it needs', async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const c = new AiSessionConnection(
      server.socket,
      'ws',
      SESSION,
      fakePeer().peer
    );
    // Four asks, each given 20 s, with 1, 5 and 20 s between them.
    await vi.advanceTimersByTimeAsync(4 * 20_000 + 26_000);
    expect(c.state$.value).toBe('failed');
    expect(c.problem$.value).toBe(NO_ANSWER);
    expect(server.signals().filter(s => s.type === 'want')).toHaveLength(4);

    c.retry();
    expect(c.state$.value).toBe('connecting');
    expect(c.problem$.value).toBe(null);
    expect(server.signals().filter(s => s.type === 'want')).toHaveLength(5);
  });

  test('an offer that never becomes a channel blames the network, not the machine', async () => {
    vi.useFakeTimers();
    const server = fakeSocket();
    const rtc = fakePeer();
    const c = new AiSessionConnection(server.socket, 'ws', SESSION, rtc.peer);
    // Each ask is answered with an offer, and no channel ever opens.
    for (const wait of [1_000, 5_000, 20_000, 0]) {
      server.deliver({ type: 'offer', sdp: 'offer-sdp', iceServers: [] });
      await settle();
      await vi.advanceTimersByTimeAsync(20_000);
      await vi.advanceTimersByTimeAsync(wait);
    }
    expect(c.state$.value).toBe('failed');
    expect(c.problem$.value).toBe(NO_ROUTE);
  });

  test('a session that is gone has ended, whoever says so', async () => {
    vi.useFakeTimers();
    const byDevice = fakeSocket();
    const a = new AiSessionConnection(
      byDevice.socket,
      'ws',
      SESSION,
      fakePeer().peer
    );
    byDevice.deliver({ type: 'gone' });
    expect(a.state$.value).toBe('ended');
    expect(a.session$.value.status).toBe('exited');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(byDevice.signals().filter(s => s.type === 'want')).toHaveLength(1);

    const byServer = fakeSocket();
    byServer.refuseWith('No such session');
    const b = new AiSessionConnection(
      byServer.socket,
      'ws',
      SESSION,
      fakePeer().peer
    );
    expect(b.state$.value).toBe('ended');
  });

  test('a browser with no WebRTC says so and asks for nothing', () => {
    const server = fakeSocket();
    const c = new AiSessionConnection(server.socket, 'ws', SESSION, null);
    expect(c.state$.value).toBe('failed');
    expect(c.problem$.value).toBe(NO_WEBRTC);
    expect(server.sent).toHaveLength(0);
  });

  test('detaching says bye, closes the channel and stops listening', async () => {
    vi.useFakeTimers();
    const { server, rtc, c } = await live();
    c.detach();
    expect(server.signals().at(-1)).toEqual({ type: 'bye' });
    expect(rtc.last().closed).toBe(true);
    expect(server.listeners()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server.signals().filter(s => s.type === 'want')).toHaveLength(1);
  });

  test('a stream that is not the protocol is dropped and asked for again', async () => {
    vi.useFakeTimers();
    const { rtc, c } = await live();
    rtc.hearPiece(new Uint8Array([0xff, 0xff, 0xff, 0xff, 1]));
    expect(c.state$.value).toBe('connecting');
  });
});
