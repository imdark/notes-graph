/**
 * The sidecar's two open proxies: /clip/image-proxy (og:images, favicons) and
 * /clip/fetch (crawlers reading feeds and APIs that send no CORS headers).
 * Both take any URL from the caller, so both go through safeFetch: private,
 * loopback and link-local addresses are refused, each redirect is checked,
 * and bodies and time are capped.
 *
 * /clip/fetch can also forward a token and a POST body, so when
 * CLIP_AUTH_CHECK_URL is set (the prod image sets it) it serves only callers
 * the app recognises, asking the app's /api/auth/check with the request's own
 * Cookie / Authorization. Local dev and desktop's local sidecar leave it unset.
 */
import type http from 'node:http';

import { UA } from '@notesgraph/link-card';
import {
  RefusedUrlError,
  type Resolve,
  safeFetch,
  type SafeResponse,
} from '@notesgraph/safe-fetch';

import { CORS, readBody, sendJson } from './respond';

export interface ClipProxyOptions {
  fetchImpl?: typeof fetch;
  resolve?: Resolve;
  /** The app's /api/auth/check; when set, /clip/fetch needs a session. */
  authCheckUrl?: string;
  maxBytes?: number;
  timeoutMs?: number;
}

const MAX_BYTES = 10_000_000;
const TIMEOUT_MS = 20_000;
const SESSION_TTL_MS = 60_000;
const SESSION_CACHE_MAX = 1000;

/** Sessions the app said yes to, by check URL + Cookie + Authorization. */
const sessions = new Map<string, number>();

const header = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value.join('; ') : (value ?? '');

/** Whether the app recognises the caller's session. Fails closed. */
async function hasSession(
  req: http.IncomingMessage,
  checkUrl: string,
  fetchImpl: typeof fetch
): Promise<boolean> {
  const cookie = header(req.headers.cookie);
  const authorization = header(req.headers.authorization);
  if (!cookie && !authorization) return false;
  const key = `${checkUrl}\0${cookie}\0${authorization}`;
  const at = sessions.get(key);
  if (at && Date.now() - at < SESSION_TTL_MS) return true;

  const headers: Record<string, string> = {
    // The app's version guard, when on, wants to know what client is asking.
    'x-notesgraph-version':
      header(req.headers['x-notesgraph-version']) ||
      (process.env.NOTESGRAPH_VERSION ?? '0.26.3'),
  };
  if (cookie) headers.cookie = cookie;
  if (authorization) headers.authorization = authorization;
  try {
    const res = await fetchImpl(checkUrl, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    await res.body?.cancel();
    if (!res.ok) return false;
  } catch {
    return false;
  }
  if (sessions.size >= SESSION_CACHE_MAX) sessions.clear();
  sessions.set(key, Date.now());
  return true;
}

/**
 * Fetch for a proxy, answering the caller itself when the URL is refused or
 * the body is too big. Returns null when it has answered.
 */
async function guardedFetch(
  res: http.ServerResponse,
  target: string | null,
  init: { method?: string; headers: Record<string, string>; body?: string },
  options: ClipProxyOptions
): Promise<SafeResponse | null> {
  if (!target) {
    sendJson(res, 400, { error: 'Invalid "url"' });
    return null;
  }
  try {
    new URL(target);
  } catch {
    sendJson(res, 400, { error: 'Invalid "url"' });
    return null;
  }
  let upstream: SafeResponse;
  try {
    upstream = await safeFetch(target, {
      ...init,
      maxBytes: options.maxBytes ?? MAX_BYTES,
      timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      fetchImpl: options.fetchImpl,
      resolve: options.resolve,
    });
  } catch (err) {
    if (err instanceof RefusedUrlError) {
      const status = err.reason.startsWith('only http') ? 400 : 403;
      sendJson(res, status, { error: `Refused "url": ${err.reason}` });
      return null;
    }
    sendJson(res, 502, { error: (err as Error).message });
    return null;
  }
  if (upstream.truncated) {
    sendJson(res, 413, { error: 'The response is too large' });
    return null;
  }
  return upstream;
}

/** GET /clip/image-proxy?url= */
export async function imageProxy(
  _req: http.IncomingMessage,
  res: http.ServerResponse,
  target: string | null,
  options: ClipProxyOptions = {}
) {
  const upstream = await guardedFetch(
    res,
    target,
    { headers: { 'user-agent': UA } },
    options
  );
  if (!upstream) return;
  if (upstream.status < 200 || upstream.status >= 300) {
    res.writeHead(upstream.status, CORS);
    res.end();
    return;
  }
  res.writeHead(200, {
    'content-type':
      upstream.headers.get('content-type') ?? 'application/octet-stream',
    'cache-control': 'public, max-age=3600',
    ...CORS,
  });
  res.end(upstream.body);
}

/** GET or POST /clip/fetch?url= */
export async function proxyFetch(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  target: string | null,
  options: ClipProxyOptions = {}
) {
  if (
    options.authCheckUrl &&
    !(await hasSession(req, options.authCheckUrl, options.fetchImpl ?? fetch))
  ) {
    sendJson(res, 401, { error: 'Sign in to use the fetch proxy' });
    return;
  }
  const headers: Record<string, string> = { 'user-agent': UA };
  const forwardedAuth = req.headers['x-proxy-authorization'];
  if (typeof forwardedAuth === 'string' && forwardedAuth) {
    headers.authorization = forwardedAuth;
  }
  // Forward POST + body (e.g. an OAuth token-exchange for Gmail).
  const method = req.method === 'POST' ? 'POST' : 'GET';
  let body: string | undefined;
  if (method === 'POST') {
    body = await readBody(req);
    const contentType = req.headers['content-type'];
    if (typeof contentType === 'string') {
      headers['content-type'] = contentType;
    }
  }
  const upstream = await guardedFetch(
    res,
    target,
    { method, headers, body },
    options
  );
  if (!upstream) return;
  const ok = upstream.status >= 200 && upstream.status < 300;
  res.writeHead(ok ? 200 : upstream.status, {
    'content-type':
      upstream.headers.get('content-type') ?? 'text/plain;charset=UTF-8',
    'cache-control': 'no-store',
    ...CORS,
  });
  res.end(upstream.body);
}
