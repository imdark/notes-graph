import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Downloads a YouTube video with yt-dlp so a note can keep its own copy (the
 * "Back up video" action). The file is written to a temp dir; the caller
 * streams it back and then calls `cleanup`.
 *
 * Only YouTube video URLs are accepted, one download runs at a time, and the
 * result is capped at `maxBytes`: the sidecar is reachable without auth, so
 * it must not become a general-purpose downloader.
 */

export const DEFAULT_MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const TIMEOUT_MS = Number(process.env.CLIP_VIDEO_TIMEOUT ?? 15 * 60) * 1000;
const YT_DLP = process.env.YT_DLP_BIN ?? 'yt-dlp';

export class VideoDownloadError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export interface DownloadedVideo {
  path: string;
  title: string;
  size: number;
  cleanup: () => Promise<void>;
}

/** The 11-char id of a YouTube video URL (watch/shorts/live/embed/youtu.be). */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const valid = (id: string | null | undefined) =>
    id && /^[\w-]{11}$/.test(id) ? id : null;
  if (host === 'youtu.be') return valid(u.pathname.slice(1).split('/')[0]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return valid(u.searchParams.get('v'));
    return valid(
      u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/)?.[1]
    );
  }
  return null;
}

/** A browser cookie, as `chrome.cookies.getAll` gives it. */
export interface BrowserCookie {
  domain: string;
  name: string;
  value: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  hostOnly?: boolean;
  expirationDate?: number;
}

const COOKIE_DOMAIN_RE = /^\.?([a-z0-9-]+\.)*youtube\.com$/;
const MAX_COOKIES = 300;

/**
 * The caller's YouTube cookies as a Netscape cookie file for yt-dlp, or null
 * when there are none to use. YouTube answers a datacenter address with
 * "Sign in to confirm you're not a bot" unless the request is signed in, so
 * the web clipper sends the cookies of the browser the video is open in.
 *
 * Only youtube.com cookies are kept, and a field holding a tab or a line
 * break drops the cookie: each one is a line of tab-separated fields.
 */
export function netscapeCookieFile(cookies: unknown): string | null {
  if (!Array.isArray(cookies)) return null;
  const clean = (value: unknown) =>
    typeof value === 'string' && !/[\t\r\n]/.test(value) ? value : null;
  const lines: string[] = [];
  for (const raw of cookies.slice(0, MAX_COOKIES) as Partial<BrowserCookie>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const domain = clean(raw.domain)?.toLowerCase();
    const name = clean(raw.name);
    const value = clean(raw.value);
    const path = clean(raw.path ?? '/');
    if (!domain || !name || value === null || !path) continue;
    if (!COOKIE_DOMAIN_RE.test(domain)) continue;
    const expires =
      typeof raw.expirationDate === 'number' &&
      Number.isFinite(raw.expirationDate)
        ? Math.floor(raw.expirationDate)
        : 0; // a session cookie
    lines.push(
      [
        (raw.httpOnly ? '#HttpOnly_' : '') + domain,
        raw.hostOnly || !domain.startsWith('.') ? 'FALSE' : 'TRUE',
        path,
        raw.secure ? 'TRUE' : 'FALSE',
        String(expires),
        name,
        value,
      ].join('\t')
    );
  }
  if (lines.length === 0) return null;
  return `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`;
}

/**
 * yt-dlp arguments: at most 720p mp4 (video + m4a audio merged by ffmpeg),
 * falling back to a single progressive mp4. The id is passed as a canonical
 * watch URL so nothing from the caller's URL reaches yt-dlp.
 */
export function ytDlpArgs(
  videoId: string,
  dir: string,
  maxBytes: number,
  cookieFile?: string
) {
  return [
    '--no-playlist',
    '--no-progress',
    '--no-update',
    ...(cookieFile ? ['--cookies', cookieFile] : []),
    '--js-runtimes',
    'node',
    '-f',
    'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[ext=mp4]/b',
    '--merge-output-format',
    'mp4',
    '--max-filesize',
    String(maxBytes),
    '--no-simulate',
    '--print',
    'title',
    '-o',
    join(dir, 'video.%(ext)s'),
    '--',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

/** yt-dlp's last ERROR line as a reason a person can act on. */
export function downloadFailure(line: string): string {
  const reason = line
    .replace(/^ERROR:\s*/, '')
    .replace(/^\[youtube\] [\w-]+:\s*/, '');
  // yt-dlp follows this with advice about its own cookie flags.
  if (/Sign in to confirm/i.test(reason)) {
    return 'YouTube asked for a sign-in. Sign in to YouTube in this browser and clip the page again.';
  }
  return reason;
}

// One download at a time: each is CPU/bandwidth heavy on a small box.
let queue: Promise<unknown> = Promise.resolve();

/**
 * `cookies` is the caller's YouTube session (see netscapeCookieFile). It is
 * written to the download's temp dir, readable by this process only, and is
 * removed with the dir; it is never logged.
 */
export function downloadYoutubeVideo(
  url: string,
  maxBytes = DEFAULT_MAX_VIDEO_BYTES,
  cookies?: unknown
): Promise<DownloadedVideo> {
  const videoId = youtubeVideoId(url);
  if (!videoId) {
    return Promise.reject(
      new VideoDownloadError('Not a YouTube video link', 400)
    );
  }
  const cookieFile = netscapeCookieFile(cookies);
  const run = queue.then(() => download(videoId, maxBytes, cookieFile));
  queue = run.catch(() => undefined);
  return run;
}

/**
 * A download started by one request and collected by later ones. The web
 * clipper's background worker is stopped by the browser when a response
 * takes more than 30 seconds to arrive, and a download takes longer, so it
 * starts a job and asks how it is going instead of waiting on one request.
 */
export type VideoJob =
  | { state: 'running' }
  | { state: 'done'; video: DownloadedVideo }
  | { state: 'failed'; error: string; status: number };

const JOB_TTL_MS = 10 * 60 * 1000;
const MAX_JOBS = 20;
const jobs = new Map<string, VideoJob>();

/** Starts a download and returns the id to ask about it with. */
export function startVideoJob(
  url: string,
  maxBytes?: number,
  cookies?: unknown,
  run: typeof downloadYoutubeVideo = downloadYoutubeVideo
): string {
  if (!youtubeVideoId(url)) {
    throw new VideoDownloadError('Not a YouTube video link', 400);
  }
  if (jobs.size >= MAX_JOBS) {
    throw new VideoDownloadError('Too many video downloads in progress', 429);
  }
  const id = randomUUID();
  jobs.set(id, { state: 'running' });
  // A finished job nobody collects is dropped, and its file with it.
  const expire = () => {
    const timer = setTimeout(
      () => void takeVideoJob(id)?.cleanup(),
      JOB_TTL_MS
    );
    timer.unref?.();
  };
  run(url, maxBytes, cookies).then(
    video => {
      jobs.set(id, { state: 'done', video });
      expire();
    },
    (err: unknown) => {
      jobs.set(id, {
        state: 'failed',
        error: err instanceof Error ? err.message : String(err),
        status: err instanceof VideoDownloadError ? err.status : 500,
      });
      expire();
    }
  );
  return id;
}

export function videoJob(id: string): VideoJob | undefined {
  return jobs.get(id);
}

/** Removes the job; a finished one's video is returned for the caller to send. */
export function takeVideoJob(id: string): DownloadedVideo | undefined {
  const job = jobs.get(id);
  if (!job || job.state === 'running') return undefined;
  jobs.delete(id);
  return job.state === 'done' ? job.video : undefined;
}

async function download(
  videoId: string,
  maxBytes: number,
  cookieFile: string | null = null
): Promise<DownloadedVideo> {
  const dir = await mkdtemp(join(tmpdir(), 'ng-video-'));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    let cookiePath: string | undefined;
    if (cookieFile) {
      cookiePath = join(dir, 'cookies.txt');
      await writeFile(cookiePath, cookieFile, { mode: 0o600 });
    }
    const { stdout, stderr, code } = await exec(
      YT_DLP,
      ytDlpArgs(videoId, dir, maxBytes, cookiePath)
    );
    // The session is needed for the download only.
    if (cookiePath) await rm(cookiePath, { force: true });
    const file = (await readdir(dir)).find(name => name.endsWith('.mp4'));
    if (code === 0 && !file) {
      // `--print` makes yt-dlp quiet, so a download skipped by
      // --max-filesize shows only as a clean exit that left no file.
      throw new VideoDownloadError(
        'Video is larger than the workspace file limit',
        413
      );
    }
    if (code !== 0 || !file) {
      const reason =
        stderr
          .split('\n')
          .map(line => line.trim())
          .findLast(line => line.startsWith('ERROR')) ??
        `yt-dlp exited with ${code}`;
      throw new VideoDownloadError(downloadFailure(reason), 422);
    }
    const path = join(dir, file);
    const { size } = await stat(path);
    if (size > maxBytes) {
      throw new VideoDownloadError(
        'Video is larger than the workspace file limit',
        413
      );
    }
    const title = stdout.split('\n')[0]?.trim() || videoId;
    return { path, title, size, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

function exec(
  cmd: string,
  args: string[]
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => (stdout += chunk));
    child.stderr.on('data', chunk => (stderr += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('error', err => {
      clearTimeout(timer);
      reject(
        new VideoDownloadError(`Could not run yt-dlp: ${err.message}`, 500)
      );
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}
