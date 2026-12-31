import { ProjectRoot } from '@notesgraph-tools/utils/path';
import type { Configuration as RspackDevServerConfiguration } from '@rspack/dev-server';

export const RSPACK_SUPPORTED_PACKAGES = [
  '@notesgraph/admin',
  '@notesgraph/web',
  '@notesgraph/mobile',
  '@notesgraph/ios',
  '@notesgraph/android',
  '@notesgraph/electron-renderer',
  '@notesgraph/server',
  '@notesgraph/reader',
  '@notesgraph/media-capture-playground',
] as const;

const rspackSupportedPackageSet = new Set<string>(RSPACK_SUPPORTED_PACKAGES);

export function isRspackSupportedPackageName(name: string) {
  return rspackSupportedPackageSet.has(name);
}

export function assertRspackSupportedPackageName(name: string) {
  if (isRspackSupportedPackageName(name)) {
    return;
  }

  throw new Error(
    `Rspack bundling currently supports: ${Array.from(RSPACK_SUPPORTED_PACKAGES).join(', ')}. Unsupported package: ${name}.`
  );
}

// Served instead of the real offline-shell sw.js (frontend/core/public) in
// dev. A service worker left over from a production visit — or an earlier
// dev session — serves stale bundles cache-first, and the stale bundle's
// live-reload client then sees a compilation-hash mismatch and reloads
// forever. Browsers re-fetch the SW script on navigation bypassing both the
// worker and its caches, so serving different bytes here reaches even a
// reload-looping tab: the kill-switch installs, wipes caches, unregisters,
// and reloads its clients clean.
const SW_KILLSWITCH = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach(client => client.navigate(client.url));
  })());
});
`;

type DevServerEnv = Record<string, string | undefined>;

// The page's API calls go through the dev server to a backend. DEV_API_TARGET
// points them at another server than a local one on :3010, e.g.
// https://app.notesgraph.com for a signed-out app when no backend runs here.
// Cookies are dropped on the way, so a verification browser never reaches
// that server as a signed-in user. A target on this machine keeps them, as
// :3010 does: a worktree's own backend on another port can be signed in to.
function apiProxy(env: DevServerEnv): RspackDevServerConfiguration['proxy'] {
  const target = env.DEV_API_TARGET || 'http://localhost:3010';
  const local = ['localhost', '127.0.0.1'].includes(new URL(target).hostname);
  const extra = !local
    ? {
        changeOrigin: true,
        on: {
          proxyReq: (proxyReq: { removeHeader(name: string): void }) =>
            proxyReq.removeHeader('cookie'),
        },
      }
    : {};
  return [
    { context: '/api', target, ...extra },
    { context: '/socket.io', target, ws: true, ...extra },
    { context: '/graphql', target, ...extra },
  ];
}

// DEV_PORT pins the server to one port and points live reload at that same
// port, so a second checkout can serve beside the one on :8080. Without it the
// server takes 8080 (or the next free port) and live reload listens on 8080.
//
// /__checkout says which checkout this server runs from, so a verification
// run can check that the app it drives is built from its own code.
export function createDevServerConfig(
  env: DevServerEnv = process.env,
  checkoutRoot: string = ProjectRoot.value
): RspackDevServerConfiguration {
  const port = Number(env.DEV_PORT) || undefined;
  const checkout = JSON.stringify({
    root: checkoutRoot.replace(/\/+$/, ''),
    port: port ?? null,
    pid: process.pid,
  });
  return {
    host: '0.0.0.0',
    port,
    allowedHosts: 'all',
    hot: false,
    liveReload: true,
    setupMiddlewares: middlewares => {
      middlewares.unshift(
        {
          name: 'sw-killswitch',
          path: '/sw.js',
          middleware: (_req: unknown, res: any) => {
            res.setHeader('Content-Type', 'application/javascript');
            res.setHeader('Cache-Control', 'no-store');
            res.end(SW_KILLSWITCH);
          },
        },
        {
          name: 'checkout',
          path: '/__checkout',
          middleware: (_req: unknown, res: any) => {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'no-store');
            res.end(checkout);
          },
        }
      );
      return middlewares;
    },
    compress: !env.CI,
    setupExitSignals: true,
    client: {
      overlay:
        env.DISABLE_DEV_OVERLAY === 'true'
          ? false
          : {
              errors: true,
              warnings: true,
              // "ResizeObserver loop completed with undelivered notifications"
              // is the browser noting that a resize callback changed layout in
              // the same frame, not an app error. The overlay showed it as an
              // uncaught error over the page, which blocked E2E clicks (the
              // edgeless synced-doc drag test). The function is sent to the
              // browser as source, so it must stand alone.
              runtimeErrors: (error: Error) =>
                !/ResizeObserver loop/.test(error?.message ?? ''),
            },
      logging: env.CI ? 'none' : 'error',
      // see: https://webpack.js.org/configuration/dev-server/#websocketurl
      // must be an explicit ws/wss URL because custom protocols (e.g. assets://)
      // cannot be used to construct WebSocket endpoints in Electron
      webSocketURL: `ws://0.0.0.0:${port ?? 8080}/ws`,
    },
    historyApiFallback: {
      rewrites: [
        {
          from: /.*/,
          to: () => {
            return env.SELF_HOSTED === 'true'
              ? '/selfhost.html'
              : '/index.html';
          },
        },
      ],
    },
    proxy: apiProxy(env),
  };
}

export const DEFAULT_DEV_SERVER_CONFIG = createDevServerConfig();
