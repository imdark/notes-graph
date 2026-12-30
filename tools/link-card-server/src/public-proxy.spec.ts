import http from 'node:http';
import net, { type AddressInfo } from 'node:net';

import { afterEach, beforeEach, expect, test } from 'vitest';

import { publicProxyUrl } from './public-proxy';

let hits = 0;
let secret: http.Server;
let secretPort = 0;

beforeEach(async () => {
  hits = 0;
  secret = http.createServer((_, res) => {
    hits++;
    res.end('secret');
  });
  await new Promise<void>(done => secret.listen(0, () => done()));
  secretPort = (secret.address() as AddressInfo).port;
});
afterEach(() => {
  secret.close();
});

/** What the proxy answers to these raw bytes. */
async function send(text: string): Promise<string> {
  const { hostname, port } = new URL(await publicProxyUrl());
  return new Promise((resolve, reject) => {
    let answer = '';
    const socket = net.connect(Number(port), hostname, () =>
      socket.write(text)
    );
    socket.on('data', chunk => (answer += chunk));
    socket.on('close', () => resolve(answer));
    socket.on('error', reject);
  });
}

// `localhost` goes through DNS; the literals do not.
test.each(['127.0.0.1', 'localhost', '[::1]', '[::ffff:7f00:1]'])(
  'nothing on %s is reached',
  async host => {
    const target = `${host}:${secretPort}`;
    const plain = await send(
      `GET http://${target}/ HTTP/1.1\r\nHost: ${target}\r\nConnection: close\r\n\r\n`
    );
    expect(plain).toMatch(/^HTTP\/1\.1 (403|502)/);
    const tunnel = await send(
      `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`
    );
    expect(tunnel).not.toContain('200');
    expect(hits).toBe(0);
  }
);
