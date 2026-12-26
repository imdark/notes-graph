import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  createPluginDevHandler,
  pluginDevOrigins,
  startPluginDevServer,
} from './plugin-dev-server';

const APP = 'https://app.notesgraph.com';
const SECRET = 'sibling-secret';

let base: string;
let root: string;
let server: Server;
let port: number;

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

// node:http sends the path as written; fetch would collapse the `..` first.
function send(
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
  to = port
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: to, path, method, headers },
      res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => (body += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'plugin-dev-'));
  root = join(base, 'myplug');
  mkdirSync(join(root, 'dist', '.cache'), { recursive: true });
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, 'manifest.json'), '{"id":"com.example.myplug"}');
  writeFileSync(join(root, 'dist', 'index.js'), 'export default {};');
  writeFileSync(join(root, 'dist', '.cache', 'state'), SECRET);
  writeFileSync(join(root, '.env'), `TOKEN=${SECRET}`);
  writeFileSync(join(root, '.git', 'config'), SECRET);
  mkdirSync(join(base, 'myplug-secrets'));
  writeFileSync(join(base, 'myplug-secrets', 'key.txt'), SECRET);

  server = createServer(createPluginDevHandler(root, new Set([APP])));
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
  rmSync(base, { recursive: true, force: true });
});

describe('plugin dev server', () => {
  test('serves the manifest and client entry to the app', async () => {
    const manifest = await send('/manifest.json', { origin: APP });
    expect(manifest.status).toBe(200);
    expect(manifest.headers['content-type']).toBe('application/json');
    expect(manifest.body).toBe('{"id":"com.example.myplug"}');

    const entry = await send('/dist/index.js?t=1', { origin: APP });
    expect(entry.status).toBe(200);
    expect(entry.headers['content-type']).toBe('text/javascript');
  });

  test.each([
    '/../myplug-secrets/key.txt',
    '/%2e%2e/myplug-secrets/key.txt',
    '/..%2fmyplug-secrets%2fkey.txt',
    '/dist/../../myplug-secrets/key.txt',
  ])(
    'refuses %s, a climb into a sibling folder named like the root',
    async path => {
      const reply = await send(path, { origin: APP });
      expect(reply.status).toBe(404);
      expect(reply.body).not.toContain(SECRET);
    }
  );

  test.each(['/.env', '/%2eenv', '/.git/config', '/dist/.cache/state'])(
    'refuses %s, a dotfile or a file in a dot folder',
    async path => {
      const reply = await send(path, { origin: APP });
      expect(reply.status).toBe(404);
      expect(reply.body).not.toContain(SECRET);
    }
  );

  test('grants CORS to an allowed origin only', async () => {
    const allowed = await send('/manifest.json', { origin: APP });
    expect(allowed.headers['access-control-allow-origin']).toBe(APP);
    expect(allowed.headers['vary']).toBe('Origin');

    const other = await send('/manifest.json', {
      origin: 'https://evil.example',
    });
    expect(other.status).toBe(403);
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
    expect(other.body).not.toContain('com.example.myplug');

    const noOrigin = await send('/manifest.json');
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('answers a CORS preflight from an allowed origin', async () => {
    const preflight = await send(
      '/manifest.json',
      {
        origin: APP,
        'access-control-request-method': 'GET',
        'access-control-request-private-network': 'true',
      },
      'OPTIONS'
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(APP);
    expect(preflight.headers['access-control-allow-methods']).toContain('GET');
    expect(preflight.headers['access-control-allow-private-network']).toBe(
      'true'
    );
    expect(preflight.body).toBe('');
  });

  test('refuses a Host other than the loopback, so a rebound DNS name reads nothing', async () => {
    const reply = await send('/manifest.json', {
      host: `rebound.example:${port}`,
    });
    expect(reply.status).toBe(403);
    expect(reply.body).not.toContain('com.example.myplug');

    expect(
      (await send('/manifest.json', { host: `localhost:${port}` })).status
    ).toBe(200);
  });

  test('keeps serving after a malformed percent-encoding', async () => {
    expect((await send('/%E0%A4%A')).status).toBe(404);
    expect((await send('/manifest.json')).status).toBe(200);
  });

  test('listens on 127.0.0.1 only', async () => {
    const started = await startPluginDevServer(root, 0, new Set([APP]));
    try {
      const address = started.address() as AddressInfo;
      expect(address.address).toBe('127.0.0.1');
      const reply = await send('/manifest.json', {}, 'GET', address.port);
      expect(reply.status).toBe(200);
    } finally {
      started.close();
    }
  });
});

describe('pluginDevOrigins', () => {
  test('allows the hosted web apps, the desktop app and local web dev on 8080', () => {
    expect([...pluginDevOrigins({})].sort()).toEqual(
      [
        'https://app.notesgraph.com',
        'https://insider.notesgraph.com',
        'assets://.',
        'assets://another-host',
        'http://localhost:8080',
        'http://127.0.0.1:8080',
      ].sort()
    );
  });

  test('adds the DEV_PORT web dev server and each --origin', () => {
    const origins = pluginDevOrigins({ DEV_PORT: '8093' }, [
      'https://notes.example.org/',
    ]);
    expect(origins.has('http://localhost:8093')).toBe(true);
    expect(origins.has('http://127.0.0.1:8093')).toBe(true);
    expect(origins.has('https://notes.example.org')).toBe(true);
    expect(origins.has('http://localhost:8080')).toBe(true);
  });
});
