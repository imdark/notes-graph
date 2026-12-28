import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer, request as httpsRequest, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { parsePolicy, PLACEHOLDER } from '../credential-policy';
import {
  cachedReader,
  CertAuthority,
  CredentialProxy,
} from '../credential-proxy';

const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version']);
    return true;
  } catch {
    return false;
  }
})();

interface Reply {
  status: number;
  body: string;
}

describe.skipIf(!hasOpenssl)('CredentialProxy', () => {
  let dir: string;
  let upstream: Server;
  let upstreamCa: Buffer;
  let upstreamPort: number;
  let proxy: CredentialProxy;
  let proxyCa: Buffer;
  const said: string[] = [];
  let secretFails = false;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'credential-proxy-'));
    // The "real" host: its own CA, so only the proxy (told to trust it) can
    // reach it, and a run's client can only by going through the proxy.
    const hostCa = new CertAuthority(join(dir, 'upstream'));
    const context = await hostCa.contextFor('localhost');
    upstreamCa = await readFile(hostCa.caPath);
    upstream = createServer({ SNICallback: (_n, cb) => cb(null, context) });
    upstream.on('request', (req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ headers: req.headers, body, url: req.url }));
      });
    });
    await new Promise<void>(r => upstream.listen(0, '127.0.0.1', r));
    upstreamPort = (upstream.address() as AddressInfo).port;

    proxy = new CredentialProxy({
      dir: join(dir, 'proxy'),
      policy: parsePolicy({
        rules: [
          {
            host: 'localhost',
            header: 'x-api-key',
            keychain: 'test-key',
            placeholderEnv: 'ANTHROPIC_API_KEY',
          },
          { host: '127.0.0.1' },
        ],
      }),
      readSecret: async rule => {
        if (secretFails) throw new Error('keychain locked');
        return `real-secret-for-${rule.keychain}`;
      },
      upstreamTls: { ca: upstreamCa },
    });
    await proxy.start();
    proxyCa = await readFile(proxy.ca.caPath);
  });

  afterAll(async () => {
    await proxy?.close();
    const closed = new Promise(r => upstream?.close(r));
    upstream?.closeAllConnections();
    await closed;
    await rm(dir, { recursive: true, force: true });
  });

  /** A request the way a run makes it: CONNECT through HTTPS_PROXY, then TLS. */
  function call(
    proxyUrl: string,
    host: string,
    opts: { headers?: Record<string, string>; ca?: Buffer; body?: string } = {}
  ): Promise<Reply> {
    const url = new URL(proxyUrl);
    const auth = url.username
      ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${url.password}`).toString('base64')}`
      : undefined;
    return new Promise((resolve, reject) => {
      const connect = httpRequest({
        host: url.hostname,
        port: url.port,
        method: 'CONNECT',
        path: `${host}:${upstreamPort}`,
        headers: auth ? { 'Proxy-Authorization': auth } : {},
      });
      connect.on('error', reject);
      connect.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          resolve({ status: res.statusCode ?? 0, body: '' });
          return;
        }
        const req = httpsRequest(
          {
            host,
            path: '/v1/messages',
            method: 'POST',
            headers: opts.headers,
            createConnection: () =>
              tlsConnect({
                socket,
                // The tunnel test CONNECTs to 127.0.0.1, whose certificate
                // names localhost.
                servername: 'localhost',
                ca: opts.ca ?? proxyCa,
              }),
          },
          response => {
            let body = '';
            response.on('data', chunk => (body += chunk));
            response.on('end', () =>
              resolve({ status: response.statusCode ?? 0, body })
            );
          }
        );
        req.on('error', reject);
        req.end(opts.body ?? '');
      });
      connect.end();
    });
  }

  test('a run holds a placeholder; the host gets the real key', async () => {
    const run = proxy.register('job-1', line => said.push(line));
    expect(run.env.ANTHROPIC_API_KEY).toBe(PLACEHOLDER);
    expect(run.env.NODE_EXTRA_CA_CERTS).toBe(proxy.ca.caPath);
    const reply = await call(run.env.HTTPS_PROXY, 'localhost', {
      headers: { 'X-Api-Key': run.env.ANTHROPIC_API_KEY, accept: 'text/x' },
      body: '{"hi":1}',
    });
    expect(reply.status).toBe(200);
    const seen = JSON.parse(reply.body);
    expect(seen.headers['x-api-key']).toBe('real-secret-for-test-key');
    expect(seen.headers.accept).toBe('text/x');
    expect(seen.headers['proxy-authorization']).toBeUndefined();
    expect(seen.body).toBe('{"hi":1}');
    expect(seen.url).toBe('/v1/messages');
    run.dispose();
  });

  test('adds the key when the run sent none', async () => {
    const run = proxy.register('job-2');
    const seen = JSON.parse(
      (await call(run.env.HTTPS_PROXY, 'localhost')).body
    );
    expect(seen.headers['x-api-key']).toBe('real-secret-for-test-key');
    run.dispose();
  });

  test('refuses a host no rule allows with 403', async () => {
    const run = proxy.register('job-3', line => said.push(line));
    const reply = await call(run.env.HTTPS_PROXY, 'example.invalid');
    expect(reply.status).toBe(403);
    expect(said.at(-1)).toMatch(/refused example\.invalid/);
    run.dispose();
  });

  test('refuses a run it does not know, or one that ended, with 407', async () => {
    const run = proxy.register('job-4');
    expect((await call(proxy.url, 'localhost')).status).toBe(407);
    const wrong = new URL(run.env.HTTPS_PROXY);
    wrong.password = 'nope';
    expect((await call(wrong.toString(), 'localhost')).status).toBe(407);
    run.dispose();
    expect((await call(run.env.HTTPS_PROXY, 'localhost')).status).toBe(407);
  });

  test('answers 503 when the secret cannot be read', async () => {
    const run = proxy.register('job-5', line => said.push(line));
    secretFails = true;
    try {
      const reply = await call(run.env.HTTPS_PROXY, 'localhost');
      expect(reply.status).toBe(503);
      expect(said.at(-1)).toMatch(/keychain locked/);
    } finally {
      secretFails = false;
      run.dispose();
    }
  });

  test('tunnels a host whose rule has no header, untouched', async () => {
    const run = proxy.register('job-6');
    // End to end with the real host: the run sees its certificate, not ours.
    const reply = await call(run.env.HTTPS_PROXY, '127.0.0.1', {
      headers: { 'x-api-key': 'mine' },
      ca: upstreamCa,
    });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body).headers['x-api-key']).toBe('mine');
    run.dispose();
  });
});

test('cachedReader reads a secret once a minute', async () => {
  let reads = 0;
  const read = cachedReader(async () => `s${++reads}`);
  const rule = { host: 'a.com', header: 'x', keychain: 'k' };
  expect(await read(rule)).toBe('s1');
  expect(await read(rule)).toBe('s1');
  expect(await read({ ...rule, keychain: 'other' })).toBe('s2');
});
