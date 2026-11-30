// Loads the clipper extension into a throwaway Chromium and drives its popup
// against a stand-in for the NotesGraph app: opening the popup clips the
// page, the parent and project dropdowns fill from the app, a pick is filed,
// and the settings hide a dropdown. Exits 1 when a check fails.
//
// usage, from the repo root:
//   node tools/clipper-extension/e2e-popup.mjs
//
// The stand-in serves /clipper/import and speaks the app's side of the
// messages (see desktop/pages/import-clipper/index.tsx). Like the app, it
// closes its tab once the clip is in, so picks made after that go through a
// tab opened for them.
import assert from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');

const extDir = path.dirname(fileURLToPath(import.meta.url));

const APP_PAGE = `<!doctype html><title>stand-in app</title><script>
  const answered = new Set();
  window.addEventListener('message', async event => {
    const data = event.data || {};
    const port = event.ports[0];
    if (data.type === 'notesgraph-clipper:import') {
      const key = data.payload.pending ? 'pending' : 'full';
      if (answered.has(key)) return;
      answered.add(key);
      if (data.payload.pending) {
        // The app takes a moment to make the note.
        await new Promise(resolve => setTimeout(resolve, 1500));
        port.postMessage({
          type: 'notesgraph-clipper:import:created',
          workspace: { id: 'ws1', flavour: 'local' },
          docId: 'clip1',
        });
      } else {
        port.postMessage({ type: 'notesgraph-clipper:import:success' });
        setTimeout(() => window.close(), 300);
      }
    } else if (data.type === 'notesgraph-clipper:request') {
      const request = data.request;
      if (answered.has(request.id)) return;
      answered.add(request.id);
      if (request.action === 'targets') {
        port.postMessage({
          type: 'notesgraph-clipper:answer',
          ok: true,
          targets: {
            parents: [
              { id: 'p1', title: 'Reading list' },
              { id: 'p2', title: 'Security notes' },
              { id: 'p3', title: 'Recipes' },
            ],
            projects: [
              { id: 'pr1', name: 'Alpha' },
              { id: 'pr2', name: 'Beta' },
            ],
          },
        });
      } else {
        await fetch('/filed', { method: 'POST', body: JSON.stringify(request) });
        port.postMessage({ type: 'notesgraph-clipper:answer', ok: true });
      }
    }
  });
</script>`;

const filed = [];
const server = createServer((req, res) => {
  if (req.url === '/filed') {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      filed.push(JSON.parse(body));
      res.end('ok');
    });
    return;
  }
  res.setHeader('content-type', 'text/html');
  if (req.url.startsWith('/clipper/import')) {
    res.end(APP_PAGE);
  } else {
    res.end(
      `<!doctype html><title>An article</title><article><h1>An article</h1><p>${'word '.repeat(80)}</p></article>`
    );
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const context = await chromium.launchPersistentContext(
  mkdtempSync(path.join(tmpdir(), 'clip-popup-e2e-')),
  {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
    ],
  }
);

let failed = false;
const swLogs = [];
try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  sw.on('console', m => swLogs.push(`${m.type()}: ${m.text()}`.slice(0, 400)));
  const extensionId = new URL(sw.url()).host;
  await sw.evaluate(
    appBaseUrl => chrome.storage.sync.set({ appBaseUrl }),
    base
  );

  const article = await context.newPage();
  await article.goto(`${base}/article`);
  const tabId = await sw.evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    return tab.id;
  }, `${base}/article`);
  const popupUrl = `chrome-extension://${extensionId}/popup.html?tabId=${tabId}`;
  const lastFiling = () => filed.at(-1) && filed.at(-1).filing;
  const saved = popup =>
    popup.locator('#filing', { hasText: 'Saved.' }).waitFor({ timeout: 45000 });

  // 1. Opening the popup clips the page: no button to press.
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  await popup
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  console.log('PASS opening the popup clipped the page');

  // 2. The dropdowns list what the app offered.
  assert.deepStrictEqual(
    await popup.locator('#project option').allTextContents(),
    ['No project', 'Alpha', 'Beta']
  );
  await popup.locator('#parent').click();
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['No parent', 'Reading list', 'Security notes', 'Recipes']
  );
  await shot(popup, 'parent-list-open');
  console.log('PASS the dropdowns list the notes and projects');

  // 3. Search for a parent and pick it. The clip's tab has closed by now.
  await popup.locator('#parent').fill('sec');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Security notes']
  );
  await popup.locator('#parent').press('Enter');
  await saved(popup);
  assert.deepStrictEqual(lastFiling(), { parentId: 'p2' });
  assert.strictEqual(filed.at(-1).docId, 'clip1');
  assert.deepStrictEqual(filed.at(-1).workspace, {
    id: 'ws1',
    flavour: 'local',
  });
  assert.strictEqual(
    await popup.locator('#parent').inputValue(),
    'Security notes'
  );
  console.log('PASS a parent picked after the clip is filed');

  // 4. Pick a project.
  await popup.locator('#project').selectOption('pr2');
  await expectFiled(2);
  assert.deepStrictEqual(lastFiling(), { projectId: 'pr2' });
  await saved(popup);
  await shot(popup, 'filed');
  console.log('PASS a project is filed');

  // 5. Another parent replaces the first; "No parent" takes it out.
  await popup.locator('#parent').click();
  await popup.locator('#parent-options li', { hasText: 'Recipes' }).click();
  await expectFiled(3);
  assert.deepStrictEqual(lastFiling(), {
    parentId: 'p3',
    previousParentId: 'p2',
  });
  await popup.locator('#parent').click();
  await popup.locator('#parent-options li', { hasText: 'No parent' }).click();
  await expectFiled(4);
  assert.deepStrictEqual(lastFiling(), {
    parentId: '',
    previousParentId: 'p3',
  });
  console.log('PASS changing and clearing the parent');
  await popup.close();

  // 6. A pick made before the note exists (from the lists the last clip
  //    left) is filed once it does, in the clip's own tab.
  const early = await context.newPage();
  await early.goto(popupUrl);
  await early.locator('#project:not([disabled])').waitFor();
  assert.match(
    await early.locator('#status').textContent(),
    /Creating the note/
  );
  await early.locator('#project').selectOption('pr1');
  await early
    .locator('#filing', { hasText: 'Will be set once the note is made.' })
    .waitFor();
  await expectFiled(5);
  assert.deepStrictEqual(lastFiling(), { projectId: 'pr1' });
  await saved(early);
  console.log('PASS a pick made before the note exists is filed');
  await early
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  await early.close();

  // 7. The settings hide a dropdown.
  await sw.evaluate(() =>
    chrome.storage.sync.set({ showProjectPicker: false })
  );
  const hidden = await context.newPage();
  await hidden.goto(popupUrl);
  await hidden.locator('#parent-field').waitFor({ state: 'visible' });
  assert.strictEqual(await hidden.locator('#project-field').isVisible(), false);
  await sw.evaluate(() =>
    chrome.storage.sync.set({
      showParentPicker: false,
      showProjectPicker: true,
    })
  );
  await hidden.reload();
  await hidden.locator('#project-field').waitFor({ state: 'visible' });
  assert.strictEqual(await hidden.locator('#parent-field').isVisible(), false);
  console.log('PASS the settings hide each dropdown');
} catch (err) {
  failed = true;
  console.error('FAIL', err);
  // What the worker had when it failed.
  const [sw] = context.serviceWorkers();
  const clip = await sw
    .evaluate(() => chrome.storage.session.get('clip'))
    .catch(e => String(e));
  console.error('stored clip:', JSON.stringify(clip, null, 1));
  console.error('worker console:', JSON.stringify(swLogs, null, 1));
  for (const page of context.pages()) {
    console.error('open tab:', page.url());
  }
} finally {
  await context.close();
  server.close();
}
process.exit(failed ? 1 : 0);

// CLIP_E2E_SHOTS=<dir> saves pictures of the popup there, at its own width.
async function shot(page, name) {
  if (!process.env.CLIP_E2E_SHOTS) return;
  await page.setViewportSize({ width: 300, height: 420 });
  await page.screenshot({
    path: path.join(process.env.CLIP_E2E_SHOTS, `${name}.png`),
  });
}

async function expectFiled(count) {
  const deadline = Date.now() + 45000;
  while (filed.length < count && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.strictEqual(filed.length, count, `filings received`);
}
