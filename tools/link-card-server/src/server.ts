import { createReadStream } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import http from 'node:http';
import { isIP } from 'node:net';

import {
  type ClipMode,
  extract,
  fetchFaviconDataUrl,
  fetchYoutubeTranscript,
  isEmbeddable,
  renderCard,
  UA,
  type VideoTranscript,
} from '@notesgraph/link-card';
import { asFetch, publicAddress } from '@notesgraph/link-card/public-fetch';
import { renderScreenshot } from '@notesgraph/link-card/screenshot';
import { ImapFlow } from 'imapflow';

import { proxyFetch, proxyImage } from './clip-proxy';
import { directArticleUrl, NewsFeedCache } from './news-feed';
import { publicProxyUrl } from './public-proxy';
import { MAX_READ_URLS, readHtml, readPages } from './read-pages';
import {
  BodyTooLargeError,
  CORS,
  isHttpUrl,
  readBody,
  sendJson,
} from './respond';
import { hasSession } from './session';
import { fetchYoutubeCaptions } from './youtube-captions';
import {
  DEFAULT_MAX_VIDEO_BYTES,
  type DownloadedVideo,
  downloadYoutubeVideo,
  startVideoJob,
  takeVideoJob,
  VideoDownloadError,
  videoJob,
} from './youtube-video';

const PORT = Number(process.env.PORT ?? 8088);
const BASE_URL = process.env.LINK_CARD_BASE_URL ?? `http://localhost:${PORT}`;
const RESULT_TTL_MS = Number(process.env.CLIP_RESULT_TTL ?? 3600) * 1000;

// How the app is reached from here, to ask whether a caller is signed in.
const APP_URL = process.env.NOTESGRAPH_URL;

// Every URL below that a caller or a page chose goes through this.
const publicFetchImpl = asFetch();

// ---- background "queue": in-memory cache + in-flight dedup (idempotent by mode+url) ----
interface CacheEntry {
  buffer: Buffer;
  at: number;
}
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<Buffer>>();

const transcriptCache = new Map<
  string,
  { transcript: VideoTranscript; at: number }
>();
const transcriptInflight = new Map<string, Promise<VideoTranscript>>();

function keyFor(url: string, mode: ClipMode) {
  return `${mode}\0${url}`;
}

async function render(url: string, mode: ClipMode): Promise<Buffer> {
  return mode === 'screenshot'
    ? renderScreenshot(url, { maxWidth: 1280, proxy: await publicProxyUrl() })
    : renderCard(url, { fetch: publicFetchImpl });
}

async function getImage(url: string, mode: ClipMode): Promise<Buffer> {
  const key = keyFor(url, mode);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) return hit.buffer;

  let pending = inflight.get(key);
  if (!pending) {
    pending = render(url, mode)
      .then(buffer => {
        cache.set(key, { buffer, at: Date.now() });
        return buffer;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}

function imageUrl(url: string, mode: ClipMode) {
  return `${BASE_URL}/clip/image?url=${encodeURIComponent(url)}&mode=${mode}`;
}

async function sendImage(
  res: http.ServerResponse,
  url: string | null,
  mode: string | null
) {
  if (!isHttpUrl(url) || (mode !== 'card' && mode !== 'screenshot')) {
    sendJson(res, 400, { error: 'Invalid "url" or "mode"' });
    return;
  }
  const buffer = await getImage(url, mode);
  res.writeHead(200, {
    'content-type': 'image/jpeg',
    'cache-control': 'public, max-age=3600',
    ...CORS,
  });
  res.end(buffer);
}

/** Streams a downloaded video back, then removes it. The title rides in a header. */
function sendVideo(res: http.ServerResponse, video: DownloadedVideo) {
  res.writeHead(200, {
    'content-type': 'video/mp4',
    'content-length': String(video.size),
    'cache-control': 'no-store',
    'x-video-title': encodeURIComponent(video.title),
    'Access-Control-Expose-Headers': 'x-video-title',
    ...CORS,
  });
  const stream = createReadStream(video.path);
  stream.on('close', () => void video.cleanup());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/** Build the link-preview payload NotesGraph expects (images[0] -> bookmark image). */
async function preview(url: string) {
  const meta = await extract(url, { fetch: publicFetchImpl });
  // Pre-warm the card render so the image is ready when the bookmark loads it.
  void getImage(url, 'card').catch(() => {});
  // Inline the favicon as a data URL so it persists in the doc (synced + stored
  // locally) and renders offline without re-fetching.
  const favicon = isHttpUrl(meta.icon)
    ? ((await fetchFaviconDataUrl(meta.icon, publicFetchImpl)) ?? meta.icon)
    : undefined;
  return {
    url: meta.url,
    title: meta.title,
    siteName: meta.siteName,
    description: meta.excerpt,
    // card first => card by default; keep the og:image as a fallback
    images: [imageUrl(url, 'card'), ...(meta.image ? [meta.image] : [])],
    favicons: favicon ? [favicon] : [],
    mediaType: 'text/html',
  };
}

// ---- news article image resolution (Discover feed) ----
// Aggregator links (e.g. Google News) hide the real article URL. Decode it from
// the Google News link itself; failing that, search Perplexity for the headline
// + source (only when a key is configured). A link that is already the article's
// needs neither. Then read that article's og:image.
// Resolved once and cached here so every client shares the result.
const PERPLEXITY_KEY =
  process.env.PERPLEXITY_API_KEY ?? process.env.COPILOT_PERPLEXITY_API_KEY;
const newsImageCache = new Map<string, { image: string | null; at: number }>();
const newsInflight = new Map<string, Promise<string | null>>();
const NEWS_OK_TTL_MS = 24 * 3600 * 1000; // og:images don't change
const NEWS_MISS_TTL_MS = 10 * 60 * 1000; // retry failures sooner

async function resolveNewsUrl(
  title: string,
  source: string
): Promise<string | null> {
  if (!PERPLEXITY_KEY) return null;
  const res = await fetch('https://api.perplexity.ai/search', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${PERPLEXITY_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query: `${title} ${source}`.trim(),
      max_results: 1,
    }),
  });
  if (!res.ok) throw new Error(`perplexity ${res.status}`);
  const data = (await res.json()) as { results?: Array<{ url?: string }> };
  const url = data.results?.[0]?.url;
  return isHttpUrl(url) ? url : null;
}

// Google rate-limits decoding (429 after a few dozen quick requests), so run at
// most GNEWS_CONCURRENCY at once and stop for a while after a 429.
const GNEWS_CONCURRENCY = 2;
const GNEWS_COOLDOWN_MS = 10 * 60 * 1000;
let gnewsActive = 0;
const gnewsQueue: Array<() => void> = [];
let gnewsBlockedUntil = 0;

async function withGnewsSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (gnewsActive >= GNEWS_CONCURRENCY) {
    // the releasing caller hands its slot straight to us
    await new Promise<void>(resolve => gnewsQueue.push(resolve));
  } else {
    gnewsActive++;
  }
  try {
    return await fn();
  } finally {
    const next = gnewsQueue.shift();
    if (next) next();
    else gnewsActive--;
  }
}

function gnewsOk(res: Response): boolean {
  if (res.status === 429) gnewsBlockedUntil = Date.now() + GNEWS_COOLDOWN_MS;
  return res.ok;
}

// Opaque client context the Google News web app sends with "garturlreq".
// prettier-ignore
const GARTURL_CONTEXT = [
  ['X', 'X', ['X', 'X'], null, null, 1, 1, 'US:en', null, 1, null, null, null, null, null, 0, 1],
  'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0,
];

/**
 * The publisher URL behind a news.google.com/rss/articles/<id> link. The id no
 * longer embeds the URL, so do what the Google News page does: read the
 * article's signature + timestamp off its page, then ask batchexecute for the
 * URL. Returns null for non-Google-News links or when Google changes the shape.
 */
async function decodeGoogleNewsUrl(link: string): Promise<string | null> {
  let id: string | undefined;
  try {
    const u = new URL(link);
    if (u.hostname !== 'news.google.com') return null;
    id = u.pathname.match(/\/articles\/([^/?]+)/)?.[1];
  } catch {
    return null;
  }
  if (!id || Date.now() < gnewsBlockedUntil) return null;
  const articleId = id;
  return withGnewsSlot(async () =>
    Date.now() < gnewsBlockedUntil ? null : fetchGoogleNewsUrl(articleId)
  );
}

async function fetchGoogleNewsUrl(id: string): Promise<string | null> {
  const page = await fetch(`https://news.google.com/articles/${id}`, {
    headers: { 'user-agent': UA },
  });
  if (!gnewsOk(page)) return null;
  const html = await page.text();
  const sig = html.match(/data-n-a-sg="([^"]+)"/)?.[1];
  const ts = html.match(/data-n-a-ts="([^"]+)"/)?.[1];
  if (!sig || !ts) return null;

  const inner = JSON.stringify([
    'garturlreq',
    GARTURL_CONTEXT,
    id,
    Number(ts),
    sig,
  ]);
  const res = await fetch(
    'https://news.google.com/_/DotsSplashUi/data/batchexecute',
    {
      method: 'POST',
      headers: {
        'user-agent': UA,
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: `f.req=${encodeURIComponent(
        JSON.stringify([[['Fbv4je', inner, null, 'generic']]])
      )}`,
    }
  );
  if (!gnewsOk(res)) return null;
  // Response is `)]}'\n\n<json>`; the payload is a JSON string at [0][2].
  const text = await res.text();
  const body = text.slice(text.indexOf('\n\n') + 2);
  const payload = (JSON.parse(body) as unknown[][])[0]?.[2];
  if (typeof payload !== 'string') return null;
  const url = (JSON.parse(payload) as unknown[])[1];
  return typeof url === 'string' && isHttpUrl(url) ? url : null;
}

async function newsImage(
  title: string,
  source: string,
  link: string
): Promise<string | null> {
  // A direct link is part of the key: the caller names the page, so its image
  // must not become the one other clients get for the same headline.
  const direct = directArticleUrl(link);
  const key = `${title}\0${source}${direct ? `\0${direct}` : ''}`;
  const hit = newsImageCache.get(key);
  if (
    hit &&
    Date.now() - hit.at < (hit.image ? NEWS_OK_TTL_MS : NEWS_MISS_TTL_MS)
  ) {
    return hit.image;
  }
  let pending = newsInflight.get(key);
  if (!pending) {
    pending = (async () => {
      let image: string | null = null;
      try {
        const url =
          direct ??
          (await decodeGoogleNewsUrl(link).catch(() => null)) ??
          (await resolveNewsUrl(title, source));
        if (url) {
          const meta = await extract(url, { fetch: publicFetchImpl });
          image = isHttpUrl(meta.image) ? meta.image : null;
        }
      } catch {
        image = null;
      }
      newsImageCache.set(key, { image, at: Date.now() });
      return image;
    })().finally(() => newsInflight.delete(key));
    newsInflight.set(key, pending);
  }
  return pending;
}

// A page the web clipper sends is the whole live DOM; the note needs less.
const MAX_READ_BODY_BYTES = 8_000_000;

/** The article behind a Google News link; any other link is itself. */
async function articleUrl(url: string): Promise<string | null> {
  if (!URL.canParse(url) || new URL(url).hostname !== 'news.google.com') {
    return url;
  }
  return decodeGoogleNewsUrl(url).catch(() => null);
}

const newsFeeds = new NewsFeedCache({
  fetchText: async url => {
    const res = await fetch(url, { headers: { 'user-agent': UA } });
    if (!res.ok) throw new Error(`news feed ${res.status}`);
    return res.text();
  },
  cachedImage: (title, source) => {
    const hit = newsImageCache.get(`${title}\0${source}`);
    return hit && Date.now() - hit.at < NEWS_OK_TTL_MS ? hit.image : null;
  },
});

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    const reqUrl = new URL(req.url ?? '/', BASE_URL);
    const path = reqUrl.pathname;

    if (path === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    // Error inventory sink for the in-app ErrorReporter. Logs each submission to
    // stdout so it's captured by `docker logs notesgraph_linkcard`, and appends
    // to a JSONL file for later triage.
    if (path === '/clip/log' && req.method === 'POST') {
      const raw = (await readBody(req)) || '{}';
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = { raw };
      }
      const line = JSON.stringify({ at: new Date().toISOString(), payload });
      console.log('[NG-ERROR-REPORT]', line);
      try {
        await appendFile(
          process.env.LINK_CARD_LOG ?? '/tmp/ng-errors.jsonl',
          line + '\n'
        );
      } catch {
        // best-effort; stdout capture is the primary sink
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (path === '/clip/preview') {
      let url: string | null = reqUrl.searchParams.get('url');
      if (req.method === 'POST') {
        const body = await readBody(req);
        url = (body ? (JSON.parse(body) as { url?: string }).url : null) ?? url;
      }
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid or missing "url"' });
        return;
      }
      sendJson(res, 200, await preview(url));
      return;
    }

    if (path === '/clip/news-image') {
      const title = reqUrl.searchParams.get('title');
      const source = reqUrl.searchParams.get('source') ?? '';
      const link = reqUrl.searchParams.get('url') ?? '';
      if (!title) {
        sendJson(res, 400, { error: 'missing "title"' });
        return;
      }
      sendJson(res, 200, { image: await newsImage(title, source, link) });
      return;
    }

    // One Discover topic's news, shared by every client (news-feed.ts).
    // `refresh=1` pulls it anew; the daily preseed automation sends that.
    if (path === '/clip/news-feed') {
      const topic = reqUrl.searchParams.get('topic')?.trim();
      if (!topic) {
        sendJson(res, 400, { error: 'missing "topic"' });
        return;
      }
      const refresh = reqUrl.searchParams.get('refresh') === '1';
      try {
        sendJson(res, 200, await newsFeeds.get(topic, refresh));
      } catch (err) {
        sendJson(res, 502, { error: (err as Error).message });
      }
      return;
    }

    // Pages as markdown (read-pages.ts). GET ?url= (repeatable), or POST
    // { urls } to have them fetched, or { url, html } for a page the caller
    // has open. Both take maxCharacters and images.
    if (path === '/clip/read') {
      let body: {
        urls?: unknown;
        url?: unknown;
        html?: unknown;
        maxCharacters?: unknown;
        images?: unknown;
      };
      if (req.method === 'POST') {
        try {
          body = JSON.parse((await readBody(req, MAX_READ_BODY_BYTES)) || '{}');
        } catch (err) {
          if (err instanceof BodyTooLargeError) {
            sendJson(res, 413, { error: 'The page is too large' });
          } else {
            sendJson(res, 400, { error: 'Invalid JSON body' });
          }
          return;
        }
      } else {
        body = {
          urls: reqUrl.searchParams.getAll('url'),
          maxCharacters: reqUrl.searchParams.get('maxCharacters'),
          images: reqUrl.searchParams.get('images') === '1',
        };
      }
      const options = {
        maxCharacters: Number(body?.maxCharacters) || undefined,
        images: body?.images === true,
      };
      if (typeof body?.html === 'string') {
        if (typeof body.url !== 'string' || !isHttpUrl(body.url)) {
          sendJson(res, 400, { error: 'Invalid or missing "url"' });
          return;
        }
        sendJson(res, 200, {
          results: [readHtml(body.url, body.html, options)],
        });
        return;
      }
      const urls = body?.urls;
      if (
        !Array.isArray(urls) ||
        !urls.length ||
        urls.length > MAX_READ_URLS ||
        !urls.every(url => typeof url === 'string')
      ) {
        sendJson(res, 400, {
          error: `"urls" must be 1 to ${MAX_READ_URLS} addresses`,
        });
        return;
      }
      sendJson(res, 200, {
        results: await readPages(urls, options, { resolveUrl: articleUrl }),
      });
      return;
    }

    if (path === '/clip/image') {
      await sendImage(
        res,
        reqUrl.searchParams.get('url'),
        reqUrl.searchParams.get('mode') ?? 'card'
      );
      return;
    }

    // A YouTube video's captions for the web clipper, asked for with the
    // YouTube cookies of the browser the video is open in: without them
    // YouTube refuses this server's address (see youtube-captions.ts).
    if (path === '/clip/captions' && req.method === 'POST') {
      let body: { url?: unknown; cookies?: unknown };
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      const url = typeof body.url === 'string' ? body.url : null;
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid or missing "url"' });
        return;
      }
      try {
        sendJson(res, 200, await fetchYoutubeCaptions(url, body.cookies));
      } catch (err) {
        const status = err instanceof VideoDownloadError ? err.status : 500;
        sendJson(res, status, { error: (err as Error).message });
      }
      return;
    }

    // YouTube transcript: fetched server-side (the caption endpoints send no
    // CORS headers) and cached like renders — transcripts are immutable per
    // video, so the TTL cache mainly dedupes bursts.
    if (path === '/clip/transcript') {
      const url = reqUrl.searchParams.get('url');
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid or missing "url"' });
        return;
      }
      const key = `transcript ${url}`;
      const hit = transcriptCache.get(key);
      if (hit && Date.now() - hit.at < RESULT_TTL_MS) {
        sendJson(res, 200, hit.transcript);
        return;
      }
      let pending = transcriptInflight.get(key);
      if (!pending) {
        pending = fetchYoutubeTranscript(url)
          .then(transcript => {
            transcriptCache.set(key, { transcript, at: Date.now() });
            return transcript;
          })
          .finally(() => transcriptInflight.delete(key));
        transcriptInflight.set(key, pending);
      }
      try {
        sendJson(res, 200, await pending);
      } catch (err) {
        sendJson(res, 422, { error: (err as Error).message });
      }
      return;
    }

    // YouTube video backup: yt-dlp downloads the video (<= 720p mp4) and it is
    // streamed back for the app to store as an attachment blob. The title
    // rides in a header so the body stays the raw file.
    if (path === '/clip/video') {
      const url = reqUrl.searchParams.get('url');
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid or missing "url"' });
        return;
      }
      const requested = Number(reqUrl.searchParams.get('maxBytes'));
      const maxBytes =
        Number.isFinite(requested) && requested > 0
          ? Math.min(requested, DEFAULT_MAX_VIDEO_BYTES)
          : DEFAULT_MAX_VIDEO_BYTES;
      let video;
      try {
        video = await downloadYoutubeVideo(url, maxBytes);
      } catch (err) {
        const status = err instanceof VideoDownloadError ? err.status : 500;
        sendJson(res, status, { error: (err as Error).message });
        return;
      }
      sendVideo(res, video);
      return;
    }

    // The same download as a job, for the web clipper: it sends the YouTube
    // cookies of the browser the video is open in (YouTube refuses this
    // server's address unless signed in), and it cannot wait on one long
    // request. Start, ask until done, then fetch the file once.
    if (path === '/clip/video/jobs' && req.method === 'POST') {
      let body: { url?: unknown; maxBytes?: unknown; cookies?: unknown };
      try {
        body = JSON.parse((await readBody(req)) || '{}');
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      const url = typeof body.url === 'string' ? body.url : null;
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid or missing "url"' });
        return;
      }
      const requested = Number(body.maxBytes);
      const maxBytes =
        Number.isFinite(requested) && requested > 0
          ? Math.min(requested, DEFAULT_MAX_VIDEO_BYTES)
          : DEFAULT_MAX_VIDEO_BYTES;
      try {
        sendJson(res, 202, { id: startVideoJob(url, maxBytes, body.cookies) });
      } catch (err) {
        const status = err instanceof VideoDownloadError ? err.status : 500;
        sendJson(res, status, { error: (err as Error).message });
      }
      return;
    }
    const jobPath = /^\/clip\/video\/jobs\/([\w-]{1,64})(\/file)?$/.exec(path);
    if (jobPath) {
      const [, id, file] = jobPath;
      const job = videoJob(id);
      if (!job) {
        sendJson(res, 404, { error: 'No such video download' });
        return;
      }
      if (!file) {
        sendJson(
          res,
          200,
          job.state === 'done'
            ? { state: 'done', size: job.video.size, title: job.video.title }
            : job.state === 'failed'
              ? { state: 'failed', error: job.error }
              : { state: 'running' }
        );
        return;
      }
      const video = takeVideoJob(id);
      if (!video) {
        sendJson(res, 409, { error: 'The video is not ready' });
        return;
      }
      sendVideo(res, video);
      return;
    }

    if (path === '/clip/embeddable') {
      const url = reqUrl.searchParams.get('url');
      if (!isHttpUrl(url)) {
        sendJson(res, 400, { error: 'Invalid "url"' });
        return;
      }
      sendJson(res, 200, {
        embeddable: await isEmbeddable(url, asFetch({ maxBytes: 1 })),
      });
      return;
    }

    // Generic image proxy (replaces NotesGraph's /api/worker/image-proxy locally),
    // so og:images / favicons / card images all load without the backend.
    if (path === '/clip/image-proxy') {
      const target = reqUrl.searchParams.get('url');
      // A bookmark's card is this server's own image: render it here, as in
      // local dev its address is localhost, which the proxy refuses.
      if (target?.startsWith(`${BASE_URL}/clip/image?`)) {
        const own = new URL(target).searchParams;
        await sendImage(res, own.get('url'), own.get('mode') ?? 'card');
        return;
      }
      await proxyImage(target, res);
      return;
    }

    // Raw text proxy for crawlers (RSS / Atom / JSON feeds). Fetches
    // server-side so the frontend can read cross-origin feeds — e.g. a
    // YouTube channel's RSS — that send no CORS headers.
    if (path === '/clip/fetch') {
      await proxyFetch(reqUrl.searchParams.get('url'), req, res, {
        signedIn: () => hasSession(req, { appUrl: APP_URL }),
      });
      return;
    }

    // IMAP mailbox reader for the email crawler. Connects with the supplied
    // credentials (an app password) and returns recent message envelopes.
    if (path === '/clip/imap' && req.method === 'POST') {
      const {
        host,
        port,
        secure,
        user,
        pass,
        mailbox = 'INBOX',
        limit = 30,
      } = JSON.parse((await readBody(req)) || '{}') as {
        host?: string;
        port?: number;
        secure?: boolean;
        user?: string;
        pass?: string;
        mailbox?: string;
        limit?: number;
      };
      if (!host || !user || !pass) {
        sendJson(res, 400, { error: 'Missing host / user / pass' });
        return;
      }
      let address: string;
      try {
        address = await publicAddress(host);
      } catch (err) {
        sendJson(res, 502, { error: (err as Error).message });
        return;
      }
      const client = new ImapFlow({
        host: address,
        // The certificate is for the name, not the address.
        ...(isIP(host) ? {} : { servername: host }),
        port: port ?? 993,
        secure: secure ?? true,
        auth: { user, pass },
        logger: false,
      });
      const messages: Array<{
        uid: number;
        from: string;
        fromName: string;
        subject: string;
        date: number | null;
      }> = [];
      try {
        await client.connect();
        const lock = await client.getMailboxLock(mailbox);
        try {
          const total =
            typeof client.mailbox === 'object' ? client.mailbox.exists : 0;
          if (total > 0) {
            const start = Math.max(1, total - limit + 1);
            for await (const msg of client.fetch(`${start}:*`, {
              envelope: true,
              uid: true,
              internalDate: true,
            })) {
              const sender = msg.envelope?.from?.[0];
              // envelope.date may be a string or Date depending on the server;
              // normalize through the Date constructor.
              const rawDate = msg.envelope?.date ?? msg.internalDate;
              messages.push({
                uid: msg.uid,
                from: sender?.address ?? '',
                fromName: sender?.name ?? '',
                subject: msg.envelope?.subject ?? '(no subject)',
                date: rawDate ? new Date(rawDate).getTime() : null,
              });
            }
          }
        } finally {
          lock.release();
        }
        await client.logout();
      } catch (err) {
        try {
          client.close();
        } catch {
          // already closed
        }
        sendJson(res, 502, { error: (err as Error).message });
        return;
      }
      sendJson(res, 200, { messages: messages.reverse() });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: (err as Error).message });
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    console.error(err);
    try {
      res.writeHead(500, CORS);
      res.end();
    } catch {
      // response already sent
    }
  });
});

server.listen(PORT, () => {
  console.log(`link-card-server listening on ${BASE_URL}`);
});
