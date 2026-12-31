// Loads the clipper extension into a throwaway Chromium and drives its popup
// against a stand-in for the NotesGraph app: opening the popup clips the
// page, the parent dropdown fills from the app, a pick is filed and the
// popup names the parent's project, and the settings hide the dropdown.
// Exits 1 when a check fails.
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
  // The project each parent is in; the clip joins its parent's.
  const PROJECT_OF = {
    p2: { id: 'pr1', name: 'Alpha' },
    p3: { id: 'pr2', name: 'Beta' },
  };
  window.addEventListener('message', async event => {
    const data = event.data || {};
    const port = event.ports[0];
    if (data.type === 'notesgraph-clipper:import') {
      const key = data.payload.pending ? 'pending' : 'full';
      if (answered.has(key)) return;
      answered.add(key);
      if (data.payload.pending) {
        // The app takes a moment to make the note, or finds an earlier one.
        await new Promise(resolve => setTimeout(resolve, 1500));
        const made = await fetch('/pending', {
          method: 'POST',
          body: JSON.stringify({
            url: data.payload.sourceUrl,
            reuseExisting: data.payload.reuseExisting,
          }),
        }).then(res => res.json());
        port.postMessage({
          type: 'notesgraph-clipper:import:created',
          workspace: { id: 'ws1', flavour: 'local' },
          ...made,
        });
      } else {
        await fetch('/full', {
          method: 'POST',
          body: JSON.stringify({ markdown: data.payload.contentMarkdown }),
        });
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
        const made = request.filing.newParentTitle ? 'made1' : undefined;
        const parent = made || request.filing.parentId;
        port.postMessage({
          type: 'notesgraph-clipper:answer',
          ok: true,
          parentId: made,
          project: PROJECT_OF[parent] || null,
        });
      }
    }
  });
</script>`;

const filed = [];
// Notes made, one per clip; and the page's content each time it was sent.
let notesMade = 0;
let fullClips = 0;
let lastMarkdown = '';
// A cloud clip: what the page reader was sent, and the note's content.
let readerAsked;
let apiFilled;
// What the clipper asked the server's YouTube routes for.
const captionsAsked = [];
// Off at first, so the steps that clip the same page again each make a note.
let rememberClips = false;
const clippedNotes = new Map();
const server = createServer((req, res) => {
  // The server's YouTube routes: captions come, the video's download doesn't.
  if (req.url === '/clip/captions') {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      captionsAsked.push(JSON.parse(body));
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          videoId: 'Q0jqfKUnQQk',
          title: 'A talk',
          segments: [
            { start: 0, text: 'Hello and welcome.' },
            { start: 75, text: 'That is all.' },
          ],
        })
      );
    });
    return;
  }
  // The page reader and the clipper API, for a clip into a cloud workspace.
  if (req.url === '/clip/read' || req.url.startsWith('/api/clipper/')) {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      let answer = { targets: { parents: [], projects: [] } };
      if (req.url === '/clip/read') {
        readerAsked = JSON.parse(body);
        const markdown = '## From the reader';
        answer = {
          results: [{ markdown, isArticle: true, truncated: false }],
        };
      } else if (req.method === 'POST') {
        answer = { docId: 'api1', existing: false };
      } else if (req.method === 'PUT') {
        apiFilled = JSON.parse(body);
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(answer));
    });
    return;
  }
  if (req.url.startsWith('/clip/')) {
    res.statusCode = 404;
    res.end('{}');
    return;
  }
  if (['/filed', '/pending', '/full'].includes(req.url)) {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      const data = JSON.parse(body);
      if (req.url === '/filed') {
        filed.push(data);
        res.end('ok');
      } else if (req.url === '/full') {
        fullClips++;
        lastMarkdown = data.markdown || '';
        res.end('ok');
      } else {
        const earlier = clippedNotes.get(data.url);
        if (rememberClips && data.reuseExisting && earlier) {
          res.end(JSON.stringify({ docId: earlier, existing: true }));
          return;
        }
        const docId = `clip${++notesMade}`;
        clippedNotes.set(data.url, docId);
        res.end(JSON.stringify({ docId }));
      }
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
  const saved = (popup, text = 'Saved.') =>
    popup.locator('#filing', { hasText: text }).waitFor({ timeout: 45000 });

  // 1. Opening the popup clips the page: no button to press.
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  await popup
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  console.log('PASS opening the popup clipped the page');

  // 1b. It links to the note.
  assert.strictEqual(
    await popup.locator('#open-note').getAttribute('href'),
    `${base}/workspace/ws1/clip1`
  );
  assert.ok(await popup.locator('#open-note').isVisible());
  console.log('PASS the popup links to the clipped note');

  // 2. The parent dropdown lists what the app offered; there is no project
  //    dropdown, as the project follows the parent.
  assert.strictEqual(await popup.locator('#project').count(), 0);
  await popup.locator('#parent').click();
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['No parent (Inbox)', 'Reading list', 'Security notes', 'Recipes']
  );
  await shot(popup, 'parent-list-open');
  console.log('PASS the dropdown lists the notes');

  // 3. Search for a parent and pick it. The clip's tab has closed by now.
  //    The clip joins the parent's project, and the popup says which.
  await popup.locator('#parent').fill('sec');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Security notes', 'Create “sec”']
  );
  await popup.locator('#parent').press('Enter');
  await saved(popup, 'Saved, in the Alpha project.');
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
  await shot(popup, 'filed');
  console.log('PASS a parent picked after the clip is filed, in its project');

  // 4. Another parent replaces the first and its project; "No parent" takes
  //    the clip out to the Inbox.
  await popup.locator('#parent').click();
  await popup.locator('#parent-options li', { hasText: 'Recipes' }).click();
  await expectFiled(2);
  assert.deepStrictEqual(lastFiling(), {
    parentId: 'p3',
    previousParentId: 'p2',
  });
  await saved(popup, 'Saved, in the Beta project.');
  await popup.locator('#parent').click();
  await popup.locator('#parent-options li', { hasText: 'No parent' }).click();
  await expectFiled(3);
  assert.deepStrictEqual(lastFiling(), {
    parentId: '',
    previousParentId: 'p3',
  });
  await saved(popup, 'Saved, in the Inbox.');
  assert.strictEqual(
    await popup.locator('#parent').getAttribute('placeholder'),
    'No parent (Inbox)'
  );
  await shot(popup, 'inbox');
  console.log('PASS changing and clearing the parent moves the project');

  // 4b. A name no note has offers to make that note, under the matches.
  await popup.locator('#parent').fill('rec');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Recipes', 'Create “rec”']
  );
  await popup.locator('#parent').fill('recipes');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Recipes']
  );
  await popup.locator('#parent').fill('Travel plans');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Create “Travel plans”']
  );
  await shot(popup, 'parent-create');
  await popup.locator('#parent').press('Enter');
  await expectFiled(4);
  assert.deepStrictEqual(lastFiling(), { newParentTitle: 'Travel plans' });
  await saved(popup);
  assert.strictEqual(
    await popup.locator('#parent').inputValue(),
    'Travel plans'
  );
  // The note the app made is in the list now, and is the clip's parent.
  await popup.locator('#parent').fill('travel plans');
  assert.deepStrictEqual(
    await popup.locator('#parent-options li').allTextContents(),
    ['Travel plans']
  );
  await popup.locator('#parent').press('Escape');
  await popup.locator('#parent').click();
  await popup.locator('#parent-options li', { hasText: 'Recipes' }).click();
  await expectFiled(5);
  assert.deepStrictEqual(lastFiling(), {
    parentId: 'p3',
    previousParentId: 'made1',
  });
  console.log('PASS a parent that did not exist is made');
  await popup.close();

  // 5. A pick made before the note exists (from the lists the last clip
  //    left) is filed once it does, in the clip's own tab.
  const early = await context.newPage();
  await early.goto(popupUrl);
  await early.locator('#parent:not([disabled])').waitFor();
  assert.match(
    await early.locator('#status').textContent(),
    /Creating the note/
  );
  await early.locator('#parent').click();
  await early.locator('#parent-options li', { hasText: 'Recipes' }).click();
  await early
    .locator('#filing', { hasText: 'Will be set once the note is made.' })
    .waitFor();
  await expectFiled(6);
  assert.deepStrictEqual(lastFiling(), { parentId: 'p3' });
  await saved(early, 'Saved, in the Beta project.');
  console.log('PASS a pick made before the note exists is filed');
  await early
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  await early.close();

  // 6. The settings hide the dropdown.
  await sw.evaluate(() => chrome.storage.sync.set({ showParentPicker: false }));
  const hidden = await context.newPage();
  await hidden.goto(popupUrl);
  await hidden
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  assert.strictEqual(await hidden.locator('#parent-field').isVisible(), false);
  console.log('PASS the settings hide the dropdown');
  await hidden.close();
  await sw.evaluate(() => chrome.storage.sync.set({ showParentPicker: true }));

  // 7. A page clipped before isn't clipped again: the popup links to the
  //    note it made, sends no content, and offers to clip it again.
  rememberClips = true;
  const lastNote = `clip${notesMade}`;
  const notesBefore = notesMade;
  const fullBefore = fullClips;
  const again = await context.newPage();
  await again.goto(popupUrl);
  await again
    .locator('#status', { hasText: 'You clipped this page before.' })
    .waitFor({ timeout: 30000 });
  assert.strictEqual(
    await again.locator('#open-note').getAttribute('href'),
    `${base}/workspace/ws1/${lastNote}`
  );
  assert.ok(await again.locator('#clip-again').isVisible());
  assert.strictEqual(await again.locator('#parent-field').isVisible(), false);
  await shot(again, 'clipped-before');
  // Its tab closes without the page's content being sent.
  const deadline = Date.now() + 10000;
  while (
    context.pages().some(p => p.url().includes('/clipper/import')) &&
    Date.now() < deadline
  ) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.strictEqual(
    context.pages().some(p => p.url().includes('/clipper/import')),
    false,
    'the app tab closed'
  );
  assert.strictEqual(notesMade, notesBefore, 'no new note');
  assert.strictEqual(fullClips, fullBefore, 'no content sent');
  console.log('PASS a page clipped before links to that note');

  // 8. "Clip again" makes a new note.
  await again.locator('#clip-again').click();
  await again
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 30000 });
  assert.strictEqual(notesMade, notesBefore + 1);
  assert.strictEqual(fullClips, fullBefore + 1);
  assert.strictEqual(
    await again.locator('#open-note').getAttribute('href'),
    `${base}/workspace/ws1/clip${notesMade}`
  );
  assert.ok(await again.locator('#parent-field').isVisible());
  assert.strictEqual(await again.locator('#clip-again').isVisible(), false);
  await shot(again, 'clipped-again');
  console.log('PASS clip again makes a new note');

  // 9. A YouTube video page has the transcript box, and an article doesn't.
  assert.strictEqual(
    await again.locator('#transcript-field').isVisible(),
    false
  );
  const watchUrl = 'https://www.youtube.com/watch?v=Q0jqfKUnQQk';
  await context.route('https://www.youtube.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>A talk - YouTube</title><h1>A talk</h1><p>${'word '.repeat(40)}</p>`,
    })
  );
  const watch = await context.newPage();
  await watch.goto(watchUrl);
  const watchTab = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.find(tab => (tab.url || '').includes('youtube.com/watch')).id;
  });
  const video = await context.newPage();
  await video.goto(
    `chrome-extension://${extensionId}/popup.html?tabId=${watchTab}`
  );
  await video
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 60000 });
  assert.ok(await video.locator('#transcript-field').isVisible());
  assert.strictEqual(await video.locator('#transcript').isChecked(), false);
  // Unticked: the server is not asked, the note has no transcript.
  assert.strictEqual(captionsAsked.length, 0);
  assert.doesNotMatch(lastMarkdown, /Transcript/i);
  console.log('PASS the transcript box shows on a YouTube page, off');

  // 10. Ticked after the note is made, it is for the next clip, and says so.
  await video.locator('#transcript').check();
  await video
    .locator('#transcript-hint', { hasText: 'next video' })
    .waitFor({ timeout: 5000 });
  await shot(video, 'transcript-ticked');
  await video.close();
  const video2 = await context.newPage();
  await video2.goto(
    `chrome-extension://${extensionId}/popup.html?tabId=${watchTab}`
  );
  await video2.locator('#clip-again').click();
  await video2
    .locator('#status', { hasText: 'Clipped to NotesGraph.' })
    .waitFor({ timeout: 60000 });
  assert.ok(await video2.locator('#transcript').isChecked(), 'remembered');
  assert.strictEqual(captionsAsked.length, 1);
  assert.strictEqual(captionsAsked[0].url, watchUrl);
  assert.match(
    lastMarkdown,
    /## Transcript\n\n\[0:00\] Hello and welcome\. That is all\.$/
  );
  console.log('PASS a ticked box puts the transcript in the note');

  // 11. Into a cloud workspace, an article's note holds what the server's
  //     reader found in the page as the browser shows it.
  await sw.evaluate(async id => {
    await chrome.storage.sync.set({ clipWorkspace: { id: 'ws1' } });
    // eslint-disable-next-line no-undef
    await clipActiveTab({ tabId: id, again: true });
  }, tabId);
  const sent = Date.now() + 30000;
  while (!apiFilled && Date.now() < sent) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.match(readerAsked.html, /<h1>An article<\/h1>/);
  assert.strictEqual(readerAsked.url, `${base}/article`);
  assert.match(apiFilled.markdown, /## From the reader$/);
  console.log('PASS a cloud clip keeps the article the reader found');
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
