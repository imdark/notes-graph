import type http from 'node:http';

import { describe, expect, test, vi } from 'vitest';

import { hasSession } from './session';

const request = (
  headers: http.IncomingHttpHeaders,
  remoteAddress = '172.18.0.2'
) =>
  ({ headers, socket: { remoteAddress } }) as unknown as http.IncomingMessage;

const app = (status: number) =>
  vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;

const appUrl = 'http://notesgraph:3010';

describe('hasSession', () => {
  test('asks the app, passing the caller’s credentials on', async () => {
    const fetchImpl = app(204);
    const req = request({ cookie: 'sid=1', authorization: 'Bearer t' });
    expect(await hasSession(req, { appUrl, fetchImpl })).toBe(true);
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0];
    expect(url).toBe('http://notesgraph:3010/api/auth/check');
    expect(init?.headers).toMatchObject({
      cookie: 'sid=1',
      authorization: 'Bearer t',
    });
  });

  test('only a 204 is a yes', async () => {
    const req = request({ cookie: 'sid=1' });
    for (const status of [200, 302, 401, 500]) {
      expect(await hasSession(req, { appUrl, fetchImpl: app(status) })).toBe(
        false
      );
    }
  });

  test('no credentials, or an app that is down, is a no', async () => {
    const fetchImpl = app(204);
    expect(await hasSession(request({}), { appUrl, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await hasSession(request({ cookie: 'sid=1' }), {
        appUrl,
        fetchImpl: down,
      })
    ).toBe(false);
    quiet.mockRestore();
  });

  test('with no app set, only this computer counts', async () => {
    expect(await hasSession(request({}, '::ffff:127.0.0.1'), {})).toBe(true);
    expect(await hasSession(request({ cookie: 'sid=1' }), {})).toBe(false);
    expect(
      await hasSession(
        request({ 'x-forwarded-for': '1.2.3.4' }, '127.0.0.1'),
        {}
      )
    ).toBe(false);
  });
});
