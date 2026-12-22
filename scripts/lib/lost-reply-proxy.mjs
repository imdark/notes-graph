#!/usr/bin/env node
// An HTTP proxy that loses replies: it forwards a matching request to the
// upstream, waits for the upstream's whole answer (so the write has
// committed), then cuts the client's connection without answering. The
// client sees "socket hang up" and does what it does on a lost reply, usually
// a retry. Everything else passes through. The break-notes-graph skill uses
// it in front of the local backend's MCP endpoint (attack "lost reply").
//
//   node scripts/lib/lost-reply-proxy.mjs --listen 3011 --upstream http://localhost:3010 \
//     --match '"name":"create_document"' [--path /api/mcp] [--drop 1] [--log <file.jsonl>]
//
// --match is a substring of the request body; --drop is how many matching
// replies to lose (default 1), after which matching requests pass too. Each
// request is one JSON line in --log (default stdout). Dependency-free.

import { appendFileSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export function startProxy({ listen = 0, upstream, match, path = '', drop = 1, log }) {
  const target = new URL(upstream);
  const stats = { seen: 0, matched: 0, dropped: 0 };
  let n = 0;
  const write = entry => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...entry });
    if (typeof log === 'function') log(line);
    else if (log) appendFileSync(log, line + '\n');
    else process.stdout.write(line + '\n');
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const id = ++n;
      stats.seen++;
      const matched =
        (!path || req.url.startsWith(path)) && !!match && body.toString('utf8').includes(match);
      if (matched) stats.matched++;
      const lose = matched && stats.dropped < drop;
      if (lose) stats.dropped++;

      const up = http.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port,
          method: req.method,
          path: req.url,
          headers: { ...req.headers, host: target.host },
        },
        upRes => {
          if (!lose) {
            res.writeHead(upRes.statusCode, upRes.headers);
            upRes.pipe(res);
            upRes.on('end', () =>
              write({ n: id, method: req.method, path: req.url, matched, lost: false, status: upRes.statusCode })
            );
            return;
          }
          // Read the upstream's whole answer first: the side effect is done
          // by the time the client loses the reply.
          let bytes = 0;
          upRes.on('data', c => (bytes += c.length));
          upRes.on('end', () => {
            write({ n: id, method: req.method, path: req.url, matched, lost: true, status: upRes.statusCode, bytes });
            req.socket.destroy();
          });
        }
      );
      up.on('error', err => {
        write({ n: id, method: req.method, path: req.url, matched, lost: false, error: err.message });
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
        res.end(`lost-reply-proxy: upstream ${upstream} failed: ${err.message}\n`);
      });
      up.end(body);
    });
  });

  return new Promise(resolve => {
    server.listen(listen, '127.0.0.1', () => resolve({ server, stats, port: server.address().port }));
  });
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!key || argv[i + 1] === undefined) throw new Error(`missing value for ${argv[i] ?? 'an option'}`);
    out[key] = argv[i + 1];
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let opts;
  try {
    opts = args(process.argv.slice(2));
    if (!opts.upstream || !opts.match) throw new Error('--upstream and --match are required');
  } catch (err) {
    console.error(`${err.message}\nusage: lost-reply-proxy.mjs --listen <port> --upstream <url> --match <body substring> [--path <prefix>] [--drop <n>] [--log <file>]`);
    process.exit(2);
  }
  const { port } = await startProxy({
    listen: Number(opts.listen ?? 0),
    upstream: opts.upstream,
    match: opts.match,
    path: opts.path ?? '',
    drop: Number(opts.drop ?? 1),
    log: opts.log,
  });
  console.error(`lost-reply-proxy on http://127.0.0.1:${port} -> ${opts.upstream}; losing ${opts.drop ?? 1} reply(ies) to requests matching ${JSON.stringify(opts.match)}`);
}
