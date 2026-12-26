// node --test scripts/lib/lost-reply-proxy.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

import { startProxy } from './lost-reply-proxy.mjs';

// An upstream that "creates a note" per POST and answers with its id.
function notesServer() {
  const notes = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      if (req.method === 'POST') notes.push(body);
      res.writeHead(200, { 'content-type': 'application/json', 'x-upstream-host': req.headers.host });
      res.end(JSON.stringify({ id: notes.length }));
    });
  });
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () => resolve({ server, notes, port: server.address().port }))
  );
}

function post(port, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path }, res => {
      let text = '';
      res.on('data', c => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('a matching request commits upstream, the client loses the reply, and a retry writes again', async t => {
  const up = await notesServer();
  const lines = [];
  const proxy = await startProxy({
    upstream: `http://127.0.0.1:${up.port}`,
    match: '"name":"create_document"',
    path: '/api/mcp',
    drop: 1,
    log: line => lines.push(JSON.parse(line)),
  });
  t.after(() => {
    proxy.server.close();
    up.server.close();
  });
  const call = JSON.stringify({ method: 'tools/call', params: { name: 'create_document', arguments: { title: 'brk-1' } } });

  await assert.rejects(post(proxy.port, '/api/mcp', call), /socket hang up|ECONNRESET/);
  assert.equal(up.notes.length, 1, 'the write reached the upstream before the reply was lost');

  const retry = await post(proxy.port, '/api/mcp', call);
  assert.equal(retry.status, 200);
  assert.equal(up.notes.length, 2, 'a blind retry writes a second time');
  assert.deepEqual(JSON.parse(retry.text), { id: 2 });

  assert.deepEqual(proxy.stats, { seen: 2, matched: 2, dropped: 1 });
  assert.deepEqual(
    lines.map(l => [l.n, l.matched, l.lost, l.status]),
    [
      [1, true, true, 200],
      [2, true, false, 200],
    ]
  );
});

test('requests that do not match pass through untouched, with the upstream host', async t => {
  const up = await notesServer();
  const proxy = await startProxy({
    upstream: `http://127.0.0.1:${up.port}`,
    match: 'create_document',
    path: '/api/mcp',
    log: () => {},
  });
  t.after(() => {
    proxy.server.close();
    up.server.close();
  });

  const other = await post(proxy.port, '/api/mcp', '{"name":"read_document"}');
  assert.equal(other.status, 200);
  assert.equal(other.headers['x-upstream-host'], `127.0.0.1:${up.port}`);
  const wrongPath = await post(proxy.port, '/graphql', '{"name":"create_document"}');
  assert.equal(wrongPath.status, 200, 'the path filter keeps other routes out');
  assert.deepEqual(proxy.stats, { seen: 2, matched: 0, dropped: 0 });
});

test('an upstream that refuses connections answers 502, not a hang', async t => {
  const closed = await notesServer();
  const port = closed.port;
  await new Promise(r => closed.server.close(r));
  const proxy = await startProxy({ upstream: `http://127.0.0.1:${port}`, match: 'x', log: () => {} });
  t.after(() => proxy.server.close());

  const res = await post(proxy.port, '/api/mcp', 'x');
  assert.equal(res.status, 502);
  assert.match(res.text, /ECONNREFUSED/);
});
