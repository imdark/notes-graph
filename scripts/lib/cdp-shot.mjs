#!/usr/bin/env node
// Capture a PNG screenshot of the app page (via CDP). Used by
// scripts/debug-local-web-dev.sh `shot` so the loop can grab a visual of the
// running app without the interactive chrome-devtools MCP.
//
//   CHROME_PROFILE=... CDP_MATCH=localhost:8080 \
//     node scripts/lib/cdp-shot.mjs <outfile.png> [navigate-url]
//
// If navigate-url is given, the page is navigated there and left to settle
// before capture. With SHOT_HTML=<file>, the page's HTML at the same moment
// is written there too. Exits non-zero on CDP errors. Discovery is endpoint-
// independent (see cdp.mjs).

import { writeFile } from 'node:fs/promises';
import { connect, attachPage, die } from './cdp.mjs';

// The page as the screenshot shows it: the doctype and the DOM, with open
// shadow roots written out as <template shadowrootmode="open"> (the editor's
// widgets render into them). Falls back to outerHTML where getHTML is missing.
const PAGE_HTML = `(() => {
  const roots = [];
  const walk = root => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
    }
  };
  walk(document);
  const el = document.documentElement;
  const open = el.cloneNode(false).outerHTML.replace(/<\\/html>$/, '');
  const html = typeof el.getHTML === 'function'
    ? open + el.getHTML({ serializableShadowRoots: true, shadowRoots: roots }) + '</html>'
    : el.outerHTML;
  const dt = document.doctype ? '<!DOCTYPE ' + document.doctype.name + '>\\n' : '';
  return dt + html;
})()`;

const outfile = process.argv[2];
const navigateUrl = process.argv[3];
if (!outfile) {
  console.error('usage: cdp-shot.mjs <outfile.png> [navigate-url]');
  process.exit(2);
}

let cdp;
try {
  cdp = await connect();
  const { sessionId } = await attachPage(cdp);
  await cdp.send('Page.enable', {}, sessionId);
  if (navigateUrl) {
    await cdp.send('Page.navigate', { url: navigateUrl }, sessionId);
    await new Promise(r => setTimeout(r, 2500));
  }
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  await writeFile(outfile, Buffer.from(data, 'base64'));
  console.log(`wrote ${outfile}`);
  if (process.env.SHOT_HTML) {
    const res = await cdp.send(
      'Runtime.evaluate',
      { expression: PAGE_HTML, returnByValue: true },
      sessionId
    );
    if (res.exceptionDetails) throw new Error(`reading the page HTML threw: ${res.exceptionDetails.text}`);
    await writeFile(process.env.SHOT_HTML, res.result.value);
    console.log(`wrote ${process.env.SHOT_HTML}`);
  }
  cdp.close();
  process.exit(0);
} catch (err) {
  if (cdp) cdp.close();
  die(err.message);
}
