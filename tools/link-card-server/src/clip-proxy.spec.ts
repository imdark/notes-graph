import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, test } from 'vitest';

import { proxyFetch, proxyImage } from './clip-proxy';

interface Route {
  status?: number;
  body?: string;
  type?: string;
  location?: string;
}

/** The internet, as a map of url -> response. Follows redirects like fetch. */
function fakeInternet(routes: Record<string, Route>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    for (;;) {
      calls.push({ url, init });
      const route = routes[url];
      if (!route) throw new Error('connect ECONNREFUSED');
      if (route.location && init.redirect !== 'manual') {
        url = new URL(route.location, url).toString();
        continue;
      }
      return new Response(route.body ?? '', {
        status: route.status ?? 200,
        headers: {
          'content-type': route.type ?? 'text/plain',
          ...(route.location ? { location: route.location } : {}),
        },
      });
    }
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

let server: http.Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A sidecar with just the two proxy routes; `signedIn` is the app's answer. */
async function sidecar(routes: Record<string, Route>, signedIn = false) {
  const { fetchImpl, calls } = fakeInternet(routes);
  const options = {
    fetchImpl,
    resolve: async () => ['93.184.216.34'],
    signedIn: async () => signedIn,
  };
  const listening = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://sidecar');
    const target = url.searchParams.get('url');
    const done =
      url.pathname === '/clip/fetch'
        ? proxyFetch(target, req, res, options)
        : proxyImage(target, res, options);
    done.catch(err => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  server = listening;
  await new Promise<void>(resolve =>
    listening.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = listening.address() as AddressInfo;
  const get = (path: string, url: string, init?: RequestInit) =>
    fetch(
      `http://127.0.0.1:${port}/clip/${path}?url=${encodeURIComponent(url)}`,
      init
    );
  return { get, calls };
}

const METADATA = 'http://169.254.169.254/';

describe.each(['fetch', 'image-proxy'])('/clip/%s', path => {
  test('refuses the cloud metadata address', async () => {
    const { get, calls } = await sidecar(
      { [METADATA]: { body: 'secret', type: 'image/png' } },
      true
    );
    const res = await get(path, METADATA);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('secret');
    expect(calls).toHaveLength(0);
  });

  test('refuses a redirect to 127.0.0.1', async () => {
    const { get, calls } = await sidecar(
      {
        'https://example.org/a': {
          status: 302,
          location: 'http://127.0.0.1/admin',
        },
        'http://127.0.0.1/admin': { body: 'secret', type: 'image/png' },
      },
      true
    );
    const res = await get(path, 'https://example.org/a');
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('secret');
    expect(calls.map(call => call.url)).toEqual(['https://example.org/a']);
  });

  test('refuses a reply over the size cap', async () => {
    const { get } = await sidecar(
      {
        'https://example.org/big': {
          body: 'x'.repeat(26 * 1024 * 1024),
          type: 'image/png',
        },
      },
      true
    );
    expect((await get(path, 'https://example.org/big')).status).toBe(413);
  });
});

describe('/clip/fetch access', () => {
  const feed = 'https://blog.example.org/feed.xml';

  test('any other site needs a session', async () => {
    const routes = { [feed]: { body: '<rss/>', type: 'application/rss+xml' } };
    const anonymous = await sidecar(routes, false);
    expect((await anonymous.get('fetch', feed)).status).toBe(401);
    expect(anonymous.calls).toHaveLength(0);
    server?.close();

    const signedIn = await sidecar(routes, true);
    const res = await signedIn.get('fetch', feed);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/rss+xml');
    expect(await res.text()).toBe('<rss/>');
  });

  test('the crawlers’ own APIs work signed out, with their token', async () => {
    const slack = 'https://slack.com/api/auth.test';
    const { get, calls } = await sidecar({ [slack]: { body: '{"ok":true}' } });
    const res = await get('fetch', slack, {
      headers: { 'x-proxy-authorization': 'Bearer xoxb-1' },
    });
    expect(await res.json()).toEqual({ ok: true });
    expect(new Headers(calls[0].init.headers).get('authorization')).toBe(
      'Bearer xoxb-1'
    );
  });

  test('a POST body reaches the token exchange', async () => {
    const token = 'https://oauth2.googleapis.com/token';
    const { get, calls } = await sidecar({ [token]: { body: '{}' } });
    const res = await get('fetch', token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token',
    });
    expect(res.status).toBe(200);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe('grant_type=refresh_token');
  });

  test('an open host cannot redirect a signed-out caller elsewhere', async () => {
    const { get, calls } = await sidecar({
      'https://www.youtube.com/redirect': { status: 302, location: feed },
      [feed]: { body: 'elsewhere' },
    });
    const res = await get('fetch', 'https://www.youtube.com/redirect');
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(1);
  });

  test('a fetched page cannot run as a page of the app', async () => {
    const { get } = await sidecar(
      { [feed]: { body: '<script>1</script>', type: 'text/html' } },
      true
    );
    const res = await get('fetch', feed);
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('/clip/image-proxy', () => {
  test('serves an image without a session', async () => {
    const { get } = await sidecar({
      'https://example.org/a.png': { body: 'png', type: 'image/png' },
    });
    const res = await get('image-proxy', 'https://example.org/a.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
  });

  test('is not a way to read pages', async () => {
    const { get } = await sidecar({
      'https://example.org/': { body: '<p>page</p>', type: 'text/html' },
    });
    const res = await get('image-proxy', 'https://example.org/');
    expect(res.status).toBe(415);
    expect(await res.text()).not.toContain('page');
  });
});
