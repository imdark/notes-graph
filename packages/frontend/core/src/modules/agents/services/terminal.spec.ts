import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { TerminalConnection, type TerminalSessionInfo } from './terminal';
import type { PeerFactory } from './terminal-direct';

const SESSION: TerminalSessionInfo = {
  id: 's1',
  deviceKey: 'mac',
  harness: 'shell',
  resume: null,
  status: 'running',
  exitCode: null,
  createdAt: 0,
  updatedAt: 0,
  length: 0,
};

/**
 * A socket whose server holds `printed` and answers `terminal:attach` only
 * when the test says so, so output can arrive while a catch-up is pending.
 */
const fakeSocket = () => {
  const handlers = new Map<string, ((...args: any[]) => void)[]>();
  const pending: (() => void)[] = [];
  const sent: { event: string; body: any }[] = [];
  let printed = '';
  const socket = {
    connected: true,
    on(event: string, fn: (...args: any[]) => void) {
      handlers.set(event, [...(handlers.get(event) ?? []), fn]);
    },
    off() {},
    timeout() {
      return socket;
    },
    emit(event: string, body: any, ack?: (err: unknown, res: unknown) => void) {
      sent.push({ event, body });
      if (!ack) return;
      if (event !== 'terminal:attach') return ack(null, { data: {} });
      pending.push(() => {
        const from = Math.min(body.since, printed.length);
        ack(null, {
          data: { session: SESSION, data: printed.slice(from), from },
        });
      });
    },
  };
  return {
    socket: socket as unknown as Socket,
    /** The device prints `data`; viewers get it as an output frame. */
    print(data: string) {
      const offset = printed.length;
      printed += data;
      handlers
        .get('terminal:output')
        ?.forEach(fn => fn({ sessionId: 's1', data, offset }));
    },
    answer() {
      pending.splice(0).forEach(reply => reply());
    },
    /** The device prints `data` but the server hasn't relayed it yet. */
    printQuietly(data: string) {
      const offset = printed.length;
      printed += data;
      return offset;
    },
    /** Something the server sends this viewer. */
    deliver(event: string, body: unknown) {
      handlers.get(event)?.forEach(fn => fn(body));
    },
    sent,
    signals: () =>
      sent.filter(m => m.event === 'terminal:signal').map(m => m.body.data),
    inputs: () =>
      sent.filter(m => m.event === 'terminal:input').map(m => m.body.data),
  };
};

/**
 * A WebRTC connection whose other end is the test: `open()` is the device's
 * channel arriving, `channel.onmessage` what the device sends on it.
 */
const fakePeer = () => {
  const channel = {
    readyState: 'open',
    sent: [] as string[],
    send(message: string) {
      channel.sent.push(message);
    },
    onopen: null as null | (() => void),
    onclose: null as null | (() => void),
    onmessage: null as null | ((e: { data: string }) => void),
  };
  const pc = {
    iceGatheringState: 'complete',
    connectionState: 'new',
    localDescription: null as null | { sdp: string },
    closed: false,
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
  const made: RTCConfiguration[] = [];
  const peer: PeerFactory = config => {
    made.push(config);
    return pc as unknown as RTCPeerConnection;
  };
  return {
    peer,
    pc,
    channel,
    made,
    open: () => pc.ondatachannel?.({ channel }),
    /** The device sends output on the channel. */
    print: (offset: number, data: string) =>
      channel.onmessage?.({ data: `o${offset}\n${data}` }),
    fail() {
      pc.connectionState = 'failed';
      pc.onconnectionstatechange?.();
    },
  };
};

/** A running session with its direct channel open. */
const withChannel = async () => {
  const server = fakeSocket();
  const rtc = fakePeer();
  const c = new TerminalConnection(server.socket, 'ws', SESSION, rtc.peer);
  const syncing = c.sync();
  server.answer();
  await syncing;
  server.deliver('terminal:signal', {
    sessionId: 's1',
    data: { type: 'offer', sdp: 'offer-sdp', iceServers: [{ urls: 'stun:x' }] },
  });
  await settle();
  rtc.open();
  return { server, rtc, c };
};

const shown = (c: TerminalConnection) =>
  c.screen
    .spans()
    .map(r => r.map(x => x.text).join(''))
    .join('\n')
    .trim();

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('TerminalConnection', () => {
  test('output during a catch-up is shown once, and later output still shows', async () => {
    const server = fakeSocket();
    const c = new TerminalConnection(server.socket, 'ws', SESSION);
    server.print('one ');
    const syncing = c.sync();
    // Printed before the attach is answered: these overlap what it returns.
    server.print('two ');
    server.print('three ');
    server.answer();
    await syncing;
    await settle();
    server.answer();
    await settle();
    server.print('four');
    expect(shown(c)).toBe('one two three four');
  });

  test('a gap is fetched again', async () => {
    const server = fakeSocket();
    // Printed before this viewer was listening.
    server.print('a');
    const c = new TerminalConnection(server.socket, 'ws', SESSION);
    server.print('b');
    expect(shown(c)).toBe('');
    server.answer();
    await settle();
    expect(shown(c)).toBe('ab');
  });
});

describe('TerminalConnection with a direct channel', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('asks the device once attached, answers its offer and says where it is', async () => {
    const { server, rtc, c } = await withChannel();
    expect(server.signals()).toEqual([
      { type: 'want' },
      { type: 'answer', sdp: 'answer-sdp' },
    ]);
    // The connection uses the servers the device named.
    expect(rtc.made).toEqual([{ iceServers: [{ urls: 'stun:x' }] }]);
    expect(rtc.channel.sent).toEqual(['s0']);
    expect(c.direct$.value).toBe(true);
  });

  test('keystrokes go on the channel, not through the server', async () => {
    const { server, rtc, c } = await withChannel();
    c.send('ls\n');
    expect(rtc.channel.sent).toEqual(['s0', 'ils\n']);
    expect(server.inputs()).toEqual([]);
    // A paste too large for a channel message takes the old way.
    const big = 'x'.repeat(20_000);
    c.send(big);
    expect(server.inputs()).toEqual([big]);
  });

  test('output is shown from whichever path brings it first, once', async () => {
    const { server, rtc, c } = await withChannel();
    // The channel is first; the server's copy of the same output follows.
    rtc.print(server.printQuietly('one '), 'one ');
    expect(shown(c)).toBe('one');
    server.deliver('terminal:output', {
      sessionId: 's1',
      data: 'one ',
      offset: 0,
    });
    // The other way round.
    server.print('two ');
    rtc.print(4, 'two ');
    rtc.print(8, 'three');
    expect(shown(c)).toBe('one two three');
  });

  test('channel output past a gap waits for the piece before it', async () => {
    const { server, rtc, c } = await withChannel();
    server.printQuietly('first ');
    // The device no longer had "first " to replay: the channel starts later.
    rtc.print(6, 'second');
    expect(shown(c)).toBe('');
    server.answer();
    await settle();
    expect(shown(c)).toBe('first second');
  });

  test('a lost channel puts keystrokes back on the server, and asks again', async () => {
    vi.useFakeTimers();
    const { server, rtc, c } = await withChannelFakeTimers();
    rtc.fail();
    expect(c.direct$.value).toBe(false);
    expect(rtc.pc.closed).toBe(true);
    c.send('a');
    expect(server.inputs()).toEqual(['a']);
    const asked = () => server.signals().filter(d => d.type === 'want').length;
    expect(asked()).toBe(1);
    vi.advanceTimersByTime(6_000);
    expect(asked()).toBe(2);
  });

  test('a channel that goes quiet while the server delivers is dropped', async () => {
    vi.useFakeTimers();
    const { server, rtc, c } = await withChannelFakeTimers();
    rtc.print(server.printQuietly('a'), 'a');
    server.deliver('terminal:output', {
      sessionId: 's1',
      data: 'a',
      offset: 0,
    });
    // Right behind the channel: nothing wrong.
    server.print('b');
    expect(c.direct$.value).toBe(true);
    // Much later the server brings output the channel never did.
    vi.advanceTimersByTime(3_000);
    server.print('c');
    expect(c.direct$.value).toBe(false);
    expect(shown(c)).toBe('abc');
  });

  test('detaching closes the channel', async () => {
    const { server, rtc, c } = await withChannel();
    c.detach();
    expect(rtc.pc.closed).toBe(true);
    expect(server.signals().at(-1)).toEqual({ type: 'bye' });
  });

  test('a session that is not running yet is asked for no channel', async () => {
    const server = fakeSocket();
    const rtc = fakePeer();
    const starting = { ...SESSION, status: 'starting' as const };
    new TerminalConnection(server.socket, 'ws', starting, rtc.peer);
    expect(server.signals()).toEqual([]);
    server.deliver('terminal:status', { session: SESSION });
    expect(server.signals()).toEqual([{ type: 'want' }]);
  });
});

/** As withChannel, driven by fake timers. */
async function withChannelFakeTimers() {
  const server = fakeSocket();
  const rtc = fakePeer();
  const c = new TerminalConnection(server.socket, 'ws', SESSION, rtc.peer);
  const syncing = c.sync();
  server.answer();
  await syncing;
  server.deliver('terminal:signal', {
    sessionId: 's1',
    data: { type: 'offer', sdp: 'offer-sdp' },
  });
  await vi.advanceTimersByTimeAsync(1);
  rtc.open();
  return { server, rtc, c };
}
