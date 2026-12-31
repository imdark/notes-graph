/**
 * The two routes that fetch a URL for the app and hand back what they got:
 * /clip/image-proxy and /clip/fetch. Both reach public addresses only
 * (public-fetch.ts). Images need no session, because an <img> on Android
 * can't send one; /clip/fetch returns text and forwards credentials, so past
 * the crawlers' own APIs it takes a signed-in caller.
 */
import type http from 'node:http';

import { UA } from '@notesgraph/link-card';
import {
  publicFetch,
  type PublicFetchOptions,
  type PublicReply,
  RefusedError,
  TooLargeError,
} from '@notesgraph/link-card/public-fetch';

import { CORS, isHttpUrl, readBody, sendJson } from './respond';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_BYTES = 10 * 1024 * 1024;

/**
 * Hosts /clip/fetch reads for anyone, so Discover and the crawlers work in a
 * local workspace with no account. The RSS and tracker crawlers read whatever
 * site the user enters, so they can't be listed and need the session.
 */
const OPEN_HOSTS = new Set([
  'news.google.com', // Discover's fallback feed
  'www.youtube.com',
  'slack.com',
  'oauth2.googleapis.com', // the token exchange for Gmail and Drive
  'gmail.googleapis.com',
  'www.googleapis.com', // Drive
]);

/**
 * These replies come from the app's own origin: opened as a page, someone
 * else's HTML or SVG must not run there.
 */
const INERT = {
  'content-security-policy': "sandbox; default-src 'none'",
  'x-content-type-options': 'nosniff',
};

/** `resolve` and `fetchImpl` are for tests. */
type Network = Pick<PublicFetchOptions, 'resolve' | 'fetchImpl'>;

class SignInRequired extends Error {}

function sendFailure(res: http.ServerResponse, err: unknown) {
  const status =
    err instanceof SignInRequired
      ? 401
      : err instanceof RefusedError
        ? 403
        : err instanceof TooLargeError
          ? 413
          : 502;
  sendJson(res, status, { error: (err as Error).message });
}

export async function proxyImage(
  target: string | null,
  res: http.ServerResponse,
  network: Network = {}
) {
  if (!isHttpUrl(target)) {
    sendJson(res, 400, { error: 'Invalid "url"' });
    return;
  }
  let upstream: PublicReply;
  try {
    upstream = await publicFetch(target, {
      ...network,
      headers: { 'user-agent': UA },
      maxBytes: MAX_IMAGE_BYTES,
    });
  } catch (err) {
    sendFailure(res, err);
    return;
  }
  if (!upstream.ok) {
    res.writeHead(upstream.status, CORS);
    res.end();
    return;
  }
  const type =
    upstream.headers.get('content-type') ?? 'application/octet-stream';
  // Some hosts serve images as octet-stream or without a type.
  if (!/^(image\/|(application|binary)\/octet-stream)/i.test(type)) {
    sendJson(res, 415, { error: 'Not an image' });
    return;
  }
  res.writeHead(200, {
    'content-type': type,
    'cache-control': 'public, max-age=3600',
    ...INERT,
    ...CORS,
  });
  res.end(upstream.body);
}

export async function proxyFetch(
  target: string | null,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  {
    signedIn,
    ...network
  }: Network & {
    /** Whether the caller has a session; asked only when it matters. */
    signedIn: () => Promise<boolean>;
  }
) {
  if (!isHttpUrl(target)) {
    sendJson(res, 400, { error: 'Invalid "url"' });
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
  let session: Promise<boolean> | undefined;
  let upstream: PublicReply;
  try {
    upstream = await publicFetch(target, {
      ...network,
      method,
      headers,
      body,
      maxBytes: MAX_TEXT_BYTES,
      beforeHop: async url => {
        if (url.protocol === 'https:' && OPEN_HOSTS.has(url.host)) return;
        if (!(await (session ??= signedIn()))) {
          throw new SignInRequired('Sign in to fetch from this site');
        }
      },
    });
  } catch (err) {
    sendFailure(res, err);
    return;
  }
  res.writeHead(upstream.ok ? 200 : upstream.status, {
    'content-type':
      upstream.headers.get('content-type') ?? 'text/plain;charset=UTF-8',
    'cache-control': 'no-store',
    ...INERT,
    ...CORS,
  });
  res.end(upstream.body);
}
