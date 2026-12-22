// node --test scripts/lib/break-cdp.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { CONDITIONS, holdNet, pagesOf, shouldAttach } from './break-cdp.mjs';
import { attachPage } from './cdp.mjs';

const ours = 'localhost:8090';

// A CDP client that answers from a fixed target list and records every call.
function fakeCdp(targets, { failEnable = [] } = {}) {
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
