import { existsSync, readFileSync, statSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { extname, isAbsolute, join, relative, sep } from 'node:path';

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};

export const PLUGIN_DEV_HOST = '127.0.0.1';

const LOOPBACK_HOSTNAMES = new Set(['localhost', PLUGIN_DEV_HOST]);

// Where NotesGraph runs, so Settings → Plugins can load a dev plugin from here:
// - the hosted web apps (stable and beta), as in
//   packages/frontend/core/src/modules/cloud/constant.ts;
// - the desktop app, as in
//   packages/frontend/apps/electron/src/shared/internal-origin.ts;
// - the local web dev server on :8080, or on DEV_PORT when it is set
//   (createDevServerConfig in ./bundle-shared.ts).
const APP_ORIGINS = [
  'https://app.notesgraph.com',
  'https://insider.notesgraph.com',
  'assets://.',
  'assets://another-host',
];

export function pluginDevOrigins(
  env: Record<string, string | undefined> = process.env,
  extra: string[] = []
): Set<string> {
  const origins = new Set(APP_ORIGINS);
  for (const port of new Set(['8080', env.DEV_PORT].filter(Boolean))) {
    origins.add(`http://localhost:${port}`);
    origins.add(`http://127.0.0.1:${port}`);
  }
  for (const origin of extra) origins.add(origin.replace(/\/+$/, ''));
  return origins;
}

// The file under root that the request path names, or null when the path
// leaves root or touches a dotfile or dot folder (.env, .git, …).
export function resolvePluginFile(root: string, url: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(url.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  const rel = relative(root, join(root, path));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  if (rel.split(sep).some(segment => segment.startsWith('.'))) return null;
  const file = join(root, rel);
  if (!existsSync(file) || statSync(file).isDirectory()) return null;
  return file;
}

function isLoopbackHost(host: string | undefined) {
  if (!host) return false;
  try {
    return LOOPBACK_HOSTNAMES.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

// Serves a plugin's folder to NotesGraph Settings → Plugins, which fetches
// manifest.json and imports the client entry from it.
export function createPluginDevHandler(
  root: string,
  origins: Set<string>,
  log: (message: string) => void = () => {}
) {
  const refused = new Set<string>();
  return (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Vary', 'Origin');
    // A page whose DNS name is rebound to 127.0.0.1 is same-origin with this
    // server, so CORS doesn't stop it; its Host header still names it.
    if (!isLoopbackHost(req.headers.host)) {
      res.writeHead(403);
      res.end('forbidden host');
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!origins.has(origin)) {
        if (!refused.has(origin)) {
          refused.add(origin);
          log(
            `refused ${origin}: not a NotesGraph app origin. Start with --origin ${origin} to allow it.`
          );
        }
        res.writeHead(403);
        res.end('forbidden origin');
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD, OPTIONS' });
      res.end('method not allowed');
      return;
    }
    const file = resolvePluginFile(root, req.url ?? '/');
    if (!file) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  };
}

export function startPluginDevServer(
  root: string,
  port: number,
  origins: Set<string>,
  log?: (message: string) => void
): Promise<Server> {
  const server = createServer(createPluginDevHandler(root, origins, log));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, PLUGIN_DEV_HOST, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}
