#!/usr/bin/env node
// Click an element of the app page with real mouse events
// (Input.dispatchMouseEvent), as a person would. An element.click() run
// through cdp-eval.mjs has no user gesture and leaves the page unfocused, so
// the browser refuses what the app does next with the clipboard. Used by
// scripts/explore-app.sh `click`.
//
//   CDP_WS=ws://... CDP_MATCH=localhost:8090 \
//     node scripts/lib/cdp-click.mjs '<css selector>' ['<text it starts with>']
//
// Clicks the first visible match. Exits 1, clicking nothing, when there is no
// match, or the match is disabled or covered by another element.

import { connect, attachPage, die } from './cdp.mjs';

const [selector, text = ''] = process.argv.slice(2);
if (!selector) {
  console.error("usage: cdp-click.mjs '<css selector>' ['<text it starts with>']");
  process.exit(2);
}

// Runs in the page: the point to click, or why there is none.
function locate(selector, text) {
  const el = [...document.querySelectorAll(selector)].find(
    e => e.textContent.trim().startsWith(text) && e.getClientRects().length > 0
  );
  if (!el) return { error: 'nothing visible matches' };
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { error: 'disabled:' };
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  let top = document.elementFromPoint(x, y);
  while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) {
    top = top.shadowRoot.elementFromPoint(x, y);
  }
  for (let n = top; n; n = n.parentNode ?? n.host) if (n === el) return { x, y };
  return { error: `covered by ${top ? top.outerHTML.slice(0, 120) : 'nothing (off screen)'}:` };
}

const wanted = selector + (text ? ` with text "${text}"` : '');
let cdp;
try {
  cdp = await connect();
  const { sessionId } = await attachPage(cdp);
  const res = await cdp.send(
    'Runtime.evaluate',
    {
      expression: `(${locate})(${JSON.stringify(selector)}, ${JSON.stringify(text)})`,
      returnByValue: true,
    },
    sessionId
  );
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
  }
  const { x, y, error } = res.result.value;
  if (error) throw new Error(`not clicked, ${error} ${wanted}`);
  const mouse = (type, more) => cdp.send('Input.dispatchMouseEvent', { type, x, y, ...more }, sessionId);
  await mouse('mouseMoved');
  await mouse('mousePressed', { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { button: 'left', clickCount: 1 });
  console.log(`clicked ${wanted} at ${Math.round(x)},${Math.round(y)}`);
  cdp.close();
  process.exit(0);
} catch (err) {
  if (cdp) cdp.close();
  die(err.message);
}
