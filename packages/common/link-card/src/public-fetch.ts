/**
 * Fetch URLs that come from users or from pages, on a server that sits next
 * to private services. Only public addresses are reached: the host is
 * resolved and checked, every redirect is checked again, and the connection
 * goes to an address that passed the check, so a host can't answer the check
 * with one address and the request with another. Size and time are capped.
 *
 * Node only, and without dependencies: the link-card sidecar and the agent
 * runner both bundle it (imported as `@notesgraph/link-card/public-fetch`).
 */
import { lookup as lookupCallback, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import zlib from 'node:zlib';

const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

const privateV4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT, and Tailscale
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, and cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3], // multicast, reserved, broadcast
] as const) {
  privateV4.addSubnet(net, prefix, 'ipv4');
}

const privateV6 = new BlockList();
for (const [net, prefix] of [
  // ::, ::1 and every form that carries an IPv4 address inside, such as
  // ::ffff:7f00:1 (how a URL spells ::ffff:127.0.0.1).
  ['::', 80],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2001::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  privateV6.addSubnet(net, prefix, 'ipv6');
}

/** Whether an address must not be fetched: loopback, private, link-local. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = isIP(ip);
  if (family === 4) return privateV4.check(ip, 'ipv4');
  if (family === 6) return privateV6.check(ip, 'ipv6');
  return true;
}

export type Resolve = (host: string) => Promise<string[]>;

const resolveHost: Resolve = async host =>
  (await lookup(host, { all: true })).map(entry => entry.address);

/** The URL may not be fetched; the message says why. */
export class RefusedError extends Error {
  override name = 'RefusedError';
}

/** The reply is larger than the caller allows. */
export class TooLargeError extends Error {
  override name = 'TooLargeError';
}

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
    return 'only http and https addresses are fetched';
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
  return !addresses.length || addresses.some(isPrivateAddress)
    ? 'a private address'
    : null;
}

/** A DNS lookup for a socket, failing when any answer is private. */
export const publicLookup: LookupFunction = (host, options, callback) => {
  lookupCallback(host, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '');
    if (
      !addresses.length ||
      addresses.some(entry => isPrivateAddress(entry.address))
    ) {
      return callback(new RefusedError('a private address'), '');
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** An address to connect to for a host; throws when it is private. */
export function publicAddress(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    publicLookup(host, { all: true }, (err, found) => {
      if (err) return reject(err);
      const addresses = found as LookupAddress[];
      // IPv4 first: containers often have no IPv6 route.
      const pick = addresses.find(a => a.family === 4) ?? addresses[0];
      resolve(pick.address);
    });
  });
}

/** What one request answers with; a `Response` is one. */
interface Reply {
  status: number;
  headers: Headers;
  body: Response['body'];
}

interface HopInit {
  method: string;
  headers: Headers;
  body?: string;
  signal: AbortSignal;
  redirect: 'manual';
}

type Transport = (url: string, init: HopInit) => Promise<Reply>;

const DECODERS: Record<string, () => NodeJS.ReadWriteStream> = {
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
};

/** One request, no redirects, over a socket that `publicLookup` resolved. */
const pinnedRequest: Transport = (url, init) =>
  new Promise((resolve, reject) => {
    const headers = new Headers(init.headers);
    headers.set('accept-encoding', 'gzip, deflate, br');
    const request = (url.startsWith('https:') ? https : http).request(
      url,
      {
        method: init.method,
        headers: Object.fromEntries(headers),
        lookup: publicLookup,
        signal: init.signal,
        // Not a pooled socket, which something else may have resolved.
        agent: false,
      },
      res => {
        const replyHeaders = new Headers();
        try {
          for (const [name, value] of Object.entries(res.headersDistinct)) {
            for (const one of value ?? []) replyHeaders.append(name, one);
          }
        } catch (err) {
          // Thrown from this callback it would end the process.
          res.destroy();
          reject(err);
          return;
        }
        const decoder =
          DECODERS[(replyHeaders.get('content-encoding') ?? '').toLowerCase()];
        let body: Readable = res;
        if (decoder) {
          replyHeaders.delete('content-encoding');
          replyHeaders.delete('content-length');
          // An error reaches the reader through the decoded stream.
          body = pipeline(res, decoder(), () => {}) as unknown as Readable;
        }
        resolve({
          status: res.statusCode ?? 502,
          headers: replyHeaders,
          body: Readable.toWeb(body) as NodeReadableStream as Reply['body'],
        });
      }
    );
    request.on('error', reject);
    request.end(init.body);
  });

export interface PublicFetchOptions {
  method?: string;
  headers?: ConstructorParameters<typeof Headers>[0];
  body?: string;
  signal?: AbortSignal | null;
  /** For the whole exchange, redirects and body included. */
  timeoutMs?: number;
  maxBytes?: number;
  /** A reply over `maxBytes` fails unless this says to cut it there. */
  truncate?: boolean;
  /** Called before each hop, redirects included; throws to stop there. */
  beforeHop?: (url: URL) => void | Promise<void>;
  /** For tests. */
  resolve?: Resolve;
  fetchImpl?: Transport | typeof fetch;
}

export interface PublicReply {
  status: number;
  ok: boolean;
  headers: Headers;
  /** Where it ended up after redirects. */
  finalUrl: string;
  body: Buffer;
}

async function readCapped(
  reply: Reply,
  maxBytes: number,
  truncate: boolean
): Promise<Buffer> {
  const reader = reply.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      if (!truncate) throw new TooLargeError(`more than ${maxBytes} bytes`);
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/** Fetch a public URL, following up to five redirects and checking each. */
export async function publicFetch(
  url: string,
  options: PublicFetchOptions = {}
): Promise<PublicReply> {
  const transport = (options.fetchImpl ?? pinnedRequest) as Transport;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([timeout, options.signal])
    : timeout;
  const headers = new Headers(options.headers);
  let method = options.method ?? 'GET';
  let body = options.body;
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const refused = await refusal(current, options.resolve);
    if (refused) throw new RefusedError(refused);
    const from = new URL(current);
    await options.beforeHop?.(from);

    const reply = await transport(current, {
      method,
      headers,
      body,
      signal,
      redirect: 'manual',
    });
    const location = reply.headers.get('location');
    if (reply.status >= 300 && reply.status < 400 && location) {
      await reply.body?.cancel().catch(() => {});
      const next = new URL(location, from);
      if (next.origin !== from.origin) {
        headers.delete('authorization');
        headers.delete('cookie');
      }
      // As browsers do: these turn a POST into a GET, 307 and 308 repeat it.
      if (method === 'POST' && reply.status <= 303) {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
      }
      current = next.toString();
      continue;
    }
    return {
      status: reply.status,
      ok: reply.status >= 200 && reply.status < 300,
      headers: reply.headers,
      finalUrl: current,
      body: await readCapped(
        reply,
        options.maxBytes ?? DEFAULT_MAX_BYTES,
        options.truncate ?? false
      ),
    };
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

/**
 * `publicFetch` in the shape of `fetch`, for code that takes a `fetchImpl`
 * (extract, favicons, cards). GETs only; a body over `maxBytes` is cut there.
 */
export function asFetch(
  defaults: Pick<
    PublicFetchOptions,
    'maxBytes' | 'timeoutMs' | 'resolve' | 'fetchImpl'
  > = {}
): typeof fetch {
  return async (input, init) => {
    const reply = await publicFetch(
      input instanceof Request ? input.url : String(input),
      {
        ...defaults,
        truncate: true,
        headers: init?.headers,
        signal: init?.signal,
      }
    );
    const empty = [204, 205, 304].includes(reply.status);
    return new Response(empty ? null : new Uint8Array(reply.body), {
      // Some sites answer 999, which a Response can't hold.
      status: reply.status > 599 ? 599 : reply.status,
      headers: reply.headers,
    });
  };
}
