import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test, { type ExecutionContext } from 'ava';

import { profileFor } from '../agent-profiles';
import { CUT_REPORT_SCRIPT, EDL_LINT_SCRIPT } from '../video-editor-scripts';

const RENDER = profileFor('video-editor')!.automation.tools.find(
  tool => tool.name === 'render'
)!;

// A stand-in media file holds its duration on line 1 and its peak on line 2.
// As in a real render, its picture ends a little before its sound.
const FFPROBE = `#!/bin/sh
for last; do :; done
case "$*" in
  *v:0*) head -1 "$last" | awk '{ print $1 - 0.08 }';;
  *) head -1 "$last";;
esac
`;
const FFMPEG = `#!/bin/sh
while [ "$1" != -i ]; do shift; done
peak="$(sed -n 2p "$2")"
case "$*" in
  *volumedetect*) [ -n "$peak" ] && echo "[x] max_volume: $peak dB";;
  *ebur128*) [ -n "$peak" ] && printf 'Summary:\\n    I:   %s LUFS\\n    Peak:  -1.2 dBFS\\n' "\${LUFS:--14.1}";;
esac
exit 0
`;
// Segments come out 0.02 s longer than asked, as frame rounding does.
const RENDER_PY = `
import json, os, sys
edl = json.load(open(sys.argv[1]))
out = sys.argv[sys.argv.index("-o") + 1]
segs = "clips_preview" if "--preview" in sys.argv else "clips_graded"
os.makedirs(segs, exist_ok=True)
total = 0
for i, r in enumerate(edl["ranges"]):
    d = r["end"] - r["start"] + 0.02
    total += d
    open(f"{segs}/seg_{i:02d}_{r['source']}.mp4", "w").write(f"{d}\\n-3.0\\n")
open(out, "w").write(f"{os.environ.get('RENDERED') or total}\\n-3.0\\n")
`;
const TIMELINE_VIEW = `
import os, sys
if os.environ.get("NO_STRIP"):
    sys.exit("PIL is missing")
# The picture ends 0.08 s before the sound; its last frame starts 0.04 s earlier.
if float(sys.argv[3]) > float(open(sys.argv[1]).readline()) - 0.12:
    sys.exit("no frame there")
open(sys.argv[sys.argv.index("-o") + 1], "w").write(" ".join(sys.argv[2:4]))
`;

const word = (text: string, start: number, end: number, type = 'word') => ({
  text,
  start,
  end,
  type,
});
const WORDS = [
  word('hello', 1, 1.4),
  word(' ', 1.4, 1.5, 'spacing'),
  word('there', 1.5, 2),
  word('(laughs)', 2.2, 3, 'audio_event'),
  word('goodbye', 4, 4.6),
];

interface Range {
  source?: string;
  start: unknown;
  end: unknown;
  hold?: string;
}

/** A run with clip.mp4 linked and transcribed. */
function setUp(t: ExecutionContext) {
  const root = mkdtempSync(join(tmpdir(), 'video-render-'));
  t.teardown(() => rmSync(root, { recursive: true, force: true }));
  const at = (...path: string[]) => join(root, ...path);
  for (const dir of [
    'bin',
    'clips',
    'job/edit/transcripts',
    'cache/video-use/helpers',
    'cache/video-use/.venv/bin',
  ]) {
    mkdirSync(at(dir), { recursive: true });
  }
  const executable = { mode: 0o755 };
  writeFileSync(at('bin/ffprobe'), FFPROBE, executable);
  writeFileSync(at('bin/ffmpeg'), FFMPEG, executable);
  writeFileSync(
    at('cache/video-use/.venv/bin/python'),
    '#!/bin/sh\nexec python3 "$@"\n',
    executable
  );
  writeFileSync(at('cache/video-use/helpers/render.py'), RENDER_PY);
  writeFileSync(at('cache/video-use/helpers/timeline_view.py'), TIMELINE_VIEW);
  const clip = at('clips/clip.mp4');
  writeFileSync(clip, '10\n-3.0\n');
  symlinkSync(at('clips'), at('job/footage'));
  const transcript = at('job/edit/transcripts/clip.json');
  writeFileSync(transcript, JSON.stringify({ words: WORDS }));

  /** Save the EDL and call render as the runner does. */
  const render = (
    ranges: Range[],
    {
      sources = { clip } as Record<string, string>,
      env = {} as Record<string, string>,
    } = {}
  ) => {
    writeFileSync(
      at('job/edit/edl.json'),
      JSON.stringify({
        version: 1,
        sources,
        ranges: ranges.map(r => ({ source: 'clip', ...r })),
      })
    );
    const command = RENDER.run
      .replaceAll('{job_dir}', at('job'))
      .replaceAll('{cache}', at('cache'));
    const done = spawnSync('sh', ['-c', command], {
      encoding: 'utf8',
      env: {
        PATH: `${at('bin')}:${process.env.PATH}`,
        HOME: root,
        LANG: 'C.UTF-8',
        ARG_PREVIEW: '1',
        ...env,
      },
    });
    return { code: done.status, output: done.stdout + done.stderr };
  };
  const rendered = () => existsSync(at('job/edit/preview.mp4'));
  return { at, clip, transcript, render, rendered };
}

const GOOD: Range[] = [
  { start: 0.95, end: 2.08 },
  { start: 3.9, end: 4.7 },
];

test('render waits for the "Approve" option', t => {
  t.deepEqual(profileFor('video-editor')!.gates, [
    { tool: `mcp__automation__${RENDER.name}`, answer: 'Approve' },
    { tool: 'mcp__automation__render_clips', answer: 'Approve' },
  ]);
  t.deepEqual(
    profileFor('video-editor', [], 'read')!.gates,
    profileFor('video-editor')!.gates
  );
});

test('the scripts survive the shell quotes and the runner placeholders', t => {
  for (const script of [EDL_LINT_SCRIPT, CUT_REPORT_SCRIPT]) {
    t.false(script.includes("'"));
    t.notRegex(
      script,
      /\{(job_id|job_short|job_dir|prompt_file|branch|repo|base_branch|cache)\}/
    );
  }
});

test('a good EDL renders, with a filmstrip per cut and the numbers', t => {
  const { at, render } = setUp(t);
  mkdirSync(at('job/edit/verify'));
  writeFileSync(at('job/edit/verify/preview_cut_07.png'), 'from last time');
  const { code, output } = render(GOOD);
  t.is(code, 0, output);
  // The cut is where the rendered segment ends (1.15), not the EDL's 1.13.
  t.regex(output, /cut 1 at 1\.15 s, clip to clip: .*preview_cut_01\.png/);
  t.deepEqual(readdirSync(at('job/edit/verify')), ['preview_cut_01.png']);
  t.regex(output, /duration: 1\.97 s, EDL 1\.93 s\n/);
  t.regex(output, /loudness: -14\.1 LUFS, true peak -1\.2 dBFS/);
  t.notRegex(output, /CHECK:/);
});

test('an edge inside a word is refused, naming the word', t => {
  const { render, rendered } = setUp(t);
  const { code, output } = render([
    { start: 1.2, end: 2.08 },
    { start: 3.9, end: 4.3 },
  ]);
  t.is(code, 1);
  t.regex(output, /range 1 .*start cuts inside "hello" \(1\.000-1\.400\)/);
  t.regex(output, /range 2 .*end cuts inside "goodbye"/);
  t.false(rendered());
});

test('padding is held to 30-200 ms, both ends included', t => {
  const { render, rendered } = setUp(t);
  const tight = render([{ start: 0.99, end: 2.02 }]);
  t.is(tight.code, 1);
  t.regex(tight.output, /start leaves 10 ms before "hello".*0\.800-0\.970/);
  t.regex(tight.output, /end leaves 20 ms after "there".*2\.030-2\.200/);
  const loose = render([{ start: 0.5, end: 2.5 }]);
  t.is(loose.code, 1);
  t.regex(loose.output, /start leaves 500 ms/);
  t.regex(loose.output, /end leaves 500 ms/);
  t.false(rendered());
  t.is(render([{ start: 0.97, end: 2.2 }]).code, 0);
});

test('a hold lifts the upper limit only', t => {
  const { render } = setUp(t);
  const held = render([{ start: 0.95, end: 3.2, hold: 'let the laugh land' }]);
  t.is(held.code, 0, held.output);
  t.regex(held.output, /holds 1200 ms after "there": let the laugh land/);
  t.is(render([{ start: 0.99, end: 2.08, hold: 'x' }]).code, 1);
  t.is(render([{ start: 1.2, end: 2.08, hold: 'x' }]).code, 1);
});

test('a source outside the footage folder is refused', t => {
  const { at, clip, render, rendered } = setUp(t);
  const outside = at('elsewhere.mp4');
  writeFileSync(outside, '10\n-3.0\n');
  mkdirSync(at('clips-old'));
  writeFileSync(at('clips-old/clip.mp4'), '10\n-3.0\n');
  for (const [path, why] of [
    [outside, /outside the footage folder/],
    [at('clips-old/clip.mp4'), /outside the footage folder/],
    [`${at('job/footage')}/../elsewhere.mp4`, /outside the footage folder/],
    [at('clips/gone.mp4'), /no such file/],
    ['footage/clip.mp4', /must be absolute/],
  ] as const) {
    const { code, output } = render(GOOD, { sources: { clip: path } });
    t.is(code, 1, path);
    t.regex(output, why, path);
  }
  t.false(rendered());
  t.is(render(GOOD, { sources: { clip } }).code, 0);
  t.is(render(GOOD, { sources: { clip: at('job/footage/clip.mp4') } }).code, 0);
});

test('a clip linked into the footage folder is inside it', t => {
  const { at, render } = setUp(t);
  writeFileSync(at('raw-0412.mp4'), '10\n-3.0\n');
  rmSync(at('clips/clip.mp4'));
  symlinkSync(at('raw-0412.mp4'), at('clips/clip.mp4'));
  // Named by its target, it still finds the transcript of the link's name.
  const { code, output } = render([{ start: 1.2, end: 2.08 }], {
    sources: { clip: at('raw-0412.mp4') },
  });
  t.is(code, 1);
  t.regex(output, /cuts inside "hello"/);
});

test('a range with sound needs a transcript; a silent one does not', t => {
  const { clip, transcript, render } = setUp(t);
  rmSync(transcript);
  const loud = render(GOOD);
  t.is(loud.code, 1);
  t.regex(loud.output, /has sound but no transcript.*Run transcribe/);
  writeFileSync(clip, '10\n-91.0\n');
  t.is(render(GOOD).code, 0);
  writeFileSync(clip, '10\n');
  t.is(render(GOOD).code, 0);
});

test('a range without words is not held to the padding', t => {
  const { render } = setUp(t);
  t.is(render([{ start: 5, end: 9 }]).code, 0);
});

test('every malformed range is listed', t => {
  const { render } = setUp(t);
  const { code, output } = render([
    { start: 'soon', end: 2 },
    { start: -1, end: 2 },
    { start: 3, end: 3 },
    { source: 'other', start: 1, end: 2 },
  ]);
  t.is(code, 1);
  for (const n of [1, 2, 3, 4]) t.regex(output, new RegExp(`- range ${n}`));
});

test('nothing renders before the footage is linked', t => {
  const { at, render } = setUp(t);
  rmSync(at('job/footage'));
  const { code, output } = render(GOOD);
  t.is(code, 1);
  t.regex(output, /Call link_footage first/);
});

test('the report marks what is off and does not fail the render', t => {
  const { render } = setUp(t);
  const { code, output } = render(GOOD, {
    env: { RENDERED: '0.4', LUFS: '-20.0', NO_STRIP: '1' },
  });
  t.is(code, 0, output);
  t.regex(output, /cut 1 .*NO FILMSTRIP: PIL is missing/);
  t.regex(output, /duration: 0\.40 s, EDL 1\.93 s {2}CHECK/);
  t.regex(output, /loudness: -20\.0 LUFS.*CHECK: loudness/);
});

test('a platform profile keeps the cut-list check and the report', t => {
  const { at, render, rendered } = setUp(t);
  const env = { ARG_PROFILE: 'shorts' };
  const bad = render([{ start: 1.2, end: 2.08 }], { env });
  t.is(bad.code, 1);
  t.regex(bad.output, /cuts inside "hello"/);
  t.regex(render(GOOD, { env: { ARG_PROFILE: 'vhs' } }).output, /unknown/);
  const noProfile = render(GOOD, { env: { ARG_FIT: 'pad' } });
  t.is(noProfile.code, 1);
  t.regex(noProfile.output, /fit needs a profile/);
  t.false(rendered());

  // The profile wraps render.py as a module, so this one has a main.
  const body = RENDER_PY.trim().split('\n');
  writeFileSync(
    at('cache/video-use/helpers/render.py'),
    [
      body[0],
      'def extract_segment(*a, **k): pass',
      'def main():',
      ...body.slice(1).map(line => `    ${line}`),
    ].join('\n')
  );
  writeFileSync(
    at('bin/ffprobe'),
    FFPROBE.replace(
      'case "$*" in\n',
      `case "$*" in\n  *json*) printf '{"streams":[{"width":1080,"height":1920}],"format":{"duration":"1.97","size":"1000"}}';;\n`
    ),
    { mode: 0o755 }
  );
  const good = render(GOOD, { env });
  t.is(good.code, 0, good.output);
  t.regex(good.output, /shorts: 1080x1920/);
  t.regex(good.output, /cut 1 at 1\.15 s/);
});
