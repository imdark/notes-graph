import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import test from 'ava';

import { profileFor } from '../agent-profiles';
import { RENDER_PROFILE_PY } from '../media-profiles';

const dir = mkdtempSync(path.join(tmpdir(), 'media-profiles-'));
test.after.always(() => rmSync(dir, { recursive: true, force: true }));

const has = (command: string, ...args: string[]) =>
  spawnSync(command, args).status === 0;
const canRender = has('ffmpeg', '-version') && has('python3', '--version');

// Stands in for video-use's render.py: the functions the wrapper replaces,
// and a main that encodes one segment with the filter it is given.
const FAKE_RENDER = `
import os, subprocess, sys
def is_portrait_source(video): return "FAKE_PORTRAIT" in os.environ
def extract_segment(source, start, duration, grade, out, preview=False):
    scale = "scale=-2:1920" if is_portrait_source(source) else "scale=1920:-2"
    vf = scale + ("," + grade if grade else "")
    print("vf " + vf)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", source, "-t", str(duration), "-vf", vf, "-pix_fmt", "yuv420p", out], check=True)
def main():
    extract_segment("testsrc=size=640x360:rate=10", 0, 1, "hue=s=0", sys.argv[3], preview="--preview" in sys.argv)
`;

const render = (env: Record<string, string>, seconds = 1) => {
  const job = mkdtempSync(path.join(dir, 'job-'));
  const helpers = path.join(job, 'video-use/helpers');
  const bin = path.join(job, 'video-use/.venv/bin');
  mkdirSync(helpers, { recursive: true });
  mkdirSync(bin, { recursive: true });
  // Linked footage and a transcript without words: the cut-list check passes.
  mkdirSync(path.join(job, 'edit/transcripts'), { recursive: true });
  mkdirSync(path.join(job, 'footage'));
  const source = path.join(job, 'footage/a.mp4');
  writeFileSync(source, '');
  writeFileSync(
    path.join(job, 'edit/transcripts/a.json'),
    JSON.stringify({ words: [] })
  );
  writeFileSync(path.join(helpers, 'render.py'), FAKE_RENDER);
  writeFileSync(path.join(bin, 'python'), '#!/bin/sh\nexec python3 "$@"\n', {
    mode: 0o755,
  });
  writeFileSync(
    path.join(job, 'edit/edl.json'),
    JSON.stringify({
      sources: { a: source },
      ranges: [{ source: 'a', start: 0, end: seconds }],
    })
  );
  const tool = profileFor('video-editor')!.automation.tools.find(
    item => item.name === 'render'
  )!;
  const command = tool.run
    .replaceAll('{job_dir}', job)
    .replaceAll('{cache}', job);
  const { status, stdout, stderr } = spawnSync('bash', ['-c', command], {
    env: { ...process.env, ...env },
  });
  return { status, output: `${stdout}${stderr}`, job };
};

const frameOf = (file: string) =>
  execFileSync('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0',
    file,
  ])
    .toString()
    .trim();

test('the render wrapper has no single quote to end its shell quoting', t => {
  t.false(RENDER_PROFILE_PY.includes("'"));
});

(canRender ? test : test.skip)(
  'the editor renders to the profile frame, cropped or padded',
  t => {
    const reels = render({ ARG_PROFILE: 'reels' });
    t.is(reels.status, 0, reels.output);
    t.is(frameOf(path.join(reels.job, 'edit/final.mp4')), '1080,1920');
    // Scaled by height first, framed, and only then graded.
    t.regex(reels.output, /vf scale=-2:1920,scale=1080:1920.*crop=.*,hue=s=0/);

    const square = render({
      ARG_PROFILE: 'square',
      ARG_FIT: 'pad',
      ARG_PREVIEW: '1',
    });
    t.is(square.status, 0, square.output);
    t.is(frameOf(path.join(square.job, 'edit/preview.mp4')), '1080,1080');
    t.regex(square.output, /pad=1080:1080/);
    t.regex(square.output, /the file size is checked on the final/);

    // A portrait source in a wide frame is scaled by width, not height.
    const linkedin = render({ ARG_PROFILE: 'linkedin', FAKE_PORTRAIT: '1' });
    t.is(linkedin.status, 0, linkedin.output);
    t.regex(linkedin.output, /vf scale=1920:-2,scale=1920:1080/);
  }
);

(canRender ? test : test.skip)(
  'a cut over the limit stops before rendering',
  t => {
    const { status, output } = render({ ARG_PROFILE: 'shorts' }, 200);
    t.not(status, 0);
    t.regex(output, /runs 200\.00 s, shorts takes at most 180 s: cut 20\.00 s/);
    t.notRegex(output, /vf /);
    t.regex(render({ ARG_PROFILE: 'vine' }).output, /unknown profile: vine/);
    t.regex(render({ ARG_FIT: 'pad' }).output, /fit needs a profile/);
  }
);
