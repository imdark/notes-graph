/**
 * Whether a request comes from someone signed in to the app. The sidecar has
 * no sessions of its own, so it asks the app's /api/auth/check, passing on
 * the request's own Cookie / Authorization.
 */
import type http from 'node:http';

export interface SessionOptions {
  /** The app's URL as reached from here: http://notesgraph:3010 in compose. */
  appUrl?: string;
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export async function hasSession(
  req: Pick<http.IncomingMessage, 'headers' | 'socket'>,
  { appUrl, fetchImpl = fetch }: SessionOptions
): Promise<boolean> {
  // Local dev has no app to ask, and only this computer's own browser as a
  // caller. Behind a proxy or from another machine, nobody counts as signed in.
  if (!appUrl) {
    return (
      LOOPBACK.has(req.socket.remoteAddress ?? '') &&
      !req.headers['x-forwarded-for']
    );
  }
  const { cookie, authorization } = req.headers;
  if (!cookie && !authorization) return false;
  const headers: Record<string, string> = {
    // The app's version guard, when on, wants to know what client is asking.
    'x-notesgraph-version': process.env.NOTESGRAPH_VERSION ?? '0.26.3',
  };
  if (cookie) headers.cookie = cookie;
  if (authorization) headers.authorization = authorization;
  try {
    const res = await fetchImpl(
      `${appUrl.replace(/\/+$/, '')}/api/auth/check`,
      { headers, redirect: 'manual', signal: AbortSignal.timeout(5000) }
    );
    await res.body?.cancel();
    // Exactly 204: anything else (a web page, say) is not the check's yes.
    return res.status === 204;
  } catch (err) {
    console.error('session check failed:', err);
    return false;
  }
}
