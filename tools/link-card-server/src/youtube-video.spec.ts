import { describe, expect, test, vi } from 'vitest';

import {
  type DownloadedVideo,
  downloadFailure,
  netscapeCookieFile,
  startVideoJob,
  takeVideoJob,
  VideoDownloadError,
  videoJob,
  ytDlpArgs,
} from './youtube-video';

describe('the caller’s YouTube cookies', () => {
  test('become a cookie file yt-dlp reads', () => {
    const file = netscapeCookieFile([
      {
        domain: '.youtube.com',
        name: 'SID',
        value: 'abc',
        path: '/',
        secure: true,
        httpOnly: true,
        expirationDate: 1800000000.5,
      },
      { domain: 'www.youtube.com', name: 'PREF', value: 'f=1', hostOnly: true },
    ]);
    expect(file).toBe(
      '# Netscape HTTP Cookie File\n' +
        '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\tSID\tabc\n' +
        'www.youtube.com\tFALSE\t/\tFALSE\t0\tPREF\tf=1\n'
    );
  });

  test('cookies of other sites are left out', () => {
    expect(
      netscapeCookieFile([
        { domain: '.google.com', name: 'SID', value: 'x' },
        { domain: 'notyoutube.com', name: 'a', value: 'x' },
        { domain: 'youtube.com.evil.test', name: 'a', value: 'x' },
      ])
    ).toBeNull();
  });

  test('a value that would add a line or a field drops the cookie', () => {
    expect(
      netscapeCookieFile([
        { domain: '.youtube.com', name: 'a', value: 'x\n.evil.test\tTRUE' },
        { domain: '.youtube.com', name: 'b\tc', value: 'x' },
        { domain: '.youtube.com', name: 'ok', value: 'fine' },
      ])
    ).toBe(
      '# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tFALSE\t0\tok\tfine\n'
    );
  });

  test('nothing usable is no file at all', () => {
    expect(netscapeCookieFile(undefined)).toBeNull();
    expect(netscapeCookieFile('SID=abc')).toBeNull();
    expect(netscapeCookieFile([null, 3, {}])).toBeNull();
  });

  test('yt-dlp is given the file only when there is one', () => {
    expect(ytDlpArgs('Q0jqfKUnQQk', '/tmp/d', 100)).not.toContain('--cookies');
    const args = ytDlpArgs('Q0jqfKUnQQk', '/tmp/d', 100, '/tmp/d/cookies.txt');
    expect(args[args.indexOf('--cookies') + 1]).toBe('/tmp/d/cookies.txt');
    // The video is still named by its id alone.
    expect(args.at(-1)).toBe('https://www.youtube.com/watch?v=Q0jqfKUnQQk');
  });
});

test('the bot check is reported as something to do about it', () => {
  expect(
    downloadFailure(
      'ERROR: [youtube] Q0jqfKUnQQk: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.'
    )
  ).toBe(
    'YouTube asked for a sign-in. Sign in to YouTube in this browser and clip the page again.'
  );
  expect(
    downloadFailure('ERROR: [youtube] Q0jqfKUnQQk: Video unavailable')
  ).toBe('Video unavailable');
});

describe('a download job', () => {
  const url = 'https://www.youtube.com/watch?v=Q0jqfKUnQQk';
  const video = (): DownloadedVideo => ({
    path: '/tmp/d/video.mp4',
    title: 'A video',
    size: 10,
    cleanup: vi.fn(async () => {}),
  });

  test('runs after the request that started it has been answered', async () => {
    let finish!: (video: DownloadedVideo) => void;
    const cookies = [{ domain: '.youtube.com', name: 'SID', value: 'abc' }];
    const download = vi.fn(
      () => new Promise<DownloadedVideo>(resolve => (finish = resolve))
    );
    const id = startVideoJob(url, 100, cookies, download);
    expect(download).toHaveBeenCalledWith(url, 100, cookies);
    expect(videoJob(id)).toEqual({ state: 'running' });
    // Not ready: asking for the file leaves the job running.
    expect(takeVideoJob(id)).toBeUndefined();
    expect(videoJob(id)).toEqual({ state: 'running' });

    const done = video();
    finish(done);
    await Promise.resolve();
    expect(videoJob(id)).toEqual({ state: 'done', video: done });
    // The file is handed over once.
    expect(takeVideoJob(id)).toBe(done);
    expect(videoJob(id)).toBeUndefined();
  });

  test('keeps the reason a download failed', async () => {
    const id = startVideoJob(url, 100, undefined, () =>
      Promise.reject(new VideoDownloadError('Video unavailable', 422))
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(videoJob(id)).toEqual({
      state: 'failed',
      error: 'Video unavailable',
      status: 422,
    });
    expect(takeVideoJob(id)).toBeUndefined();
    expect(videoJob(id)).toBeUndefined();
  });

  test('a finished video nobody collects is removed', async () => {
    vi.useFakeTimers();
    try {
      const done = video();
      const id = startVideoJob(url, 100, undefined, async () => done);
      await vi.advanceTimersByTimeAsync(0);
      expect(videoJob(id)?.state).toBe('done');
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(videoJob(id)).toBeUndefined();
      expect(done.cleanup).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('is not started for a link that is not a YouTube video', () => {
    expect(() => startVideoJob('https://example.com/watch?v=x')).toThrow(
      'Not a YouTube video link'
    );
  });
});
