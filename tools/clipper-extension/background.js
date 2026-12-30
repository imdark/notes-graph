/**
 * NotesGraph Web Clipper — background service worker.
 *
 * A clip into a cloud workspace goes to the server's clipper API
 * (clip-api.js), with no NotesGraph tab: the note is made from the tab's
 * title and link at once, the page is read meanwhile, its images and videos
 * are uploaded as blobs and the note filled. Which workspace is the
 * `clipWorkspace` setting (options.js).
 *
 * The tab flow below is kept for what the API can't do: a local workspace,
 * which lives only in the app's own storage in this browser; no NotesGraph
 * session (the tab lets the user sign in); and no server to reach (the app
 * writes the note offline and syncs it later).
 *
 * Tab flow: open the NotesGraph app's /clipper/import receiver in a background tab
 * and hand it a pending ClipperInput (title + link) via window.postMessage, so
 * the note exists at once. Meanwhile inject the extractor into the active tab
 * (the user's authenticated session) and capture title/text/images (fetched IN
 * the page so cookies/referer are the user's), then send that as the full
 * ClipperInput, which the app writes into the same note and stores the
 * attachments as blobs (ImportClipperService.fillClippedDoc).
 *
 * The popup starts a clip when it opens and shows it from `clip` in
 * chrome.storage.session, which this worker keeps up to date. A parent note
 * picked there is sent to the app as a request (askApp), and the app puts
 * the note in that parent's project.
 */

/* global importScripts, youtubeVideoId, requestYoutubeVideo,
   requestYoutubeTranscript, transcriptMarkdown, listClipWorkspaces,
   createClipNote, clipTargets, fileClipNote, sendClipContent, readArticle,
   placeClipImages, placeArticleImages, readablePageHtml */
importScripts(
  'youtube-video.js',
  'youtube-transcript.js',
  'clip-api.js',
  // For placing images; its page readers only run in the page.
  'extract-clip.js'
);

/** What clip-api.js reaches the server with. */
const apiIo = {
  fetch: (url, init) => fetch(url, init),
  subtle: crypto.subtle,
};

const DEFAULT_APP_BASE = 'https://app.notesgraph.com';

// Every step that waits on the page gets a deadline, so a stalled image host
// or a page that never answers fails the clip with a reason instead of
// leaving the popup on "Clipping…" forever.
// Room for an X thread to be scrolled through (readXThread, 12 s at most)
// and its photos loaded.
const READ_PAGE_MS = 30_000;
const IMAGE_MS = 8_000;
const VIDEO_MS = 20_000;
// A whole video file can take a while on a slow connection.
const DOWNLOAD_MS = 120_000;
// The server downloads a YouTube video and joins its audio and picture
// before any of it comes back.
const YOUTUBE_MS = 10 * 60_000;
const YOUTUBE_POLL_MS = 3_000;
// Base64 makes it ~1.33x on its way to the app tab, and the workspace's file
// limit applies when it's stored, so stay well under both.
const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function getAppBase() {
  try {
    const { appBaseUrl } = await chrome.storage.sync.get('appBaseUrl');
    return (appBaseUrl || DEFAULT_APP_BASE).replace(/\/+$/, '');
  } catch {
    return DEFAULT_APP_BASE;
  }
}

/**
 * Runs IN the active page (isolated world, after extract-clip.js injected the
 * `extractClip` global). Fetches each image with the page's credentials and
 * returns it as a data URL so the bytes survive the hop to the app. Images
 * load at once, each given `imageMs`; one that is slower is left out.
 */
async function captureInPage(imageMs) {
  /* global extractClip, readXThread */
  // On an X post, the thread its author wrote round it (null elsewhere).
  const xThread =
    typeof readXThread === 'function'
      ? await readXThread().catch(() => null)
      : null;
  const clip = extractClip({ xThread });
  const toDataUrl = blob =>
    new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  const loadWith = async (url, credentials, signal) => {
    try {
      const res = await fetch(url, { credentials, signal });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size > 8_000_000) return null;
      return { url, mime: blob.type, dataUrl: await toDataUrl(blob) };
    } catch {
      return null; // refused, unreachable or too slow
    }
  };
  const load = async url => {
    // One deadline for both tries. It covers the body too, so a stream that
    // stalls midway ends.
    const signal = AbortSignal.timeout(imageMs);
    // With the page's cookies first, for images only the signed-in user may
    // see. An image host that allows any origin (`*`, as LinkedIn's does)
    // makes the browser refuse a request sent with cookies, so that one is
    // asked for again without them.
    return (
      (await loadWith(url, 'include', signal)) ||
      (signal.aborted ? null : await loadWith(url, 'omit', signal))
    );
  };
  const loaded = await Promise.all(
    clip.images.slice(0, clip.thread ? 24 : 12).map(load)
  );
  return { ...clip, imageData: loaded.filter(Boolean) };
}

/**
 * Runs IN the opened NotesGraph app tab: rebuild Blobs from the data URLs and
 * post the ClipperInput to the /clipper/import page (same-window postMessage,
 * which the app already listens for). The page's listener only exists once its
 * lazily loaded route has run, well after the tab says it's complete, so this
 * keeps sending until the import reports success or 20s pass. The page keeps
 * the first copy it gets; later ones only replace the port it answers on.
 */
function deliverToApp(payload) {
  const decode = b64 => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  };
  const attachments = {};
  for (const [key, dataUrl] of Object.entries(payload.attachmentsData || {})) {
    const comma = dataUrl.indexOf(',');
    const header = dataUrl.slice(0, comma);
    const mime =
      (header.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
    attachments[key] = new Blob([decode(dataUrl.slice(comma + 1))], {
      type: mime,
    });
  }
  // Large attachments arrived earlier in pieces (stashAttachmentPart).
  const stash = globalThis.__ngClipParts || {};
  for (const key of payload.partedKeys || []) {
    const entry = stash[key];
    if (!entry) continue;
    attachments[key] = new Blob(entry.parts.map(decode), { type: entry.mime });
    delete stash[key];
  }
  const clipperInput = {
    title: payload.title,
    contentMarkdown: payload.contentMarkdown,
    contentHtml: payload.contentHtml || '',
    sourceUrl: payload.sourceUrl,
    videoEmbeds: payload.videoEmbeds || [],
    attachments,
    workspace: payload.workspace,
    pending: !!payload.pending,
    reuseExisting: !!payload.reuseExisting,
  };
  // Resolves with the page's answer (for a pending clip, the note it made),
  // or false if it hasn't answered in 20s.
  return new Promise(resolve => {
    let done = false;
    const started = Date.now();
    const send = () => {
      if (done) return;
      if (Date.now() - started > 20_000) {
        resolve(false);
        return;
      }
      // A port can be transferred only once, so each send gets its own.
      const channel = new MessageChannel();
      channel.port1.onmessage = event => {
        done = true;
        resolve(event.data || true);
      };
      window.postMessage(
        { type: 'notesgraph-clipper:import', payload: clipperInput },
        '*',
        [channel.port2]
      );
      setTimeout(send, 500);
    };
    send();
  });
}

/**
 * Assemble any MSE video captured by mse-hook.js. The hook records per-frame in
 * the MAIN world, so query every frame and take the largest result.
 */
async function assembleCapturedVideo(tabId) {
  try {
    // Past the deadline the clip goes ahead without the video.
    const frames = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        world: 'MAIN',
        func: async () =>
          typeof window.__ngAssembleCapturedVideo === 'function'
            ? await window.__ngAssembleCapturedVideo()
            : null,
      }),
      VIDEO_MS,
      'video capture timed out'
    );
    let best = null;
    for (const f of frames) {
      const r = f && f.result;
      if (r && r.dataUrl && (!best || r.dataUrl.length > best.dataUrl.length)) {
        best = r;
      }
    }
    return best;
  } catch {
    return null;
  }
}

/**
 * Read a response body into bytes, giving up past `maxBytes` (a size the
 * server announced, or the bytes read so far). Null when it isn't a video.
 */
async function readVideoBody(res, maxBytes) {
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (type && !/^video\/|^application\/octet-stream$/i.test(type)) return null;
  // A piece of a stream (video/iso.segment), not a file that plays.
  if (/segment/i.test(type)) return null;
  const announced = Number(res.headers.get('content-length') || 0);
  if (announced > maxBytes) return null;
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  if (total === 0) return null;
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.length;
  }
  // The same, by its first box, when the server calls it video/mp4.
  const box = String.fromCharCode(...bytes.subarray(4, 8));
  if (box === 'styp' || box === 'moof' || box === 'sidx') return null;
  return {
    bytes,
    mime: type && type !== 'application/octet-stream' ? type : 'video/mp4',
  };
}

function bytesToDataUrl(bytes, mime) {
  // btoa per slice; a multiple of 3 so the pieces join without padding.
  const SLICE = 3 * 8 * 1024;
  let b64 = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    b64 += btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + SLICE)));
  }
  return `data:${mime};base64,${b64}`;
}

/**
 * Runs IN the clipped page: fetch the video with the page's cookies and
 * referer, for a host that refuses the extension's own request.
 */
async function fetchVideoInPage(url, maxBytes, timeoutMs) {
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    // With the page's cookies first. A video host that allows any origin
    // (Facebook's does) makes the browser refuse a request sent with
    // cookies, so that one is asked for again without them.
    const res = await fetch(url, { credentials: 'include', signal }).catch(() =>
      fetch(url, { credentials: 'omit', signal })
    );
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (type && !/^video\/|^application\/octet-stream$/i.test(type))
      return null;
    if (/segment/i.test(type)) return null; // a piece of a stream
    if (Number(res.headers.get('content-length') || 0) > maxBytes) return null;
    const blob = await res.blob();
    if (!blob.size || blob.size > maxBytes) return null;
    const mime =
      type && type !== 'application/octet-stream' ? type : 'video/mp4';
    return await new Promise(resolve => {
      const fr = new FileReader();
      fr.onload = () =>
        resolve({
          dataUrl: String(fr.result).replace(/^data:[^;,]*/, `data:${mime}`),
          mime,
          size: blob.size,
        });
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Download the page's own video files (see video-source.js): each whole
 * video with its audio, whether or not it was played. A page usually has
 * one; an X post can have several, each tried from its best file down. All
 * of them share one size budget. Empty when the page has no file to download
 * or none came through, so the caller can fall back to the recorded playback.
 */
async function downloadPageVideos(tabId) {
  let sources = [];
  try {
    const [{ result }] = await withTimeout(
      chrome.scripting
        .executeScript({ target: { tabId }, files: ['video-source.js'] })
        .then(() =>
          chrome.scripting.executeScript({
            target: { tabId },
            func: () => findVideoSources(), // eslint-disable-line no-undef
          })
        ),
      READ_PAGE_MS,
      'finding the video timed out'
    );
    sources = Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
  const groups = [];
  for (const source of sources) {
    const group = source.group || 0;
    if (!groups[group]) groups[group] = [];
    groups[group].push(source);
  }
  const deadline = Date.now() + DOWNLOAD_MS;
  const videos = [];
  let budget = MAX_VIDEO_BYTES;
  for (const files of groups) {
    if (!files) continue;
    if (deadline <= Date.now() || budget < 1024 * 1024) break;
    const video = await downloadOneVideo(tabId, files, deadline, budget);
    if (video) {
      videos.push(video);
      budget -= video.bytes;
    }
  }
  return videos;
}

/** The first of one video's files (best first) that downloads whole. */
async function downloadOneVideo(tabId, files, deadline, maxBytes) {
  for (const source of files) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    // The extension's own request first: no CORS, and the bytes stay here.
    try {
      const res = await fetch(source.url, {
        credentials: 'include',
        signal: AbortSignal.timeout(left),
      });
      const body = await readVideoBody(res, maxBytes);
      if (body) {
        return {
          ext: /webm/.test(body.mime) ? 'webm' : 'mp4',
          mime: body.mime,
          hasAudio: true,
          downloaded: true,
          bytes: body.bytes.length,
          dataUrl: bytesToDataUrl(body.bytes, body.mime),
        };
      }
    } catch {
      /* refused or too slow: try from the page */
    }
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId },
        func: fetchVideoInPage,
        args: [source.url, maxBytes, Math.max(1000, deadline - Date.now())],
      });
      if (result && result.dataUrl) {
        return {
          ext: /webm/.test(result.mime) ? 'webm' : 'mp4',
          mime: result.mime,
          hasAudio: true,
          downloaded: true,
          bytes: result.size || 0,
          dataUrl: result.dataUrl,
        };
      }
    } catch {
      /* next file */
    }
  }
  return null;
}

/**
 * This browser's youtube.com cookies, for the server to ask YouTube as the
 * person clipping; none when the setting is off.
 */
async function youtubeCookies() {
  const { sendYoutubeCookies } = await chrome.storage.sync
    .get('sendYoutubeCookies')
    .catch(() => ({}));
  if (sendYoutubeCookies === false) return [];
  try {
    return await chrome.cookies.getAll({ domain: 'youtube.com' });
  } catch {
    /* an older install without the permission: ask without them */
    return [];
  }
}

/**
 * A YouTube page's captions, fetched by the NotesGraph server as the person
 * clipping (see youtube-transcript.js). Resolves `{ transcript }` or
 * `{ reason }`; it never rejects.
 */
async function fetchYoutubeTranscript(pageUrl) {
  try {
    return await requestYoutubeTranscript(
      {
        appBase: await getAppBase(),
        videoId: youtubeVideoId(pageUrl),
        cookies: await youtubeCookies(),
      },
      { fetch: (url, init) => fetch(url, init) }
    );
  } catch (err) {
    return { reason: String(err && err.message ? err.message : err) };
  }
}

/**
 * A YouTube page's video, downloaded by the NotesGraph server as the person
 * clipping (see youtube-video.js). Resolves `{ video }` or `{ reason }`.
 */
async function downloadYoutubeVideo(pageUrl) {
  const videoId = youtubeVideoId(pageUrl);
  const cookies = await youtubeCookies();
  // The browser stops an idle background worker after 30 seconds; calling an
  // extension API counts as activity. The badge shows the wait as well.
  void chrome.action.setBadgeBackgroundColor({ color: '#1e96eb' });
  void chrome.action.setBadgeText({ text: '…' });
  const keepAlive = setInterval(() => {
    void chrome.runtime.getPlatformInfo();
  }, 20_000);
  try {
    const result = await requestYoutubeVideo(
      {
        appBase: await getAppBase(),
        videoId,
        cookies,
        maxBytes: MAX_VIDEO_BYTES,
        timeoutMs: YOUTUBE_MS,
        pollMs: YOUTUBE_POLL_MS,
      },
      {
        fetch: (url, init) => fetch(url, init),
        wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
        now: () => Date.now(),
      }
    );
    if (!result.response) return { reason: result.reason };
    const body = await readVideoBody(result.response, MAX_VIDEO_BYTES);
    if (!body) return { reason: "the video didn't arrive whole" };
    return {
      video: {
        ext: 'mp4',
        mime: body.mime,
        hasAudio: true,
        downloaded: true,
        dataUrl: bytesToDataUrl(body.bytes, body.mime),
      },
    };
  } catch (err) {
    return { reason: String(err && err.message ? err.message : err) };
  } finally {
    clearInterval(keepAlive);
    void chrome.action.setBadgeText({ text: '' });
  }
}

function waitForTabComplete(tabId) {
  return new Promise(resolve => {
    const finish = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearInterval(poll);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    // The tab may have finished loading before the listener was there, so
    // its state is asked for as well. A tab just made is "complete" too, on
    // the blank page it starts from: a script sent to that one is lost when
    // the tab moves on, and never answers.
    const check = () =>
      chrome.tabs.get(tabId).then(
        tab =>
          tab.status === 'complete' &&
          !tab.pendingUrl &&
          /^https?:/.test(tab.url || '') &&
          finish(),
        finish // the tab is gone: the caller's next step says so
      );
    const poll = setInterval(check, 250);
    void check();
  });
}

function buildMarkdown(clip, imageKeys, videos, videoProblem, transcript) {
  const parts = [`# ${clip.title || clip.siteName || 'Clipped page'}`, ''];
  parts.push(`[Original](${clip.url})`, '');
  // The videos ride in attachments, not as image refs (that'd be broken
  // thumbnails): the app puts each in as a player right below the Original
  // link, and YouTube players on the page too. This line says what was kept.
  const video = videos[0];
  if (video) {
    if (video.downloaded) {
      parts.push(
        videos.length > 1
          ? `> 📹 ${videos.length} videos downloaded.`
          : '> 📹 Video downloaded.',
        ''
      );
    } else {
      const audioNote = video.hasAudio ? ' (with audio)' : ' (video only)';
      parts.push(`> 📹 Recorded the played part of the video${audioNote}.`, '');
    }
  } else if (videoProblem) {
    parts.push(`> 📹 The video wasn't downloaded: ${videoProblem}`, '');
  }
  if (clip.thread) {
    parts.push(
      clip.thread.complete
        ? `> 🧵 Thread of ${clip.thread.posts} posts.`
        : `> 🧵 The first ${clip.thread.posts} posts of the thread: the rest didn't load in time.`,
      ''
    );
  }
  for (const key of imageKeys) parts.push(`![](${key})`, '');
  // Direct-src (non-MSE) videos we can only link to.
  for (const v of clip.videos || []) parts.push(`Video: ${v}`, '');
  if (clip.text) parts.push(clip.text);
  // A YouTube video's captions, last: they are long.
  if (transcript && transcript.transcript) {
    const section = transcriptMarkdown(transcript.transcript);
    if (section) parts.push('', section);
  } else if (transcript && transcript.reason) {
    parts.push('', `> 📝 No transcript: ${transcript.reason}`);
  }
  return parts.join('\n');
}

// One call's arguments stay well under Chrome's message size limit. A
// multiple of 4, so each piece of base64 decodes on its own.
const PART_CHARS = 16 * 1024 * 1024;

/** Runs IN the app tab: keep one piece of a large attachment for later. */
function stashAttachmentPart(key, mime, part, first) {
  const store = (globalThis.__ngClipParts = globalThis.__ngClipParts || {});
  if (first || !store[key]) store[key] = { mime, parts: [] };
  store[key].parts.push(part);
}

async function sendToAppTab(tabId, payload) {
  // A video can be far larger than one message, so large attachments go
  // ahead in pieces and deliverToApp joins them.
  const attachmentsData = {};
  const partedKeys = [];
  for (const [key, dataUrl] of Object.entries(payload.attachmentsData || {})) {
    if (dataUrl.length <= PART_CHARS) {
      attachmentsData[key] = dataUrl;
      continue;
    }
    const comma = dataUrl.indexOf(',');
    const mime =
      (dataUrl.slice(0, comma).match(/data:([^;]+)/) || [])[1] ||
      'application/octet-stream';
    const b64 = dataUrl.slice(comma + 1);
    for (let i = 0; i < b64.length; i += PART_CHARS) {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: stashAttachmentPart,
        args: [key, mime, b64.slice(i, i + PART_CHARS), i === 0],
      });
    }
    partedKeys.push(key);
  }
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: deliverToApp,
    args: [{ ...payload, attachmentsData, partedKeys }],
  });
  return (r && r.result) || false;
}

// ---- The clip the popup shows, and filing it under a parent and project ----

// How long the app may take to answer a request: in the clip's own tab,
// which is loaded, and in a tab opened for the request, which has to load.
const ASK_CLIP_TAB_MS = 15_000;
const ASK_NEW_TAB_MS = 30_000;

// Clips this worker is running. A clip left unfinished in storage by a worker
// the browser stopped isn't one of them, so the popup starts a new one.
const runningClips = new Set();

async function storedClip() {
  const { clip } = await chrome.storage.session.get('clip');
  return clip || null;
}

// One write at a time: each reads the clip before changing it.
let clipWrites = Promise.resolve();

/**
 * Changes the stored clip, unless a newer clip has taken its place. `patch`
 * is the fields to set, or a function from the clip to them.
 */
function updateClip(clipId, patch) {
  const write = clipWrites.then(async () => {
    const clip = await storedClip();
    if (!clip || clip.id !== clipId) return null;
    const next = {
      ...clip,
      ...(typeof patch === 'function' ? patch(clip) : patch),
    };
    await chrome.storage.session.set({ clip: next });
    return next;
  });
  clipWrites = write.catch(console.error);
  return write;
}

/** Calls an extension API now and then, so the browser keeps the worker. */
async function whileAwake(work) {
  const keepAlive = setInterval(
    () => void chrome.runtime.getPlatformInfo(),
    20_000
  );
  try {
    return await work();
  } finally {
    clearInterval(keepAlive);
  }
}

/**
 * Runs IN a NotesGraph /clipper/import tab: send it a request and resolve
 * with its answer, or null when none came in `timeoutMs`. The page's listener
 * is there only once its route has loaded, so the request is repeated; the
 * page runs a request once, by its id.
 */
function askAppPage(request, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const started = Date.now();
    const send = () => {
      if (done) return;
      if (Date.now() - started > timeoutMs) {
        resolve(null);
        return;
      }
      const channel = new MessageChannel();
      channel.port1.onmessage = event => {
        done = true;
        resolve(event.data || null);
      };
      window.postMessage(
        { type: 'notesgraph-clipper:request', request },
        window.location.origin,
        [channel.port2]
      );
      setTimeout(send, 500);
    };
    send();
  });
}

async function askAppTab(tabId, request, timeoutMs) {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: askAppPage,
    args: [request, timeoutMs],
  });
  return (r && r.result) || null;
}

/**
 * Asks the app about a clip's note: `{ action: 'targets' }` for the notes and
 * projects it can be filed under, `{ action: 'file', filing }` to file it.
 * Resolves with the app's answer, `{ ok, targets?, error? }`, or null.
 */
async function askApp(clip, request) {
  if (clip.mode === 'api') return askApi(clip, request);
  const full = {
    ...request,
    id: crypto.randomUUID(),
    workspace: clip.workspace,
    docId: clip.docId,
  };
  const importUrl = `${clip.appBase}/clipper/import`;
  // The clip's own tab, while it is still open on the import page.
  try {
    const tab = await chrome.tabs.get(clip.appTabId);
    if ((tab.url || '').startsWith(importUrl)) {
      const answer = await askAppTab(clip.appTabId, full, ASK_CLIP_TAB_MS);
      if (answer) return answer;
    }
  } catch {
    /* it closed, as it does when the clip is done */
  }
  const tab = await chrome.tabs.create({ url: importUrl, active: false });
  try {
    await waitForTabComplete(tab.id);
    return await askAppTab(tab.id, full, ASK_NEW_TAB_MS);
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/** askApp for a clip made through the server's API. */
async function askApi(clip, request) {
  try {
    if (request.action === 'targets') {
      return {
        ok: true,
        targets: await clipTargets(
          apiIo,
          clip.appBase,
          clip.workspace.id,
          clip.docId
        ),
      };
    }
    return await fileClipNote(
      apiIo,
      clip.appBase,
      clip.workspace.id,
      clip.docId,
      request.filing
    );
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

/**
 * Where a clip goes: `{ workspace }`, a cloud workspace the API writes to,
 * or `{ tabReason }`, why it goes through a NotesGraph tab ('' for a local
 * workspace chosen in Settings, where that is expected).
 */
async function clipDestination(appBase) {
  const { clipWorkspace } = await chrome.storage.sync
    .get('clipWorkspace')
    .catch(() => ({}));
  if (clipWorkspace === 'local') return { tabReason: '' };
  if (clipWorkspace && clipWorkspace.id) return { workspace: clipWorkspace };
  // Not chosen yet: the only workspace there is, else the tab as before.
  try {
    const workspaces = await listClipWorkspaces(apiIo, appBase);
    if (workspaces.length === 1) return { workspace: workspaces[0] };
    return {
      tabReason:
        'Choose a workspace in Settings to clip without opening a NotesGraph tab.',
    };
  } catch (err) {
    return { tabReason: tabReasonFor(err) };
  }
}

/** Why a clip fell back to the tab, for the popup. */
function tabReasonFor(err) {
  if (err && err.kind === 'signed-out') {
    return 'Not signed in to NotesGraph: finish in the NotesGraph tab.';
  }
  return `${err && err.message ? err.message : err} The clip went through a NotesGraph tab instead.`;
}

/** The app made the note: learn what it can be filed under. */
async function noteCreated(clipId, created) {
  const clip = await updateClip(clipId, {
    phase: 'reading',
    workspace: created.workspace,
    docId: created.docId,
  });
  if (!clip) return;
  const answer = await askApp(clip, { action: 'targets' }).catch(err => {
    console.error(err);
    return null;
  });
  if (answer && answer.ok && answer.targets) {
    await updateClip(clipId, { targets: answer.targets });
    // Shown by the next clip's popup until that clip has its own.
    await chrome.storage.local.set({
      targetsCache: { appBase: clip.appBase, ...answer.targets },
    });
  }
  // A parent picked before the note existed.
  const waiting = await storedClip();
  if (waiting && waiting.id === clipId && Object.keys(waiting.want).length) {
    await updateClip(clipId, { want: {} });
    await fileClip(clipId, waiting.want);
  }
}

// One filing at a time: each starts from what the last one saved.
let filings = Promise.resolve();

/**
 * Files a clip's note. `choice` holds `parentId`, a note id or null for none;
 * the app moves the note into that parent's project, or into none with no
 * parent. `newParentTitle` set means a parent of that title, which the app
 * makes if no note has it.
 */
function fileClip(clipId, choice) {
  const filed = filings.then(() => fileClipNow(clipId, choice));
  filings = filed.catch(console.error);
  return filed;
}

async function fileClipNow(clipId, choice) {
  const clip = await storedClip();
  if (!clip || clip.id !== clipId) return;
  if (!clip.docId) {
    // Kept until the app has made the note (noteCreated).
    await updateClip(clipId, c => ({ want: { ...c.want, ...choice } }));
    return;
  }
  // "None" goes to the app as '': a null inside a script's arguments doesn't
  // arrive, and a field left out means "keep what the note has".
  const filing = {};
  if (choice.newParentTitle) {
    // The app makes the note and answers with its id.
    filing.newParentTitle = choice.newParentTitle;
    if (clip.parentId) filing.previousParentId = clip.parentId;
  } else if ('parentId' in choice && choice.parentId !== clip.parentId) {
    filing.parentId = choice.parentId || '';
    if (clip.parentId) filing.previousParentId = clip.parentId;
  }
  if ('projectId' in choice && choice.projectId !== clip.projectId) {
    filing.projectId = choice.projectId || '';
  }
  if (!Object.keys(filing).length) return;
  await updateClip(clipId, { filing: 'saving', filingError: null });
  let answer;
  try {
    answer = await askApp(clip, { action: 'file', filing });
  } catch (err) {
    answer = {
      ok: false,
      error: String(err && err.message ? err.message : err),
    };
  }
  if (answer && answer.ok && filing.newParentTitle && !answer.parentId) {
    // An app from before it could make the parent answers without one.
    answer = {
      ok: false,
      error: 'Update NotesGraph to create a parent note from here.',
    };
  }
  if (answer && answer.ok) {
    const saved = { filing: 'saved' };
    if ('parentId' in filing) saved.parentId = filing.parentId || null;
    if ('projectId' in filing) saved.projectId = filing.projectId || null;
    // The parent's project, which the app put the note in; null for none.
    if ('project' in answer) {
      saved.project = answer.project || null;
      saved.projectId = answer.project ? answer.project.id : null;
    }
    if (!filing.newParentTitle) {
      await updateClip(clipId, saved);
      return;
    }
    // The new note joins the lists, where the popup finds its title.
    const made = { id: answer.parentId, title: filing.newParentTitle };
    const withMade = parents => [
      made,
      ...parents.filter(parent => parent.id !== made.id),
    ];
    saved.parentId = made.id;
    await updateClip(clipId, c => ({
      ...saved,
      targets: c.targets && {
        ...c.targets,
        parents: withMade(c.targets.parents),
      },
    }));
    const { targetsCache } = await chrome.storage.local.get('targetsCache');
    if (targetsCache && targetsCache.appBase === clip.appBase) {
      await chrome.storage.local.set({
        targetsCache: {
          ...targetsCache,
          parents: withMade(targetsCache.parents),
        },
      });
    }
  } else {
    await updateClip(clipId, {
      filing: 'failed',
      filingError: (answer && answer.error) || "NotesGraph didn't answer.",
    });
  }
}

/**
 * Starts a clip and returns as soon as the NotesGraph tab is open, so the
 * popup isn't held while the page is read. The note is made first from the
 * tab's title and link; the text, images and video follow when they're read.
 * A page clipped before isn't clipped again: the clip ends on the note it
 * made (phase `existing`), unless `again` is set. `tabId` clips that tab
 * instead of the active one.
 */
async function clipActiveTab({ tabId, again = false } = {}) {
  const tab = tabId
    ? await chrome.tabs.get(tabId)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (
    !tab ||
    !tab.id ||
    /^(chrome|chrome-extension|edge|about):/.test(tab.url || '')
  ) {
    throw new Error('This page cannot be clipped.');
  }
  // The popup clips when it opens: opened again while its page is still
  // being clipped, it shows that clip.
  const running = await storedClip();
  if (
    !again &&
    running &&
    runningClips.has(running.id) &&
    running.tabId === tab.id &&
    running.url === tab.url
  ) {
    return { started: false, clipId: running.id };
  }
  const appBase = await getAppBase();
  const destination = await clipDestination(appBase);
  // Opened behind the current tab, so reading the page isn't interrupted.
  const appTab = destination.workspace
    ? null
    : await chrome.tabs.create({
        url: `${appBase}/clipper/import`,
        active: false,
      });
  void chrome.action.setBadgeText({ text: '' });
  const clip = {
    id: crypto.randomUUID(),
    tabId: tab.id,
    url: tab.url,
    appBase,
    // 'api': written through the server; 'tab': through the app in a tab,
    // `tabReason` saying why when that wasn't chosen.
    mode: destination.workspace ? 'api' : 'tab',
    tabReason: destination.tabReason || '',
    appTabId: appTab ? appTab.id : null,
    // starting → reading (the note is made) → done, or failed with `error`,
    // or existing: the page was clipped before and `docId` is that note.
    phase: 'starting',
    error: null,
    // The note, once the app has made it.
    workspace: null,
    docId: null,
    // { parents, projects } it can be filed under.
    targets: null,
    // What it is filed under now, and what was picked before it existed.
    // `project` is the parent's, once the app has said: { id, name } or null.
    parentId: null,
    projectId: null,
    want: {},
    // idle, saving, saved, or failed with `filingError`.
    filing: 'idle',
    filingError: null,
  };
  await chrome.storage.session.set({ clip });
  runningClips.add(clip.id);
  void finishClip(tab, clip, destination.workspace, again)
    .then(
      outcome =>
        outcome === 'existing' || updateClip(clip.id, { phase: 'done' }),
      err => reportClipFailure(err, clip.id)
    )
    .finally(() => runningClips.delete(clip.id));
  return { started: true, clipId: clip.id };
}

/**
 * The popup has usually closed by the time a clip fails, so the failure goes
 * on the toolbar button: a "!" badge, and the reason in its tooltip. The next
 * clip clears it.
 */
function reportClipFailure(err, clipId) {
  console.error(err);
  const reason = String(err && err.message ? err.message : err);
  void chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
  void chrome.action.setBadgeText({ text: '!' });
  void chrome.action.setTitle({
    title: `Last clip didn't reach NotesGraph: ${reason}`.slice(0, 300),
  });
  return updateClip(clipId, { phase: 'failed', error: reason });
}

/**
 * Resolves 'existing' when the page had been clipped before and that note is
 * kept, 'clipped' when the page went to NotesGraph.
 */
function finishClip(tab, clip, workspace, again) {
  // The browser stops this worker after 30 seconds without an extension
  // call, and a slow video download or a page slow to answer is one long
  // wait. A stopped worker never sends the page's content: the note stays on
  // "Clipping the page…" with nothing to say why.
  return whileAwake(() =>
    workspace
      ? finishClipViaApi(tab, clip, workspace, again)
      : finishClipWhileAwake(tab, clip.appTabId, clip.id, again)
  );
}

/** The note a clip starts as, before the page is read. */
function pendingMarkdown(title, url) {
  return `# ${title}\n\n[Original](${url})\n\n_Clipping the page…_`;
}

/** A clip whose page couldn't be read: the reason, in the note. */
function unreadClip(tab, title, err) {
  return {
    title,
    contentMarkdown: `# ${title}\n\n[Original](${tab.url})\n\nCouldn't clip the page: ${
      err && err.message ? err.message : err
    }`,
    sourceUrl: tab.url,
    workspace: 'last-open-workspace',
  };
}

/**
 * A clip written through the server's API. Not signed in, or no server to
 * reach when the note is made: the clip goes through a NotesGraph tab, as
 * before the API.
 */
async function finishClipViaApi(tab, clip, workspace, again) {
  const title = tab.title || 'Clipped page';
  const created = createClipNote(apiIo, clip.appBase, workspace.id, {
    title,
    markdown: pendingMarkdown(title, tab.url),
    sourceUrl: tab.url,
    reuseExisting: !again,
  }).then(
    made => ({ made }),
    err => ({ err })
  );
  // The page is read meanwhile; a video, which can take minutes, only once
  // it's known the page wasn't clipped before.
  const wanted = created.then(({ made }) => !!made && !made.existing);
  const content = readClip(tab, wanted, clip.appBase).catch(err =>
    unreadClip(tab, title, err)
  );
  const { made, err } = await created;
  if (err) {
    if (err.kind !== 'signed-out' && err.kind !== 'unreachable') throw err;
    const appTab = await chrome.tabs.create({
      url: `${clip.appBase}/clipper/import`,
      active: false,
    });
    await updateClip(clip.id, {
      mode: 'tab',
      appTabId: appTab.id,
      tabReason: tabReasonFor(err),
    });
    // The page is read again there, video and all.
    void content.catch(() => {});
    return finishClipWhileAwake(tab, appTab.id, clip.id, again);
  }
  const noteWorkspace = { id: workspace.id, flavour: 'notesgraph-cloud' };
  if (made.existing) {
    await updateClip(clip.id, {
      phase: 'existing',
      workspace: noteWorkspace,
      docId: made.docId,
    });
    return 'existing';
  }
  await noteCreated(clip.id, { workspace: noteWorkspace, docId: made.docId });
  const page = await content;
  await sendClipContent(apiIo, clip.appBase, workspace.id, made.docId, page);
  return 'clipped';
}

async function finishClipWhileAwake(tab, appTabId, clipId, again) {
  const title = tab.title || 'Clipped page';
  // 'created', 'existing' (an earlier clip's note, which is kept as it is),
  // or false when the app didn't answer.
  const noteMade = waitForTabComplete(appTabId)
    .then(() =>
      sendToAppTab(appTabId, {
        pending: true,
        reuseExisting: !again,
        title,
        contentMarkdown: pendingMarkdown(title, tab.url),
        sourceUrl: tab.url,
        workspace: 'last-open-workspace',
      })
    )
    .then(async created => {
      if (created && created.existing && created.docId && created.workspace) {
        await updateClip(clipId, {
          phase: 'existing',
          workspace: created.workspace,
          docId: created.docId,
        });
        return 'existing';
      }
      // An app from before the popup's pickers answers without the note.
      if (created && created.docId && created.workspace) {
        await noteCreated(clipId, created);
      } else if (created) {
        await updateClip(clipId, { phase: 'reading' });
      }
      return created ? 'created' : false;
    })
    // The app tab reloading under the script (an update, a sign-in redirect)
    // rejects this. The page content is still sent below, as one whole clip.
    .catch(err => {
      console.error(err);
      return false;
    });
  // The page is read meanwhile; a video, which can take minutes, only once
  // it's known the page wasn't clipped before.
  const wanted = noteMade.then(made => made !== 'existing');
  const content = readClip(tab, wanted).catch(err =>
    unreadClip(tab, title, err)
  );
  const made = await noteMade;
  if (made === 'existing') {
    chrome.tabs.remove(appTabId).catch(() => {});
    return 'existing';
  }
  if (!made) {
    // Not signed in, or no workspace to pick by itself: show the tab so the
    // user can finish there. The content is sent to it all the same.
    await chrome.tabs.update(appTabId, { active: true });
  }
  await sendToAppTab(appTabId, await content);
  return 'clipped';
}

/**
 * The page's article as markdown, read by `appBase`, or null. A page that
 * won't hand over its HTML is clipped as its plain text.
 */
async function articleOfTab(tab, appBase) {
  try {
    const [{ result: html }] = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => readablePageHtml(),
      }),
      READ_PAGE_MS,
      "The page didn't respond."
    );
    return html ? await readArticle(apiIo, appBase, tab.url, html) : null;
  } catch (err) {
    console.error(err);
    return null;
  }
}

/**
 * Reads the page's text, images and any captured video into a payload. The
 * video is looked for only if `wanted` resolves true; otherwise null.
 * `readerBase` is the server that finds the article in the page, given only
 * for a clip into a cloud workspace: a local one's page stays in the browser.
 */
async function readClip(tab, wanted, readerBase) {
  const [{ result: clip }] = await withTimeout(
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ['extract-clip.js'] })
      .then(() =>
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: captureInPage,
          args: [IMAGE_MS],
        })
      ),
    READ_PAGE_MS,
    "The page didn't respond. Reload it and try again."
  );

  const attachmentsData = {};
  const imageKeys = [];
  const keyByUrl = {};
  clip.imageData.forEach((img, i) => {
    const ext = (img.mime.split('/')[1] || 'jpg').split('+')[0];
    const key = `image-${i}.${ext}`;
    attachmentsData[key] = img.dataUrl;
    imageKeys.push(key);
    keyByUrl[img.url] = key;
  });
  // A thread's photos go after their posts' text; the rest stay on top.
  let placed = placeClipImages(clip.text, keyByUrl);
  if (!(await wanted)) return null;
  if (readerBase && !clip.thread) {
    const article = await articleOfTab(tab, readerBase);
    if (article) placed = placeArticleImages(article, keyByUrl);
  }
  clip.text = placed.text;
  const topImageKeys = imageKeys.filter(key => !placed.used.includes(key));

  // The page's own video file when it has one (the whole video, with audio);
  // otherwise the captured playback (LinkedIn/Facebook), with audio when the
  // element was recorded via captureStream; webm (recorder) or mp4 (segment
  // fallback).
  // A YouTube page has no file of its own: the server downloads that one.
  let videoProblem = null;
  let videos = await downloadPageVideos(tab.id);
  if (!videos.length && youtubeVideoId(tab.url || '')) {
    const fromServer = await downloadYoutubeVideo(tab.url);
    if (fromServer.video) videos = [fromServer.video];
    videoProblem = fromServer.reason || null;
  }
  if (!videos.length) {
    const captured = await assembleCapturedVideo(tab.id);
    if (captured) videos = [captured];
  }
  videos = videos.filter(video => video && video.dataUrl);
  // In the post's order: the app adds a player for each, in turn.
  videos.forEach((video, i) => {
    attachmentsData[`video-${i}.${video.ext || 'webm'}`] = video.dataUrl;
  });

  // A YouTube video's captions, when the popup's "Add the video's
  // transcript" box is ticked. Asked now, not at the start: the box may be
  // ticked while the video downloads.
  let transcript = null;
  if (youtubeVideoId(tab.url || '')) {
    const { addYoutubeTranscript } = await chrome.storage.sync
      .get('addYoutubeTranscript')
      .catch(() => ({}));
    if (addYoutubeTranscript === true) {
      transcript = await fetchYoutubeTranscript(tab.url);
    }
  }

  return {
    title: clip.title || clip.siteName || 'Clipped page',
    contentMarkdown: buildMarkdown(
      clip,
      topImageKeys,
      videos,
      videoProblem,
      transcript
    ),
    contentHtml: '',
    attachmentsData,
    videos: clip.videos,
    videoEmbeds: clip.videoEmbeds || [],
    // Kept on the note as where the clip came from.
    sourceUrl: clip.url,
    workspace: 'last-open-workspace',
  };
}

chrome.commands.onCommand.addListener(command => {
  if (command === 'clip-page') void clipActiveTab().catch(console.error);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'file-clip') {
    whileAwake(() => fileClip(msg.clipId, msg.choice || {})).then(
      () => sendResponse({ ok: true }),
      e => sendResponse({ ok: false, error: String(e) })
    );
    return true; // async response
  }
  if (msg && msg.type === 'clip-active-tab') {
    clipActiveTab({ tabId: msg.tabId, again: !!msg.again }).then(
      r => sendResponse({ ok: true, ...r }),
      e =>
        sendResponse({
          ok: false,
          error: String(e && e.message ? e.message : e),
        })
    );
    return true; // async response
  }
  return undefined;
});
