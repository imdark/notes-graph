import type { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { isPrivateAddress, publicFetch } from './public-fetch';

describe('isPrivateAddress', () => {
  test.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::ffff:169.254.169.254',
    'fd00::1',
    'fe80::1%en0',
    'not an address',
  ])('refuses %s', address => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  test.each(['93.184.216.34', '172.32.0.1', '2606:4700::1111'])(
    'allows %s',
    address => {
      expect(isPrivateAddress(address)).toBe(false);
    }
  );
});

describe('publicFetch', () => {
  let server: http.Server;
  let port: number;
  const seen: string[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push(req.url ?? '');
      switch (req.url) {
        case '/to-metadata':
          res.writeHead(302, { location: 'http://169.254.169.254/latest' });
          res.end();
          return;
        case '/to-private-name':
          res.writeHead(302, { location: `http://inside.test:${port}/page` });
          res.end();
          return;
        case '/moved':
          res.writeHead(301, { location: '/page' });
          res.end();
          return;
        case '/loop':
          res.writeHead(302, { location: '/loop' });
          res.end();
          return;
        case '/gzip':
          res.writeHead(200, { 'content-encoding': 'gzip' });
          res.end(gzipSync('unzipped'));
          return;
        case '/gzip-bomb':
          res.writeHead(200, { 'content-encoding': 'gzip' });
          res.end(gzipSync(Buffer.alloc(3_000_000)));
          return;
        case '/slow':
          return;
        default:
          res.end('page');
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  // public.test is this test's own server, let through as if it were public;
  // every other name resolves to a private address.
  const lookup = ((
    host: string,
    _: unknown,
    done: (err: null, addresses: { address: string; family: number }[]) => void
  ) =>
    done(null, [
      { address: host === 'public.test' ? '127.0.0.1' : '10.0.0.1', family: 4 },
    ])) as unknown as typeof dnsLookup;
  const options = {
    lookup,
    isPrivate: (address: string) =>
      address !== '127.0.0.1' && isPrivateAddress(address),
  };
  const at = (path: string) => `http://public.test:${port}${path}`;

  test('reads a public page, following redirects', async () => {
    const res = await publicFetch(at('/moved'), options);
    expect(res.status).toBe(200);
    expect(res.url).toBe(at('/page'));
    expect(res.body.toString()).toBe('page');
  });

  test('refuses private addresses, however they are written', async () => {
    seen.length = 0;
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      `http://127.0.0.1:${port}/page`,
      `http://2130706433:${port}/page`,
      `http://[::ffff:127.0.0.1]:${port}/page`,
      `http://localhost:${port}/page`,
    ]) {
      await expect(publicFetch(url), url).rejects.toThrow('private address');
    }
    expect(seen).toEqual([]);
  });

  test('refuses a redirect to a private address or name', async () => {
    seen.length = 0;
    await expect(publicFetch(at('/to-metadata'), options)).rejects.toThrow(
      'private address'
    );
    await expect(publicFetch(at('/to-private-name'), options)).rejects.toThrow(
      'private address'
    );
    expect(seen).toEqual(['/to-metadata', '/to-private-name']);
  });

  test('refuses other protocols and text that is no URL', async () => {
    await expect(publicFetch('file:///etc/passwd')).rejects.toThrow('http');
    await expect(publicFetch('nope')).rejects.toThrow('not a URL');
  });

  test('gives up on a redirect loop and on a slow page', async () => {
    await expect(publicFetch(at('/loop'), options)).rejects.toThrow(
      'redirects more than 5 times'
    );
    await expect(
      publicFetch(at('/slow'), { ...options, timeoutMs: 50 })
    ).rejects.toThrow('took longer');
  });

  test('decompresses, and caps the decompressed size', async () => {
    const res = await publicFetch(at('/gzip'), options);
    expect(res.body.toString()).toBe('unzipped');
    await expect(
      publicFetch(at('/gzip-bomb'), { ...options, maxBytes: 1_000_000 })
    ).rejects.toThrow('larger than 1 MB');
  });
});
