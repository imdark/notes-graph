import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline, type Readable } from 'node:stream';
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  type Zlib,
} from 'node:zlib';

/**
 * Fetches pages from the public internet only, for a server that takes URLs
 * from anyone: never this machine, its network or the cloud's metadata
 * address. The address is checked as the socket connects, so a name that
 * resolves to a public address when checked and a private one when fetched
 * doesn't get through, and every redirect is checked the same way.
 */

// The same ranges as PRIVATE_RANGES in the backend's
// plugins/registry/web-read.ts. Public IPv6 unicast is 2000::/3, so the rest
// of IPv6 is out, and so is 6to4, which carries an IPv4 address inside.
const PRIVATE_RANGES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/3',
  '::/3',
  '4000::/2',
  '8000::/1',
  '2002::/16',
];

// One list per family: a BlockList matches an IPv4 address against IPv6
// subnets as ::ffff:a.b.c.d, which ::/3 holds.
const BLOCKED = { 4: new BlockList(), 6: new BlockList() };
for (const range of PRIVATE_RANGES) {
  const [network, prefix] = range.split('/');
  const family = isIP(network) as 4 | 6;
  BLOCKED[family].addSubnet(
    network,
    Number(prefix),
    family === 4 ? 'ipv4' : 'ipv6'
  );
}

/** Whether an address is one to refuse, or not an address at all. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/%.*$/, '');
  const family = isIP(ip);
  if (family === 4) return BLOCKED[4].check(ip, 'ipv4');
  if (family === 6) return BLOCKED[6].check(ip, 'ipv6');
  return true;
}

/** Why a page wasn't fetched, in words fit for whoever asked for it. */
export class PublicFetchError extends Error {}

export interface PublicFetchOptions {
  headers?: Record<string, string>;
  /** For the whole fetch, redirects and body included. */
  timeoutMs?: number;
  /** The most of the body to take, after decompression. */
  maxBytes?: number;
  maxRedirects?: number;
  /** Replaced in tests. */
  lookup?: typeof dnsLookup;
  isPrivate?: (address: string) => boolean;
}

export interface PublicResponse {
  status: number;
  /** Where it ended up after redirects. */
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const PRIVATE_REASON = 'it is a private address';

function guardedLookup(
  lookup: typeof dnsLookup,
  isPrivate: (address: string) => boolean
): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err || !addresses.length) {
        callback(new PublicFetchError('the host does not resolve'), '', 0);
        return;
      }
      if (addresses.some(entry => isPrivate(entry.address))) {
        callback(new PublicFetchError(PRIVATE_REASON), '', 0);
        return;
      }
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function decoded(res: http.IncomingMessage): Readable {
  const encoding = (res.headers['content-encoding'] ?? '').trim().toLowerCase();
  let decoder: (NodeJS.ReadWriteStream & Zlib & Readable) | undefined;
  if (encoding === 'gzip' || encoding === 'x-gzip') decoder = createGunzip();
  else if (encoding === 'br') decoder = createBrotliDecompress();
  else if (encoding === 'deflate') decoder = createInflate();
  if (!decoder) return res;
  // Errors reach whoever reads the decoder; pipeline only ties the ends.
  return pipeline(res, decoder, () => {}) as unknown as Readable;
}

async function readBody(
  res: http.IncomingMessage,
  maxBytes: number
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  const stream = decoded(res);
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) {
      res.destroy();
      throw new PublicFetchError(
        `it is larger than ${Math.round(maxBytes / 1_000_000)} MB`
      );
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** GETs a public page. Rejects with a PublicFetchError saying why it can't. */
export async function publicFetch(
  target: string,
  options: PublicFetchOptions = {}
): Promise<PublicResponse> {
  const {
    headers,
    timeoutMs = 20_000,
    maxBytes = 5_000_000,
    maxRedirects = 5,
    lookup = dnsLookup,
    isPrivate = isPrivateAddress,
  } = options;
  const signal = AbortSignal.timeout(timeoutMs);

  let current = target;
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      let url: URL;
      try {
        url = new URL(current);
      } catch {
        throw new PublicFetchError('it is not a URL');
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new PublicFetchError('only http and https pages can be read');
      }
      // A socket to a literal address never asks `lookup`.
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) && isPrivate(host)) {
        throw new PublicFetchError(PRIVATE_REASON);
      }
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const { request } = url.protocol === 'https:' ? https : http;
        request(
          url,
          {
            // Its own socket: a pooled one skips the lookup.
            agent: false,
            headers: { ...headers, 'accept-encoding': 'gzip, deflate, br' },
            lookup: guardedLookup(lookup, isPrivate),
            signal,
          },
          resolve
        )
          .on('error', reject)
          .end();
      });
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.destroy();
        try {
          current = new URL(location, url).href;
        } catch {
          throw new PublicFetchError('it redirects to something not a URL');
        }
        continue;
      }
      return {
        status,
        url: url.href,
        headers: res.headers,
        body: await readBody(res, maxBytes),
      };
    }
  } catch (err) {
    if (err instanceof PublicFetchError) throw err;
    if (signal.aborted) {
      throw new PublicFetchError(
        `it took longer than ${Math.round(timeoutMs / 1000)} seconds`
      );
    }
    const code = (err as NodeJS.ErrnoException).code;
    throw new PublicFetchError(
      `the connection failed${code ? ` (${code})` : ''}`
    );
  }
  throw new PublicFetchError(`it redirects more than ${maxRedirects} times`);
}
