import { describe, expect, test } from 'vitest';

import { isPrivateAddress, refusal, RefusedUrlError, safeFetch } from '.';

const publicHost = async () => ['93.184.216.34'];

/** A fake fetch over a map of url -> response, recording each request. */
function fakeFetch(
  routes: Record<string, { status?: number; body?: string; location?: string }>
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new Error('connect ECONNREFUSED');
    return new Response(route.body ?? '', {
      status: route.status ?? 200,
      headers: route.location ? { location: route.location } : {},
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('isPrivateAddress', () => {
  test.each([
    '127.0.0.1',
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '198.18.0.1',
    '224.0.0.1',
    '::',
    '::1',
    '[::1]',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    // How the URL parser writes [::ffff:127.0.0.1] and [::127.0.0.1].
    '::ffff:7f00:1',
    '::7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'not-an-ip',
  ])('%s is private', ip => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  test.each(['93.184.216.34', '2606:4700::1111', '::ffff:5db8:d822'])(
    '%s is public',
    ip => {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  );
});

describe('refusal', () => {
  test('refuses private hosts, odd schemes and names that resolve inward', async () => {
    expect(await refusal('http://localhost:3010/api')).toBe(
      'a private address'
    );
    expect(await refusal('http://169.254.169.254/latest')).toBe(
      'a private address'
    );
    expect(await refusal('http://[::ffff:127.0.0.1]/')).toBe(
      'a private address'
    );
    expect(await refusal('http://2130706433/')).toBe('a private address');
    expect(await refusal('file:///etc/passwd')).toContain('only http');
    expect(
      await refusal('https://internal.example', async () => ['10.0.0.5'])
    ).toBe('a private address');
    expect(
      await refusal('https://mixed.example', async () => [
        '93.184.216.34',
        '127.0.0.1',
      ])
    ).toBe('a private address');
    expect(await refusal('https://example.org/a', publicHost)).toBeNull();
  });
});

describe('safeFetch', () => {
  test('follows a redirect and refuses one to a private address', async () => {
    const { fetchImpl, calls } = fakeFetch({
      'https://example.org/old': { status: 301, location: '/new' },
      'https://example.org/new': { body: 'moved here' },
      'https://example.org/sneaky': {
        status: 302,
        location: 'http://127.0.0.1/admin',
      },
    });
    const moved = await safeFetch('https://example.org/old', {
      fetchImpl,
      resolve: publicHost,
    });
    expect(moved.finalUrl).toBe('https://example.org/new');
    expect(moved.body.toString()).toBe('moved here');

    const sneaky = safeFetch('https://example.org/sneaky', {
      fetchImpl,
      resolve: publicHost,
    });
    await expect(sneaky).rejects.toBeInstanceOf(RefusedUrlError);
    await expect(sneaky).rejects.toThrow('a private address');
    expect(calls.map(c => c.url)).not.toContain('http://127.0.0.1/admin');
  });

  test('drops Authorization on a redirect to another origin', async () => {
    const { fetchImpl, calls } = fakeFetch({
      'https://api.example/x': {
        status: 302,
        location: 'https://cdn.example/x',
      },
      'https://cdn.example/x': { body: 'ok' },
    });
    await safeFetch('https://api.example/x', {
      headers: { authorization: 'Bearer secret' },
      fetchImpl,
      resolve: publicHost,
    });
    expect(calls[0].init.headers).toMatchObject({
      authorization: 'Bearer secret',
    });
    expect(calls[1].init.headers).not.toHaveProperty('authorization');
  });

  test('a POST redirected with 302 continues as a GET without the body', async () => {
    const { fetchImpl, calls } = fakeFetch({
      'https://a.example/token': { status: 302, location: '/done' },
      'https://a.example/done': { body: 'ok' },
    });
    await safeFetch('https://a.example/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1',
      fetchImpl,
      resolve: publicHost,
    });
    expect(calls[1].init).toMatchObject({ method: 'GET', body: undefined });
    expect(calls[1].init.headers).not.toHaveProperty('content-type');
  });

  test('stops at the size cap and says the body was cut', async () => {
    const { fetchImpl } = fakeFetch({
      'https://big.example/': { body: 'x'.repeat(5000) },
    });
    const page = await safeFetch('https://big.example/', {
      maxBytes: 1000,
      fetchImpl,
      resolve: publicHost,
    });
    expect(page.truncated).toBe(true);
    expect(page.body.length).toBe(1000);
  });

  test('gives up after too many redirects', async () => {
    const { fetchImpl } = fakeFetch({
      'https://loop.example/': { status: 302, location: '/' },
    });
    await expect(
      safeFetch('https://loop.example/', {
        maxRedirects: 2,
        fetchImpl,
        resolve: publicHost,
      })
    ).rejects.toThrow('more than 2 redirects');
  });
});
