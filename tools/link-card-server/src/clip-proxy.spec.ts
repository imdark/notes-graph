import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'vitest';

import { type ClipProxyOptions, imageProxy, proxyFetch } from './clip-proxy';

const publicHost = async () => ['93.184.216.34'];
const AUTH_URL = 'http://app.internal:3010/api/auth/check';

/** A fake upstream: url -> response, recording every request made. */
function fakeFetch(
  routes: Record<
    string,
    { status?: number; body?: string; location?: string; type?: string }
  >
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const route = routes[String(url)];
    if (!route) throw new Error(`connect ECONNREFUSED ${url}`);
    // A 204 may not carry a body, not even an empty one.
    return new Response(route.status === 204 ? null : (route.body ?? ''), {
      status: route.status ?? 200,
      headers: {
        'content-type': route.type ?? 'text/plain',
        ...(route.location ? { location: route.location } : {}),
      },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

/** A server on 127.0.0.1 standing in for something internal; counts hits. */
let internalHits = 0;
let internal: http.Server;
let internalUrl = '';

let options: ClipProxyOptions = {};
let sidecar: http.Server;
let base = '';

beforeAll(async () => {
  internal = http.createServer((_req, res) => {
    internalHits++;
    res.end('internal secret');
  });
  await new Promise<void>(r => internal.listen(0, '127.0.0.1', r));
  internalUrl = `http://127.0.0.1:${(internal.address() as AddressInfo).port}/secret`;

  sidecar = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://sidecar');
    const target = url.searchParams.get('url');
    const run =
      url.pathname === '/clip/fetch'
        ? proxyFetch(req, res, target, options)
        : imageProxy(req, res, target, options);
    run.catch(err => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>(r => sidecar.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(sidecar.address() as AddressInfo).port}`;
});

afterAll(() => {
  internal.close();
  sidecar.close();
});

beforeEach(() => {
  internalHits = 0;
  options = {};
});

const call = (path: string, target: string, init?: RequestInit) =>
  fetch(`${base}${path}?url=${encodeURIComponent(target)}`, init);

describe.each(['/clip/fetch', '/clip/image-proxy'])('%s', path => {
  test.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1/',
    'http://10.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://localhost/',
  ])('refuses %s without fetching it', async target => {
    const { fetchImpl, calls } = fakeFetch({ [target]: { body: 'secret' } });
    options = { fetchImpl };
    const res = await call(path, target);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('secret');
    expect(calls).toEqual([]);
  });

  test('refuses a real loopback server and never connects to it', async () => {
    const res = await call(path, internalUrl);
    expect(res.status).toBe(403);
    expect(internalHits).toBe(0);
  });

  test('refuses a public URL that redirects to loopback', async () => {
    const { fetchImpl, calls } = fakeFetch({
      'https://feed.example/rss': { status: 302, location: internalUrl },
      [internalUrl]: { body: 'internal secret' },
    });
    options = { fetchImpl, resolve: publicHost };
    const res = await call(path, 'https://feed.example/rss');
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('secret');
    expect(calls.map(c => c.url)).toEqual(['https://feed.example/rss']);
  });

  test('passes a public URL through, following a public redirect', async () => {
    const { fetchImpl } = fakeFetch({
      'https://feed.example/old': {
        status: 301,
        location: 'https://feed.example/rss',
      },
      'https://feed.example/rss': { body: '<rss/>', type: 'application/xml' },
    });
    options = { fetchImpl, resolve: publicHost };
    const res = await call(path, 'https://feed.example/old');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/xml');
    expect(await res.text()).toBe('<rss/>');
  });

  test('refuses a body over the size cap', async () => {
    const { fetchImpl } = fakeFetch({
      'https://big.example/': { body: 'x'.repeat(5000) },
    });
    options = { fetchImpl, resolve: publicHost, maxBytes: 1000 };
    const res = await call(path, 'https://big.example/');
    expect(res.status).toBe(413);
  });

  test('refuses a URL that is not http(s)', async () => {
    const res = await call(path, 'file:///etc/passwd');
    expect(res.status).toBe(400);
  });
});

describe('/clip/fetch session check', () => {
  const upstream = {
    'https://feed.example/rss': { body: '<rss/>' },
    [AUTH_URL]: { status: 401 },
  };

  test('with no session it answers 401 and fetches nothing', async () => {
    const { fetchImpl, calls } = fakeFetch(upstream);
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const res = await call('/clip/fetch', 'https://feed.example/rss');
    expect(res.status).toBe(401);
    expect(calls.map(c => c.url)).not.toContain('https://feed.example/rss');
  });

  test('a session the app turns down gets 401', async () => {
    const { fetchImpl, calls } = fakeFetch(upstream);
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const res = await call('/clip/fetch', 'https://feed.example/rss', {
      headers: { cookie: 'notesgraph_session=stale' },
    });
    expect(res.status).toBe(401);
    expect(calls.map(c => c.url)).toEqual([AUTH_URL]);
  });

  test('a valid cookie or bearer token is asked about once, then let through', async () => {
    const { fetchImpl, calls } = fakeFetch({
      ...upstream,
      [AUTH_URL]: { status: 204 },
    });
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const init = {
      headers: {
        cookie: 'notesgraph_session=good',
        authorization: 'Bearer app-token',
        'x-proxy-authorization': 'Bearer slack-token',
      },
    };
    expect(
      (await call('/clip/fetch', 'https://feed.example/rss', init)).status
    ).toBe(200);
    expect(
      (await call('/clip/fetch', 'https://feed.example/rss', init)).status
    ).toBe(200);

    const checks = calls.filter(c => c.url === AUTH_URL);
    expect(checks).toHaveLength(1);
    expect(checks[0].init?.headers).toMatchObject({
      cookie: 'notesgraph_session=good',
      authorization: 'Bearer app-token',
    });
    // The app's own token never goes upstream; the forwarded one does.
    const feed = calls.find(c => c.url === 'https://feed.example/rss');
    expect(feed?.init?.headers).toMatchObject({
      authorization: 'Bearer slack-token',
    });
  });

  test('a POST (OAuth token exchange) is checked before its body is read', async () => {
    const { fetchImpl, calls } = fakeFetch({
      ...upstream,
      [AUTH_URL]: { status: 204 },
      'https://oauth2.googleapis.com/token': { body: '{"access_token":"t"}' },
    });
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const res = await call(
      '/clip/fetch',
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer android-token',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=refresh_token',
      }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 't' });
    const token = calls.find(c => c.url.includes('oauth2'));
    expect(token?.init).toMatchObject({
      method: 'POST',
      body: 'grant_type=refresh_token',
    });
  });

  test('when the app cannot be reached the request is refused', async () => {
    const { fetchImpl } = fakeFetch({
      'https://feed.example/rss': { body: 'x' },
    });
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const res = await call('/clip/fetch', 'https://feed.example/rss', {
      headers: { cookie: 'notesgraph_session=unchecked' },
    });
    expect(res.status).toBe(401);
  });

  test('the image proxy asks for no session', async () => {
    const { fetchImpl, calls } = fakeFetch(upstream);
    options = { fetchImpl, resolve: publicHost, authCheckUrl: AUTH_URL };
    const res = await call('/clip/image-proxy', 'https://feed.example/rss');
    expect(res.status).toBe(200);
    expect(calls.map(c => c.url)).not.toContain(AUTH_URL);
  });
});
