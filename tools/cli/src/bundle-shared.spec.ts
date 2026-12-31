import { describe, expect, test, vi } from 'vitest';

import { createDevServerConfig } from './bundle-shared';

type Middleware = {
  name: string;
  path: string;
  middleware: (req: unknown, res: unknown) => void;
};

function middlewares(env: Record<string, string | undefined>, root: string) {
  const config = createDevServerConfig(env, root);
  return config.setupMiddlewares!([], {} as never) as Middleware[];
}

function proxyEntries(env: Record<string, string | undefined>) {
  return createDevServerConfig(env, '/repo').proxy as Array<
    Record<string, any>
  >;
}

describe('createDevServerConfig', () => {
  test('without DEV_PORT, keeps the default port and live reload on 8080', () => {
    const config = createDevServerConfig({}, '/repo');
    expect(config.port).toBeUndefined();
    expect(config.client).toMatchObject({
      webSocketURL: 'ws://0.0.0.0:8080/ws',
    });
  });

  test('DEV_PORT pins the port and points live reload at it', () => {
    const config = createDevServerConfig({ DEV_PORT: '8093' }, '/repo');
    expect(config.port).toBe(8093);
    expect(config.client).toMatchObject({
      webSocketURL: 'ws://0.0.0.0:8093/ws',
    });
  });

  test('the API proxy goes to :3010 unchanged by default', () => {
    for (const entry of proxyEntries({})) {
      expect(entry.target).toBe('http://localhost:3010');
      expect(entry.changeOrigin).toBeUndefined();
      expect(entry.on).toBeUndefined();
    }
  });

  test('DEV_API_TARGET sends the API elsewhere and drops cookies', () => {
    const entries = proxyEntries({
      DEV_API_TARGET: 'https://app.notesgraph.com',
    });
    expect(entries.map(e => e.context)).toEqual([
      '/api',
      '/socket.io',
      '/graphql',
    ]);
    for (const entry of entries) {
      expect(entry.target).toBe('https://app.notesgraph.com');
      expect(entry.changeOrigin).toBe(true);
      const proxyReq = { removeHeader: vi.fn() };
      entry.on.proxyReq(proxyReq);
      expect(proxyReq.removeHeader).toHaveBeenCalledWith('cookie');
    }
  });

  test('a DEV_API_TARGET on this machine keeps the cookies', () => {
    const own = 'http://localhost:3011';
    for (const entry of proxyEntries({ DEV_API_TARGET: own })) {
      expect(entry.target).toBe(own);
      expect(entry.on).toBeUndefined();
    }
    // Only by its host name: a name that merely starts so is another server.
    const [other] = proxyEntries({
      DEV_API_TARGET: 'https://localhost.example.com',
    });
    expect(other.on).toBeDefined();
  });

  test('/__checkout answers with the checkout root and port', () => {
    const route = middlewares(
      { DEV_PORT: '8093' },
      '/Users/me/code/notes-graph-x/'
    ).find(m => m.path === '/__checkout');
    expect(route).toBeDefined();
    const res = { setHeader: vi.fn(), end: vi.fn() };
    route!.middleware({}, res);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'application/json'
    );
    const body = JSON.parse(res.end.mock.calls[0][0]);
    expect(body).toMatchObject({
      root: '/Users/me/code/notes-graph-x',
      port: 8093,
    });
  });

  test('the service-worker kill switch stays in front', () => {
    const list = middlewares({}, '/repo');
    expect(list[0].path).toBe('/sw.js');
  });
});
