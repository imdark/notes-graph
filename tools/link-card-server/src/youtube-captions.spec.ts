import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, test } from 'vitest';

import {
  captionsArgs,
  fetchYoutubeCaptions,
  parseVtt,
  pickCaptionsFile,
} from './youtube-captions';

// YouTube's automatic captions: each line shows again in the next cue.
const VTT = [
  'WEBVTT',
  'Kind: captions',
  'Language: en',
  '',
  '00:00:00.000 --> 00:00:01.110 align:start position:0%',
  ' ',
  'Most<00:00:00.240><c> people</c><00:00:00.400><c> don&#39;t</c>',
  '',
  '00:00:01.110 --> 00:00:01.120 align:start position:0%',
  "Most people don't",
  ' ',
  '',
  '00:00:01.120 --> 00:00:02.590 align:start position:0%',
  "Most people don't",
  'realize<00:00:01.280><c> Q&amp;A</c>',
  '',
  '01:00:02.590 --> 01:00:02.600 align:start position:0%',
  'realize Q&A',
  'the end',
  '',
].join('\n');

describe('a captions file', () => {
  test('gives each line once, without tags or entities, at its time', () => {
    expect(parseVtt(VTT)).toEqual([
      { start: 0, text: "Most people don't" },
      { start: 1, text: 'realize Q&A' },
      { start: 3602, text: 'the end' },
    ]);
  });

  test('written by a person, with minutes only and Windows line ends', () => {
    expect(
      parseVtt('WEBVTT\r\n\r\n1\r\n01:05.000 --> 01:07.000\r\nHello.\r\n')
    ).toEqual([{ start: 65, text: 'Hello.' }]);
  });

  test('nothing before the first time is taken for speech', () => {
    expect(parseVtt('WEBVTT\nKind: captions\nNOTE hi\n')).toEqual([]);
  });

  test('plain English is picked over a variant', () => {
    expect(
      pickCaptionsFile(['cookies.txt', 'subs.en-orig.vtt', 'subs.en.vtt'])
    ).toBe('subs.en.vtt');
    expect(pickCaptionsFile(['subs.en-GB.vtt'])).toBe('subs.en-GB.vtt');
    expect(pickCaptionsFile(['cookies.txt'])).toBeNull();
  });
});

describe('asking yt-dlp', () => {
  test('asks for captions only, never the video, with the session', () => {
    const args = captionsArgs('dQw4w9WgXcQ', '/tmp/d', '/tmp/d/cookies.txt');
    expect(args).toContain('--skip-download');
    expect(args).toContain('--write-auto-subs');
    expect(
      args.slice(args.indexOf('--cookies'), args.indexOf('--cookies') + 2)
    ).toEqual(['--cookies', '/tmp/d/cookies.txt']);
    expect(args.at(-1)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(captionsArgs('dQw4w9WgXcQ', '/tmp/d')).not.toContain('--cookies');
  });

  const outDir = (args: string[]) => dirname(args[args.indexOf('-o') + 1]);
  const cookies = [{ domain: '.youtube.com', name: 'SID', value: 'abc' }];

  test('captions come back with the title, and the session is deleted', async () => {
    let dir = '';
    let sent = '';
    const got = await fetchYoutubeCaptions(
      'https://youtu.be/dQw4w9WgXcQ?t=4',
      cookies,
      async (_cmd, args) => {
        dir = outDir(args);
        sent = readFileSync(join(dir, 'cookies.txt'), 'utf8');
        writeFileSync(join(dir, 'subs.en.vtt'), VTT);
        return { stdout: 'A Talk\nSome Channel\n125\n', stderr: '', code: 0 };
      }
    );
    expect(sent).toContain('SID\tabc');
    expect(got).toEqual({
      videoId: 'dQw4w9WgXcQ',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'A Talk',
      channel: 'Some Channel',
      durationSeconds: 125,
      language: 'en',
      segments: parseVtt(VTT),
    });
    expect(existsSync(dir)).toBe(false);
  });

  test('a track YouTube rate-limits does not lose the one that came', async () => {
    const got = await fetchYoutubeCaptions(
      'https://youtu.be/dQw4w9WgXcQ',
      cookies,
      async (_cmd, args) => {
        writeFileSync(join(outDir(args), 'subs.en.vtt'), VTT);
        return {
          stdout: 'A Talk\nSome Channel\n125\n',
          stderr:
            "ERROR: Unable to download video subtitles for 'en-de': HTTP Error 429: Too Many Requests",
          code: 1,
        };
      }
    );
    expect(got.title).toBe('A Talk');
    expect(got.segments).toEqual(parseVtt(VTT));
  });

  test('only plain English tracks are asked for, not translations', () => {
    const args = captionsArgs('dQw4w9WgXcQ', '/tmp/d');
    expect(args[args.indexOf('--sub-langs') + 1]).toBe(
      'en,en-orig,en-US,en-GB'
    );
  });

  test('a video with no captions says so', async () => {
    await expect(
      fetchYoutubeCaptions(
        'https://youtu.be/dQw4w9WgXcQ',
        cookies,
        async () => ({
          stdout: 'A Talk\nNA\nNA\n',
          stderr: '',
          code: 0,
        })
      )
    ).rejects.toMatchObject({
      message: 'The video has no English captions',
      status: 422,
    });
  });

  test('the bot check is reported as something to do about it', async () => {
    let dir = '';
    await expect(
      fetchYoutubeCaptions(
        'https://youtu.be/dQw4w9WgXcQ',
        undefined,
        async (_c, args) => {
          dir = outDir(args);
          return {
            stdout: '',
            stderr:
              'ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you’re not a bot. Use --cookies',
            code: 1,
          };
        }
      )
    ).rejects.toMatchObject({
      message: expect.stringMatching(/^YouTube asked for a sign-in/),
      status: 422,
    });
    expect(existsSync(dir)).toBe(false);
  });

  test('a yt-dlp that had to be stopped is a slow YouTube', async () => {
    await expect(
      fetchYoutubeCaptions(
        'https://youtu.be/dQw4w9WgXcQ',
        undefined,
        async () => ({
          stdout: '',
          stderr: '',
          code: null,
        })
      )
    ).rejects.toMatchObject({ message: 'YouTube took too long to answer' });
  });

  test('anything but a YouTube video is refused', async () => {
    await expect(
      fetchYoutubeCaptions('https://example.com/watch?v=dQw4w9WgXcQ')
    ).rejects.toMatchObject({ status: 400 });
  });
});
