import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, test } from 'vitest';

import {
  asFetch,
  isPrivateAddress,
  publicAddress,
  publicFetch,
  publicLookup,
  refusal,
  TooLargeError,
} from './public-fetch';

const publicHost = async () => ['93.184.216.34'];

type Handler = (url: string, init: RequestInit) => Response;
const internet = (handler: Handler) => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init: { ...init, headers: new Headers(init.headers) } });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, resolve: publicHost };
};
const redirect = (status: number, location: string) =>
  new Response(null, { status, headers: { location } });

describe('public addresses', () => {
  test.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.20.0.1',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '[::ffff:a9fe:a9fe]',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'fd00:ec2::254',
    'fe80::1%lo0',
    'ff02::1',
    'not an address',
  ])('%s is refused', ip => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  test.each([
    '8.8.8.8',
    '93.184.216.34',
    '100.128.0.1',
    '172.32.0.1',
    '2606:4700::1111',
    '2a00:1450:4001:81b::200e',
  ])('%s is allowed', ip => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  test('a URL is judged by its scheme and by every address of its host', async () => {
    expect(await refusal('http://localhost:3010/api')).toBe(
      'a private address'
    );
    expect(await refusal('http://169.254.169.254/latest')).toBe(
      'a private address'
    );
    expect(await refusal('http://[::ffff:127.0.0.1]/')).toBe(
      'a private address'
    );
    // Other spellings of 127.0.0.1.
    expect(await refusal('http://2130706433/')).toBe('a private address');
    expect(await refusal('http://0x7f.1/')).toBe('a private address');
    expect(await refusal('file:///etc/passwd')).toContain('only http');
    expect(await refusal('nonsense')).toBe('not a URL');
    expect(
      await refusal('https://mixed.example', async () => [
        '93.184.216.34',
        '10.0.0.5',
      ])
    ).toBe('a private address');
    expect(await refusal('https://example.org/a', publicHost)).toBeNull();
  });

  test('a socket lookup fails on a private answer', async () => {
    const err = await new Promise(resolve =>
      publicLookup('localhost', { all: true }, resolve)
    );
    expect(String(err)).toContain('a private address');
    await expect(publicAddress('10.0.0.5')).rejects.toThrow(
      'a private address'
    );
    expect(await publicAddress('8.8.8.8')).toBe('8.8.8.8');
  });
});

describe('publicFetch', () => {
  test('the default transport will not connect to a host that turns private', async () => {
    let hits = 0;
    const server = http.createServer((_, res) => {
      hits++;
      res.end('secret');
    });
    await new Promise<void>(done => server.listen(0, () => done()));
    const { port } = server.address() as AddressInfo;
    // The check is told a public address; the socket then finds loopback.
    await expect(
      publicFetch(`http://localhost.:${port}/`, { resolve: publicHost })
    ).rejects.toThrow('a private address');
    expect(hits).toBe(0);
    server.close();
  });

  test('follows a redirect, and refuses one to a private address', async () => {
    const net = internet(url =>
      url.endsWith('/old')
        ? redirect(301, '/new')
        : url.endsWith('/sneaky')
          ? redirect(302, 'http://127.0.0.1/admin')
          : new Response('moved here')
    );
    const moved = await publicFetch('https://example.org/old', net);
    expect(moved.finalUrl).toBe('https://example.org/new');
    expect(moved.body.toString()).toBe('moved here');
    await expect(
      publicFetch('https://example.org/sneaky', net)
    ).rejects.toThrow('a private address');
    expect(net.calls.at(-1)?.url).toBe('https://example.org/sneaky');
  });

  test('a redirect loop ends', async () => {
    const net = internet(() => redirect(302, '/again'));
    await expect(publicFetch('https://example.org/', net)).rejects.toThrow(
      'more than 5 redirects'
    );
  });

  test('credentials stay with the site they were for', async () => {
    const net = internet(url =>
      url === 'https://a.example/1'
        ? redirect(302, '/2')
        : url === 'https://a.example/2'
          ? redirect(302, 'https://b.example/')
          : new Response('ok')
    );
    await publicFetch('https://a.example/1', {
      ...net,
      headers: { authorization: 'Bearer t' },
    });
    expect(
      net.calls.map(c => (c.init.headers as Headers).get('authorization'))
    ).toEqual(['Bearer t', 'Bearer t', null]);
  });

  test('a body over the cap fails, or is cut when asked', async () => {
    const net = internet(() => new Response('x'.repeat(100)));
    await expect(
      publicFetch('https://example.org/', { ...net, maxBytes: 10 })
    ).rejects.toThrow(TooLargeError);
    const cut = await publicFetch('https://example.org/', {
      ...net,
      maxBytes: 10,
      truncate: true,
    });
    expect(cut.body).toHaveLength(10);
  });

  test('time is capped, body included', async () => {
    const fetchImpl = (async (_: string, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () =>
              controller.error(init.signal?.reason)
            );
          },
        })
      )) as unknown as typeof fetch;
    await expect(
      publicFetch('https://example.org/', {
        fetchImpl,
        resolve: publicHost,
        timeoutMs: 30,
      })
    ).rejects.toThrow(/timeout/i);
  });

  test('asFetch answers like fetch, whatever the status', async () => {
    const odd = {
      resolve: publicHost,
      fetchImpl: (async () => ({
        status: 999,
        headers: new Headers({ 'content-type': 'text/html' }),
        body: new Response('<p>hi</p>').body,
      })) as unknown as typeof fetch,
    };
    const res = await asFetch(odd)('https://example.org/');
    expect(res.ok).toBe(false);
    expect(await res.text()).toBe('<p>hi</p>');
    await expect(asFetch()('http://127.0.0.1/')).rejects.toThrow(
      'a private address'
    );
  });
});
