#!/usr/bin/env node
// Stay attached to the app page and append each console error, uncaught
// exception and browser error (a failed request, a CSP block) to a JSONL
// file, one entry per line. scripts/verify-app.sh starts it beside the debug
// Chrome; each `shot` saves the entries added since the previous shot.
//
//   CDP_WS=ws://... CDP_MATCH=localhost:8090 \
//     node scripts/lib/cdp-console-log.mjs <console.jsonl> [readyFile]
//
// On attach, Chrome replays what the current page already logged, so errors
// from the page's load are kept too. Exits when the page or Chrome goes.

import { appendFileSync, writeFileSync } from 'node:fs';
import { connect, attachPage, die } from './cdp.mjs';
import { consoleEntry } from './verify-evidence.mjs';

const [logFile, readyFile] = process.argv.slice(2);
if (!logFile) {
  console.error('usage: cdp-console-log.mjs <console.jsonl> [readyFile]');
  process.exit(2);
}

let cdp;
try {
  cdp = await connect();
  const { sessionId } = await attachPage(cdp);
  for (const method of ['Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Log.entryAdded']) {
    cdp.on(method, (params, from) => {
      if (from !== sessionId) return;
      const entry = consoleEntry(method, params);
      if (entry) appendFileSync(logFile, JSON.stringify(entry) + '\n');
    });
  }
  cdp.on('Target.detachedFromTarget', params => {
    if (params.sessionId === sessionId) process.exit(0);
  });
  cdp.ws.addEventListener('close', () => process.exit(0));
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);
  if (readyFile) writeFileSync(readyFile, String(process.pid));
} catch (err) {
  if (cdp) cdp.close();
  die(err.message);
}
