/**
 * An HTTP proxy on loopback that connects to public addresses only. The
 * screenshot browser goes through it, so the page, its redirects and
 * everything it loads are held to the same rule as public-fetch.ts.
 */
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';

import {
  isPrivateAddress,
  publicLookup,
} from '@notesgraph/link-card/public-fetch';

/** A literal address is never looked up, so `publicLookup` won't see it. */
const refused = (host: string) =>
  net.isIP(host) !== 0 && isPrivateAddress(host);

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');

export function createPublicProxy(): http.Server {
  const proxy = http.createServer((req, res) => {
    const fail = (status: number) => {
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    let target: URL;
    try {
      target = new URL(req.url ?? '');
    } catch {
      return fail(400);
    }
    if (target.protocol !== 'http:' || refused(bareHost(target))) {
      return fail(403);
    }
    const upstream = http.request(
      target,
      {
        method: req.method,
        headers: req.headers,
        lookup: publicLookup,
        agent: false,
      },
      reply => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.on('error', () => res.destroy());
        reply.pipe(res);
      }
    );
    upstream.on('error', () => fail(502));
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });

  proxy.on('connect', (req, client, head) => {
    client.on('error', () => client.destroy());
    let target: URL;
    try {
      target = new URL(`tcp://${req.url}`);
    } catch {
      client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const host = bareHost(target);
    if (refused(host)) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = net.connect({
      host,
      port: Number(target.port || 443),
      lookup: publicLookup,
    });
    upstream.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('close', () => upstream.destroy());
  });
  return proxy;
}

let started: Promise<string> | undefined;

/** The URL of this process's proxy, started on first use. */
export function publicProxyUrl(): Promise<string> {
  return (started ??= new Promise((resolve, reject) => {
    const proxy = createPublicProxy();
    proxy.on('error', reject);
    proxy.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`)
    );
  }));
}
