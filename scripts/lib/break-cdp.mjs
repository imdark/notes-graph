#!/usr/bin/env node
// Tabs and network faults for scripts/break-app.sh, over the same CDP client
// as verify-app.sh (cdp.mjs; CDP_WS and CDP_MATCH as there).
//
//   node scripts/lib/break-cdp.mjs tabs                 # JSON: this server's pages [{targetId, url}]
//   node scripts/lib/break-cdp.mjs open <url>           # a new tab; prints its targetId
//   node scripts/lib/break-cdp.mjs front <targetId>     # bring it to the front: a hidden tab gets no frames
//   node scripts/lib/break-cdp.mjs close <targetId>     # close it the way a closed window goes
//   node scripts/lib/break-cdp.mjs crash <targetId>     # crash its renderer: nothing on the page runs
//   node scripts/lib/break-cdp.mjs net offline|slow <ready-file>
//
// `net` holds the condition until it gets SIGTERM, then lifts it and exits:
// Chrome drops a session's network emulation when the session detaches, so a
// command that set it and exited would undo itself. It covers every page,
// shared worker and service worker whose URL holds CDP_MATCH, and ones that
// appear later. Each target it reaches, or fails to reach, is one JSON line in
// <ready-file>. A dedicated worker takes no conditions of its own in current
// Chrome ("Not supported"): it is cut off with its page, and noted as
// "inherited" (checked 2026-12-21, Chrome 159). Going offline also closes the
// open WebSockets, noted as "closed".

import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { attachPage, connect, die } from './cdp.mjs';

export const CONDITIONS = {
  offline: { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  // About a bad mobile link: 2 s round trips, 50 kbit/s each way.
  slow: { offline: false, latency: 2000, downloadThroughput: 6250, uploadThroughput: 6250 },
  online: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
};

// Chrome drops the navigator.onLine override whenever any session detaches, so
// after each eval, type or shot the page would read "online" while still cut
// off. Hold onLine false in the page itself until the fault is lifted. The
// stray "online" event still fires; a listener that reads onLine sees false.
export const PIN_OFFLINE = `Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }), 1`;
export const UNPIN_OFFLINE = `delete navigator.onLine, window.dispatchEvent(new Event('online')), 1`;

// Chrome refuses new WebSockets while offline is emulated but leaves the open
// ones running, and the sync gateway goes over one. Close them from inside.
// The dev server's own live-reload socket (/ws) stays.
export const CLOSE_SOCKETS = `function () {
  const open = this.filter(w => w.readyState <= 1 && new URL(w.url).pathname !== '/ws');
  open.forEach(w => w.close());
  return open.map(w => w.url.split('?')[0]);
}`;

async function closeSockets(cdp, sessionId) {
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'WebSocket.prototype' }, sessionId);
  const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId }, sessionId);
  const closed = await cdp.send(
    'Runtime.callFunctionOn',
    { objectId: objects.objectId, functionDeclaration: CLOSE_SOCKETS, returnByValue: true },
    sessionId
  );
  return closed.result.value;
}

const TYPES = ['page', 'shared_worker', 'service_worker', 'worker'];

// Whether `net` should attach to a browser-level target.
export const shouldAttach = (t, match) => TYPES.includes(t.type) && !!match && (t.url || '').includes(match);

export const pagesOf = (targetInfos, match) =>
  targetInfos
    .filter(t => t.type === 'page' && (!match || (t.url || '').includes(match)))
    .map(t => ({ targetId: t.targetId, url: t.url }));

// Activating a tab also raises Chrome's window, which then takes whatever the
// person at the machine is typing: only do it for a tab that is hidden.
export async function bringToFront(cdp, targetId, match) {
  const { sessionId } = await attachPage(cdp, match, targetId);
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId);
  if (result?.value === 'visible') return false;
  await cdp.send('Target.activateTarget', { targetId });
  return true;
}

// Puts every target on this server under the mode's conditions and returns
// the function that lifts them.
export async function holdNet(cdp, mode, ready, match) {
  const conditions = CONDITIONS[mode];
  if (!conditions || mode === 'online') throw new Error(`net takes offline or slow, not ${mode}`);
  const seen = new Set();
  const applied = [];
  const pinned = [];
  const pending = new Set();
  writeFileSync(ready, '');
  const note = entry => appendFileSync(ready, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');

  const cutSockets = async (sessionId, t) => {
    if (!conditions.offline) return;
    try {
      const closed = await closeSockets(cdp, sessionId);
      if (closed.length) note({ closed, type: t.type, url: t.url });
    } catch (err) {
      note({ failed: 'closing sockets', type: t.type, url: t.url, error: err.message });
    }
  };

  const apply = async (sessionId, t, via) => {
    try {
      await cdp.send('Network.enable', {}, sessionId);
      await cdp.send('Network.emulateNetworkConditions', conditions, sessionId);
      applied.push(sessionId);
      if (t.type === 'page' && conditions.offline) {
        await cdp.send('Runtime.evaluate', { expression: PIN_OFFLINE }, sessionId);
        pinned.push(sessionId);
      }
      note({ applied: mode, type: t.type, url: t.url, via });
    } catch (err) {
      if (t.type === 'worker' && err.message === 'Not supported') note({ inherited: mode, type: t.type, url: t.url, via });
      else note({ failed: mode, type: t.type, url: t.url, via, error: err.message });
    }
    await cutSockets(sessionId, t);
  };

  const attach = async t => {
    if (!shouldAttach(t, match) || seen.has(t.targetId)) return;
    seen.add(t.targetId);
    try {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      await apply(sessionId, t, 'browser');
      if (t.type === 'page') {
        await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
      }
    } catch (err) {
      note({ failed: mode, type: t.type, url: t.url, via: 'browser', error: err.message });
    }
  };

  // Dedicated workers arrive as children of a page session.
  cdp.on('Target.attachedToTarget', async (params, parentSession) => {
    if (!parentSession || seen.has(params.targetInfo.targetId)) return;
    seen.add(params.targetInfo.targetId);
    await apply(params.sessionId, params.targetInfo, 'page');
    if (params.waitingForDebugger) await cdp.send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
  });
  // Discovery reports the open targets as created, so attaching starts here;
  // "ready" waits for every one begun, not only those of the loop below.
  const track = t => {
    const p = attach(t).finally(() => pending.delete(p));
    pending.add(p);
    return p;
  };
  cdp.on('Target.targetCreated', ({ targetInfo }) => track(targetInfo));
  cdp.on('Target.targetInfoChanged', ({ targetInfo }) => track(targetInfo));
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  const { targetInfos } = await cdp.send('Target.getTargets');
  for (const t of targetInfos) await track(t);
  while (pending.size) await Promise.all(pending);
  note({ ready: mode, targets: applied.length });

  return async () => {
    for (const sessionId of applied) {
      await cdp.send('Network.emulateNetworkConditions', CONDITIONS.online, sessionId).catch(() => {});
    }
    for (const sessionId of pinned) {
      await cdp.send('Runtime.evaluate', { expression: UNPIN_OFFLINE }, sessionId).catch(() => {});
    }
    note({ lifted: mode, targets: applied.length });
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, arg, arg2] = process.argv.slice(2);
  const match = process.env.CDP_MATCH || '';
  let cdp;
  try {
    cdp = await connect();
    switch (cmd) {
      case 'tabs': {
        const { targetInfos } = await cdp.send('Target.getTargets');
        console.log(JSON.stringify(pagesOf(targetInfos, match)));
        break;
      }
      case 'open': {
        if (!arg) die('open needs a URL');
        const { targetId } = await cdp.send('Target.createTarget', { url: arg });
        console.log(targetId);
        break;
      }
      case 'front':
        if (!arg) die('front needs a targetId');
        console.log((await bringToFront(cdp, arg, match)) ? `front ${arg}` : `already in front ${arg}`);
        break;
      case 'close':
        if (!arg) die('close needs a targetId');
        await cdp.send('Target.closeTarget', { targetId: arg });
        console.log(`closed ${arg}`);
        break;
      case 'crash': {
        if (!arg) die('crash needs a targetId');
        const { sessionId } = await attachPage(cdp, match, arg);
        // Page.crash never answers: the renderer is gone before it can.
        cdp.send('Page.crash', {}, sessionId).catch(() => {});
        await new Promise(r => setTimeout(r, 500));
        console.log(`crashed ${arg}`);
        break;
      }
      case 'net': {
        if (!arg2) die('net needs a mode and a ready file');
        const lift = await holdNet(cdp, arg, arg2, match);
        const stop = async () => {
          await lift();
          cdp.close();
          process.exit(0);
        };
        process.on('SIGTERM', stop);
        process.on('SIGINT', stop);
        await new Promise(() => {});
        break;
      }
      default:
        die('usage: break-cdp.mjs tabs | open <url> | front <id> | close <id> | crash <id> | net offline|slow <ready-file>');
    }
    cdp.close();
    process.exit(0);
  } catch (err) {
    if (cdp) cdp.close();
    die(err.message);
  }
}
