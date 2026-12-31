import type http from 'node:http';

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  // `x-proxy-authorization` lets token-based crawlers (e.g. Slack) forward an
  // auth header through the proxy without putting the token in the URL.
  // `Authorization` must be allowed because the Android app's patched fetch
  // attaches a Bearer token to every same-server request — without it the
  // preflight fails and mobile link cards show "Failed to retrieve link
  // information".
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, x-proxy-authorization',
};

export function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export class BodyTooLargeError extends Error {}

export function readBody(
  req: http.IncomingMessage,
  maxBytes = Infinity
): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      size += Buffer.byteLength(chunk);
      // Past the limit the rest is read and dropped, so the reply gets out.
      if (size > maxBytes) reject(new BodyTooLargeError());
      else data += chunk;
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

export function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
) {
  res.writeHead(status, {
    'content-type': 'application/json;charset=UTF-8',
    ...CORS,
  });
  res.end(JSON.stringify(body));
}
