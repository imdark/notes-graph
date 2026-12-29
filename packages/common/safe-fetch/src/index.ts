/**
 * Fetch a URL someone else chose, from a server, without letting it reach
 * the server's own network: loopback, private ranges, link-local (the cloud
 * metadata service at 169.254.169.254) and the like are refused. The host is
 * resolved and every address checked before each request, and redirects are
 * followed by hand so each hop is checked the same way.
 *
 * Moved here from the agent runner's verify-urls.ts so the link-card sidecar's
 * proxies (/clip/fetch, /clip/image-proxy) use the same guard.
 *
 * Not covered: a host whose DNS answer changes between the check and the
 * connection (DNS rebinding). Closing that needs the connection itself to
 * use the checked address, which global fetch does not allow.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** The eight 16-bit groups of an IPv6 address, or null if it isn't one. */
function ipv6Groups(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let text = ip;
  // A trailing dotted IPv4 part (::ffff:1.2.3.4) is two groups.
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const part = (s: string | undefined) =>
    s ? s.split(':').map(g => parseInt(g, 16)) : [];
  const front = part(head);
  const back = part(tail);
  const fill = tail === undefined ? 0 : 8 - front.length - back.length;
  return [...front, ...Array.from({ length: fill }, () => 0), ...back];
}

const v4From = (hi: number, lo: number) =>
  `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * Whether an address must not be fetched: loopback, private, shared (CGNAT),
 * link-local, multicast or reserved, including an IPv4 address carried
 * inside IPv6. Anything that isn't an IP address counts as private.
 */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const g = ipv6Groups(ip);
  if (!g) return true;
  // ::, ::1, ::a.b.c.d (IPv4-compatible) and ::ffff:a.b.c.d (IPv4-mapped).
  if (g.slice(0, 5).every(x => x === 0) && (g[5] === 0 || g[5] === 0xffff)) {
    if (g[5] === 0 && g[6] === 0) return true;
    return isPrivateAddress(v4From(g[6], g[7]));
  }
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address too.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) {
    return isPrivateAddress(v4From(g[6], g[7]));
  }
  if (g[0] === 0x2002 && isPrivateAddress(v4From(g[1], g[2]))) return true;
  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g[0] & 0xffc0) === 0xfec0 || // site-local fec0::/10
    (g[0] & 0xff00) === 0xff00 // multicast ff00::/8
  );
}

export type Resolve = (host: string) => Promise<string[]>;

const resolveHost: Resolve = async host =>
  (await lookup(host, { all: true })).map(entry => entry.address);

/** Why a URL may not be fetched, or null when it may. */
export async function refusal(
  url: string,
  resolve: Resolve = resolveHost
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'not a URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'only http and https pages are checked';
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return 'a private address';
  }
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    return 'the host does not resolve';
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    return 'a private address';
  }
  return null;
}

/** A URL the guard refused; `reason` says why. */
export class RefusedUrlError extends Error {
  constructor(
    readonly url: string,
    readonly reason: string
  ) {
    super(reason);
    this.name = 'RefusedUrlError';
  }
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Stop reading after this many bytes and mark the result truncated. */
  maxBytes?: number;
  /** For the whole exchange, redirects included. */
  timeoutMs?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  resolve?: Resolve;
}

export interface SafeResponse {
  status: number;
  /** Where it ended up after redirects. */
  finalUrl: string;
  headers: Headers;
  body: Buffer;
  /** The body was longer than `maxBytes` and was cut there. */
  truncated: boolean;
}

export const DEFAULT_MAX_BYTES = 3_000_000;
export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Fetch a public URL. Each hop is checked with `refusal` first and a refused
 * one throws RefusedUrlError. A redirect to another origin drops the
 * Authorization header, and a 301/302/303 after a POST continues as a GET
 * without the body, as browsers do.
 */
export async function safeFetch(
  url: string,
  options: SafeFetchOptions = {}
): Promise<SafeResponse> {
  const {
    maxBytes = DEFAULT_MAX_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    fetchImpl = fetch,
    resolve = resolveHost,
  } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  let method = options.method ?? 'GET';
  let body = options.body;
  const headers = { ...options.headers };
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const refused = await refusal(current, resolve);
    if (refused) throw new RefusedUrlError(current, refused);
    const response = await fetchImpl(current, {
      method,
      headers: { ...headers },
      body,
      redirect: 'manual',
      signal,
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = new URL(location, current);
      if (next.origin !== new URL(current).origin) {
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === 'authorization') delete headers[name];
        }
      }
      if (response.status !== 307 && response.status !== 308) {
        if (method === 'POST') {
          for (const name of Object.keys(headers)) {
            if (name.toLowerCase() === 'content-type') delete headers[name];
          }
        }
        method = method === 'HEAD' ? 'HEAD' : 'GET';
        body = undefined;
      }
      current = next.toString();
      continue;
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    while (reader) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      size += value.length;
      if (size > maxBytes) {
        truncated = true;
        await reader.cancel();
        break;
      }
    }
    const all = Buffer.concat(chunks);
    return {
      status: response.status,
      finalUrl: current,
      headers: response.headers,
      body: truncated ? all.subarray(0, maxBytes) : all,
      truncated,
    };
  }
  throw new Error(`more than ${maxRedirects} redirects`);
}
