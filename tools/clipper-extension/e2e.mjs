// Loads the clipper extension into a throwaway Chromium, clips a page, and
// reports what reached the app's /clipper/import tab: each message's title,
// the start of its markdown, and its attachments (name, type, size).
//
// usage, from the repo root:
//   node tools/clipper-extension/e2e.mjs tools/clipper-extension <url-to-clip> [wait-seconds] [app-base-url]
//
// The browser is signed in to nothing. `app-base-url` is the extension's
// "NotesGraph app URL" setting; a local link-card sidecar works for it
// (http://localhost:8088): its /clipper/import is a 404 page, which still
// receives the clip, and its /clip/video/jobs downloads YouTube videos.
//
// CLIP_E2E_COOKIES=<Netscape cookie file> signs the browser in with those
// cookies first (youtube.com ones only), to test the signed-in YouTube path:
//   yt-dlp --cookies-from-browser chrome --cookies <file> --simulate <video url>
// That file holds live sessions for every site: keep it out of the repo and
// delete it afterwards.
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');

const [extDir, url, waitArg, appBase] = process.argv.slice(2);
const waitMs = Number(waitArg || 60) * 1000;
const profile = mkdtempSync(path.join(tmpdir(), 'clip-e2e-'));

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  args: [
    `--disable-extensions-except=${path.resolve(extDir)}`,
    `--load-extension=${path.resolve(extDir)}`,
    '--mute-audio',
  ],
});
if (process.env.CLIP_E2E_COOKIES) {
  const cookies = [];
  for (const line of readFileSync(process.env.CLIP_E2E_COOKIES, 'utf8').split(
    '\n'
  )) {
    const httpOnly = line.startsWith('#HttpOnly_');
    const fields = (httpOnly ? line.slice(10) : line).split('\t');
    if (fields.length !== 7 || fields[0].startsWith('#')) continue;
    const [domain, , cookiePath, secure, expires, name, value] = fields;
    if (!/(^|\.)youtube\.com$/.test(domain)) continue;
    cookies.push({
      name,
      value,
      domain,
      path: cookiePath,
      secure: secure === 'TRUE',
      httpOnly,
      expires: Number(expires) > 0 ? Number(expires) : -1,
    });
  }
  await context.addCookies(cookies);
  console.log(`signed in with ${cookies.length} youtube.com cookies`);
}
// Record every clipper message a page receives, before the app's own code.
await context.addInitScript(() => {
  window.__got = [];
  window.addEventListener('message', e => {
    if (e.data && e.data.type === 'notesgraph-clipper:import') {
      const p = e.data.payload || {};
      window.__got.push({
        at: Math.round(performance.now()),
        pending: !!p.pending,
        title: String(p.title || '').slice(0, 60),
        md: String(p.contentMarkdown || '').length,
        attachments: Object.entries(p.attachments || {}).map(([k, b]) => [
          k,
          b.type,
          b.size,
        ]),
        mdHead: String(p.contentMarkdown || '').slice(0, 300),
      });
    }
  });
});

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker');
const swLogs = [];
sw.on('console', m => swLogs.push(`${m.type()}: ${m.text()}`.slice(0, 400)));
if (appBase) {
  await sw.evaluate(
    appBaseUrl => chrome.storage.sync.set({ appBaseUrl }),
    appBase
  );
}

const page = await context.newPage();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(6000);
await page.bringToFront();

const started = Date.now();
const start = await sw.evaluate(async () => {
  try {
    // eslint-disable-next-line no-undef
    return await clipActiveTab();
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
});
console.log('start:', JSON.stringify(start));

let last = '';
while (Date.now() - started < waitMs) {
  await new Promise(r => setTimeout(r, 2000));
  const app = context.pages().find(p => p.url().includes('/clipper/import'));
  if (!app) continue;
  const got = await app.evaluate(() => window.__got || []).catch(() => null);
  const state = JSON.stringify(got);
  if (state !== last) {
    last = state;
    console.log(`t+${Math.round((Date.now() - started) / 1000)}s app tab got:`);
    for (const g of got || []) console.log('  ', JSON.stringify(g));
  }
  if (got && got.some(g => !g.pending)) break;
}
const badge = await sw
  .evaluate(async () => ({
    badge: await chrome.action.getBadgeText({}),
    title: await chrome.action.getTitle({}),
  }))
  .catch(e => ({ error: String(e) }));
console.log('badge:', JSON.stringify(badge));
console.log('worker console:', JSON.stringify(swLogs, null, 1));
console.log(`elapsed ${Math.round((Date.now() - started) / 1000)}s`);
await context.close();
