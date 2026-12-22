// node --test scripts/lib/break-cdp.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { bringToFront, CLOSE_SOCKETS, CONDITIONS, holdNet, pagesOf, PIN_OFFLINE, shouldAttach, UNPIN_OFFLINE } from './break-cdp.mjs';
import { attachPage } from './cdp.mjs';

const ours = 'localhost:8090';

// A CDP client that answers from a fixed target list and records every call.
function fakeCdp(targets, { failEnable = [], sockets = {} } = {}) {
  const sent = [];
  const listeners = new Map();
  return {
    sent,
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(fn);
    },
    async emit(method, params, sessionId) {
      for (const fn of listeners.get(method) ?? []) await fn(params, sessionId);
    },
    async send(method, params = {}, sessionId) {
      sent.push([method, params, sessionId]);
      if (method === 'Target.getTargets') return { targetInfos: targets };
      if (method === 'Target.attachToTarget') return { sessionId: `s-${params.targetId}` };
      if (method === 'Network.enable' && failEnable.includes(sessionId)) {
        throw new Error("'Network.enable' wasn't found");
      }
      if (method === 'Runtime.evaluate') return { result: { objectId: `proto-${sessionId}` } };
      if (method === 'Runtime.queryObjects') return { objects: { objectId: `sockets-${sessionId}` } };
      if (method === 'Runtime.callFunctionOn') return { result: { value: sockets[sessionId] ?? [] } };
      return {};
    },
    close() {},
  };
}

const targets = [
  { targetId: 'p1', type: 'page', url: `http://${ours}/workspace/w/doc` },
  { targetId: 'p2', type: 'page', url: `http://${ours}/workspace/w/doc` },
  { targetId: 'other', type: 'page', url: 'http://localhost:8080/' },
  { targetId: 'shw', type: 'shared_worker', url: `http://${ours}/js/worker.js` },
  { targetId: 'sw', type: 'service_worker', url: `http://${ours}/sw.js` },
  { targetId: 'ext', type: 'background_page', url: `http://${ours}/x` },
];

test('CDP_TARGET drives one tab, and fails when it is gone or on another server', async () => {
  const cdp = fakeCdp(targets);
  const { sessionId, target } = await attachPage(cdp, ours, 'p2');
  assert.equal(target.targetId, 'p2');
  assert.equal(sessionId, 's-p2');
  await assert.rejects(attachPage(cdp, ours, 'closed-tab'), /tab closed-tab is gone/);
  await assert.rejects(attachPage(cdp, ours, 'other'), /tab other shows http:\/\/localhost:8080\/, not localhost:8090/);
  const first = await attachPage(cdp, ours, '');
  assert.equal(first.target.targetId, 'p1', 'without CDP_TARGET the first matching page wins, as before');
});

test('only pages and workers on this server are taken', () => {
  assert.deepEqual(
    targets.filter(t => shouldAttach(t, ours)).map(t => t.targetId),
    ['p1', 'p2', 'shw', 'sw']
  );
  assert.equal(shouldAttach(targets[0], ''), false, 'no match string, no attach');
  assert.deepEqual(pagesOf(targets, ours).map(p => p.targetId), ['p1', 'p2']);
});

test('net offline reaches pages, workers and later dedicated workers, notes what it missed, and lifts', async () => {
  const cdp = fakeCdp(targets, { failEnable: ['s-sw'] });
  const ready = join(mkdtempSync(join(tmpdir(), 'break-cdp-')), 'net.jsonl');
  const lift = await holdNet(cdp, 'offline', ready, ours);

  const emulated = () =>
    cdp.sent.filter(([m]) => m === 'Network.emulateNetworkConditions').map(([, p, s]) => [s, p.offline]);
  assert.deepEqual(emulated(), [
    ['s-p1', true],
    ['s-p2', true],
    ['s-shw', true],
  ]);
  assert.deepEqual(
    cdp.sent.filter(([m]) => m === 'Target.setAutoAttach').map(([, , s]) => s),
    ['s-p1', 's-p2'],
    'pages auto-attach their dedicated workers'
  );

  // A worker a page starts later, and one attach the browser reports itself.
  await cdp.emit('Target.attachedToTarget', { sessionId: 's-dw', targetInfo: { type: 'worker', url: 'blob:x' } }, 's-p1');
  await cdp.emit('Target.attachedToTarget', { sessionId: 's-p1', targetInfo: targets[0] }, undefined);
  // A tab opened while offline.
  await cdp.emit('Target.targetCreated', { targetInfo: { targetId: 'p3', type: 'page', url: `http://${ours}/` } });
  assert.deepEqual(emulated().slice(3), [
    ['s-dw', true],
    ['s-p3', true],
  ]);

  await lift();
  assert.deepEqual(
    emulated().slice(5),
    ['s-p1', 's-p2', 's-shw', 's-dw', 's-p3'].map(s => [s, false])
  );

  const lines = readFileSync(ready, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(
    lines.filter(l => l.failed).map(l => [l.type, l.error]),
    [['service_worker', "'Network.enable' wasn't found"]],
    'a target the fault did not reach is written down, not hidden'
  );
  assert.deepEqual(lines.find(l => l.ready), { t: lines.find(l => l.ready).t, ready: 'offline', targets: 3 });
  assert.equal(lines.at(-1).lifted, 'offline');
});

test('net refuses online and unknown modes; slow keeps the link up', async () => {
  await assert.rejects(holdNet(fakeCdp([]), 'online', '/dev/null', ours), /offline or slow, not online/);
  await assert.rejects(holdNet(fakeCdp([]), 'flaky', '/dev/null', ours), /offline or slow, not flaky/);
  assert.equal(CONDITIONS.slow.offline, false);
  assert.ok(CONDITIONS.slow.latency >= 1000);
});

test('ready is written after the targets discovery reports are cut off, not before', async () => {
  const cdp = fakeCdp(targets);
  const send = cdp.send.bind(cdp);
  cdp.send = async (method, params, sessionId) => {
    // Chrome reports the open targets as created before it answers.
    if (method === 'Target.setDiscoverTargets') for (const targetInfo of targets) void cdp.emit('Target.targetCreated', { targetInfo });
    if (method === 'Network.enable') await new Promise(r => setTimeout(r, 5));
    return send(method, params, sessionId);
  };
  const ready = join(mkdtempSync(join(tmpdir(), 'break-cdp-')), 'net.jsonl');
  await holdNet(cdp, 'offline', ready, ours);
  const lines = readFileSync(ready, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.at(-1).ready, 'offline');
  assert.equal(lines.at(-1).targets, 4);
});

test('a dedicated worker that takes no conditions is noted once, as cut off with its page', async () => {
  const cdp = fakeCdp(targets);
  const send = cdp.send.bind(cdp);
  cdp.send = async (method, params, sessionId) => {
    if (method === 'Network.enable' && sessionId === 's-dw') throw new Error('Not supported');
    return send(method, params, sessionId);
  };
  const ready = join(mkdtempSync(join(tmpdir(), 'break-cdp-')), 'net.jsonl');
  await holdNet(cdp, 'offline', ready, ours);
  const child = { sessionId: 's-dw', targetInfo: { targetId: 'dw', type: 'worker', url: `http://${ours}/w.js` } };
  await cdp.emit('Target.attachedToTarget', child, 's-p1');
  await cdp.emit('Target.targetCreated', { targetInfo: child.targetInfo });
  const lines = readFileSync(ready, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines.filter(l => l.inherited || l.failed).map(l => [l.inherited, l.type]), [['offline', 'worker']]);
});

test('offline holds navigator.onLine false on pages until it is lifted; slow leaves it alone', async () => {
  const pins = async mode => {
    const cdp = fakeCdp(targets);
    const lift = await holdNet(cdp, mode, join(mkdtempSync(join(tmpdir(), 'break-cdp-')), 'net.jsonl'), ours);
    await lift();
    return cdp.sent.filter(([m, p]) => m === 'Runtime.evaluate' && p.expression !== 'WebSocket.prototype').map(([, p, s]) => [s, p.expression]);
  };
  assert.deepEqual(await pins('offline'), [
    ['s-p1', PIN_OFFLINE],
    ['s-p2', PIN_OFFLINE],
    ['s-p1', UNPIN_OFFLINE],
    ['s-p2', UNPIN_OFFLINE],
  ]);
  assert.deepEqual(await pins('slow'), []);

  // The page's side: what an "online" listener reads, pinned and after.
  const window = new EventTarget();
  const navigator = Object.create({ onLine: true });
  const seen = [];
  window.addEventListener('online', () => seen.push(navigator.onLine));
  const run = code => new Function('window', 'navigator', `return (${code})`)(window, navigator);
  run(PIN_OFFLINE);
  window.dispatchEvent(new Event('online'));
  run(UNPIN_OFFLINE);
  assert.deepEqual(seen, [false, true], 'false on a stray event while cut off, true on the one that lifts it');
});

test('front raises a hidden tab, and leaves the window alone when the tab is showing', async () => {
  for (const [state, raised] of [['visible', []], ['hidden', ['p2']]]) {
    const cdp = fakeCdp(targets);
    const send = cdp.send.bind(cdp);
    cdp.send = async (method, params, sessionId) => {
      const answer = await send(method, params, sessionId);
      return method === 'Runtime.evaluate' ? { result: { value: state } } : answer;
    };
    await bringToFront(cdp, 'p2', ours);
    assert.deepEqual(cdp.sent.filter(([m]) => m === 'Target.activateTarget').map(([, p]) => p.targetId), raised, state);
  }
});

test('offline closes the WebSockets already open, in workers too, and says which; slow leaves them', async () => {
  const run = async mode => {
    const cdp = fakeCdp(targets, { sockets: { 's-shw': ['ws://localhost:8090/socket.io/'] } });
    const ready = join(mkdtempSync(join(tmpdir(), 'break-cdp-')), 'net.jsonl');
    await holdNet(cdp, mode, ready, ours);
    const lines = readFileSync(ready, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    return [cdp.sent.filter(([m]) => m === 'Runtime.callFunctionOn').map(([, , s]) => s), lines.filter(l => l.closed).map(l => [l.type, l.closed])];
  };
  assert.deepEqual(await run('offline'), [
    ['s-p1', 's-p2', 's-shw', 's-sw'],
    [['shared_worker', ['ws://localhost:8090/socket.io/']]],
  ]);
  assert.deepEqual(await run('slow'), [[], []]);

  // In the page: the app's open sockets close, the dev server's and dead ones don't.
  const socket = (url, readyState) => ({ url, readyState, close() { this.closed = true; } });
  const all = [
    socket('ws://localhost:8090/ws', 1),
    socket('ws://localhost:8090/socket.io/?EIO=4', 1),
    socket('ws://localhost:8090/socket.io/?EIO=4', 3),
  ];
  assert.deepEqual(new Function(`return (${CLOSE_SOCKETS})`)().call(all), ['ws://localhost:8090/socket.io/']);
  assert.deepEqual(all.map(w => !!w.closed), [false, true, false]);
});
