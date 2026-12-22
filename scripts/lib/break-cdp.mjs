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
// shared worker and service worker whose URL holds CDP_MATCH, the dedicated
// workers those pages start, and ones that appear later. Each target it
// reaches, or fails to reach, is one JSON line in <ready-file>.

import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { attachPage, connect, die } from './cdp.mjs';

export const CONDITIONS = {
  offline: { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  // About a bad mobile link: 2 s round trips, 50 kbit/s each way.
  slow: { offline: false, latency: 2000, downloadThroughput: 6250, uploadThroughput: 6250 },
  online: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
};

const TYPES = ['page', 'shared_worker', 'service_worker', 'worker'];

// Whether `net` should attach to a browser-level target.
export const shouldAttach = (t, match) => TYPES.includes(t.type) && !!match && (t.url || '').includes(match);

export const pagesOf = (targetInfos, match) =>
  targetInfos
    .filter(t => t.type === 'page' && (!match || (t.url || '').includes(match)))
    .map(t => ({ targetId: t.targetId, url: t.url }));

// Puts every target on this server under the mode's conditions and returns
// the function that lifts them.
export async function holdNet(cdp, mode, ready, match) {
  const conditions = CONDITIONS[mode];
  if (!conditions || mode === 'online') throw new Error(`net takes offline or slow, not ${mode}`);
  const seen = new Set();
  const applied = [];
  writeFileSync(ready, '');
  const note = entry => appendFileSync(ready, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');

  const apply = async (sessionId, t, via) => {
    try {
      await cdp.send('Network.enable', {}, sessionId);
      await cdp.send('Network.emulateNetworkConditions', conditions, sessionId);
      applied.push(sessionId);
      note({ applied: mode, type: t.type, url: t.url, via });
    } catch (err) {
      note({ failed: mode, type: t.type, url: t.url, via, error: err.message });
    }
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
    if (!parentSession) return;
    await apply(params.sessionId, params.targetInfo, 'page');
    if (params.waitingForDebugger) await cdp.send('Runtime.runIfWaitingForDebugger', {}, params.sessionId).catch(() => {});
  });
  cdp.on('Target.targetCreated', ({ targetInfo }) => attach(targetInfo));
  cdp.on('Target.targetInfoChanged', ({ targetInfo }) => attach(targetInfo));
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  const { targetInfos } = await cdp.send('Target.getTargets');
  for (const t of targetInfos) await attach(t);
  note({ ready: mode, targets: applied.length });

  return async () => {
    for (const sessionId of applied) {
      await cdp.send('Network.emulateNetworkConditions', CONDITIONS.online, sessionId).catch(() => {});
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
        await cdp.send('Target.activateTarget', { targetId: arg });
        console.log(`front ${arg}`);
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
