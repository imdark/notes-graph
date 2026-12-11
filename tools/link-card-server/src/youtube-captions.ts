import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  downloadFailure,
  netscapeCookieFile,
  VideoDownloadError,
  youtubeVideoId,
} from './youtube-video';

/**
 * A YouTube video's captions, fetched with yt-dlp as the person asking.
 *
 * `/clip/transcript` asks YouTube's own endpoints from this server, which
 * YouTube answers with "Sign in to confirm you're not a bot". The web clipper
 * has the video open in a signed-in browser, so it sends that browser's
 * youtube.com cookies (as it does for the video's download) and yt-dlp asks
 * with them. The cookies are used for the one request and deleted.
 */

const YT_DLP = process.env.YT_DLP_BIN ?? 'yt-dlp';
// The clipper's background worker is stopped when a request goes 30 seconds
// without an answer, so this one answers, with a failure if need be, before.
const TIMEOUT_MS = Number(process.env.CLIP_CAPTIONS_TIMEOUT ?? 25) * 1000;

export interface CaptionSegment {
  /** Start time in seconds. */
  start: number;
  text: string;
}

export interface VideoCaptions {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  durationSeconds?: number;
  /** The captions file's language code, e.g. "en" or "en-orig". */
  language: string;
  segments: CaptionSegment[];
}

/**
 * yt-dlp arguments: English captions as WebVTT, a person's over YouTube's
 * automatic ones, and no video. The id is passed as a canonical watch URL so
 * nothing from the caller's URL reaches yt-dlp.
 */
export function captionsArgs(
  videoId: string,
  dir: string,
  cookieFile?: string
): string[] {
  return [
    '--no-playlist',
    '--no-progress',
    '--no-update',
    '--no-warnings',
    ...(cookieFile ? ['--cookies', cookieFile] : []),
    '--js-runtimes',
    'node',
    '--skip-download',
    '--write-subs',
    '--write-auto-subs',
    '--sub-langs',
    'en,en-orig,en-US,en-GB',
    '--sub-format',
    'vtt',
    '--no-simulate',
    '--print',
    'title',
    '--print',
    'channel',
    '--print',
    'duration',
    '-o',
    join(dir, 'subs.%(ext)s'),
    '--',
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&amp;': '&',
};

/**
 * A captions file (WebVTT) as segments. YouTube's automatic captions show
 * each line again in the next cue as it scrolls up: a line the same as the
 * one before it is dropped. Timing tags inside a line are removed.
 */
export function parseVtt(vtt: string): CaptionSegment[] {
  const segments: CaptionSegment[] = [];
  let start: number | null = null;
  let last = '';
  for (const raw of vtt.split(/\r?\n/)) {
    const time = /^(?:(\d+):)?(\d\d):(\d\d)[.,]\d+\s+-->/.exec(raw);
    if (time) {
      start =
        Number(time[1] ?? 0) * 3600 + Number(time[2]) * 60 + Number(time[3]);
      continue;
    }
    if (start === null) continue;
    const text = raw
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:nbsp|lt|gt|quot|#39|amp);/g, entity => ENTITIES[entity])
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === last) continue;
    last = text;
    segments.push({ start, text });
  }
  return segments;
}

/** Of the captions files yt-dlp wrote, plain "en" first. */
export function pickCaptionsFile(names: string[]): string | null {
  const files = names.filter(name => /^subs\..+\.vtt$/.test(name)).sort();
  return files.find(name => name === 'subs.en.vtt') ?? files[0] ?? null;
}

type Exec = (
  cmd: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string; code: number | null }>;

/**
 * Rejects with a VideoDownloadError whose message says why there are none:
 * the video has no English captions, YouTube asked for a sign-in, or yt-dlp
 * failed.
 */
export async function fetchYoutubeCaptions(
  url: string,
  cookies?: unknown,
  run: Exec = exec
): Promise<VideoCaptions> {
  const videoId = youtubeVideoId(url);
  if (!videoId) throw new VideoDownloadError('Not a YouTube video link', 400);
  const cookieFile = netscapeCookieFile(cookies);
  const dir = await mkdtemp(join(tmpdir(), 'ng-captions-'));
  try {
    let cookiePath: string | undefined;
    if (cookieFile) {
      cookiePath = join(dir, 'cookies.txt');
      await writeFile(cookiePath, cookieFile, { mode: 0o600 });
    }
    const { stdout, stderr, code } = await run(
      YT_DLP,
      captionsArgs(videoId, dir, cookiePath)
    );
    // yt-dlp fails when any one track does (YouTube rate-limits them one by
    // one): a captions file it did write is used all the same.
    const file = pickCaptionsFile(await readdir(dir));
    const segments = file
      ? parseVtt(await readFile(join(dir, file), 'utf8'))
      : [];
    if (code !== 0 && segments.length === 0) {
      const reason =
        stderr
          .split('\n')
          .map(line => line.trim())
          .findLast(line => line.startsWith('ERROR')) ??
        (code === null
          ? 'YouTube took too long to answer'
          : `yt-dlp exited with ${code}`);
      throw new VideoDownloadError(downloadFailure(reason), 422);
    }
    if (!file || segments.length === 0) {
      throw new VideoDownloadError('The video has no English captions', 422);
    }
    const [title, channel, duration] = stdout.split('\n').map(s => s.trim());
    return {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: title || videoId,
      channel: channel && channel !== 'NA' ? channel : '',
      durationSeconds: Number(duration) || undefined,
      language: file.slice('subs.'.length, -'.vtt'.length),
      segments,
    };
  } finally {
    // The session with it.
    await rm(dir, { recursive: true, force: true });
  }
}

const exec: Exec = (cmd, args) =>
  new Promise((resolve, reject) => {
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
