import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test, { type ExecutionContext } from 'ava';

import { profileFor } from '../agent-profiles';
import {
  FIND_CLIPS_SCRIPT,
  RENDER_CLIP_SCRIPT,
  SAVE_CLIPS_SCRIPT,
} from '../video-editor-clips';

// A stand-in media file is JSON: {duration, width, height, rotation?, audio}.
const FFPROBE = `#!/usr/bin/env python3
import json, sys
f = json.load(open(sys.argv[-1]))
if "json" in sys.argv:
    video = {"codec_type": "video", "width": f["width"], "height": f["height"]}
    if f.get("rotation"):
        video["side_data_list"] = [{"rotation": f["rotation"]}]
    print(json.dumps({"streams": [video] + ([{"codec_type": "audio"}] if f["audio"] else [])}))
else:
    print(f["duration"])
`;
// Writes each command to a log, and a stand-in for the file it would make.
const FFMPEG = `#!/usr/bin/env python3
import json, os, re, sys
args = sys.argv[1:]
if "-filters" in args:
    print(" .. subtitles V->V" if os.environ.get("LIBASS") else " .. scale V->V")
    sys.exit()
if "volumedetect" in args:
    if json.load(open(args[args.index("-i") + 1]))["audio"]:
        print("[x] max_volume: -3.0 dB", file=sys.stderr)
    sys.exit()
if args[-1] == "-":
    sys.exit()
if os.environ.get("BREAK") and os.environ["BREAK"] in args[-1]:
    sys.exit("no space left")
with open(os.environ["FFMPEG_LOG"], "a") as log:
    log.write(json.dumps(args) + "\\n")
size = re.search(r"scale=(\\d+):(\\d+)", " ".join(args))
if size and "-t" in args:
    json.dump({"duration": float(args[args.index("-t") + 1]), "width": int(size[1]), "height": int(size[2]), "audio": True}, open(args[-1], "w"))
`;
// The parts of video-use's render.py that render_clips relies on.
const RENDER_PY = `
import json, shutil, sys
from pathlib import Path
TONEMAP_CHAIN = "tonemap"
def is_hdr_source(path): return "hdr" in Path(path).name
def probe_source_fps(path): return "30/1"
def measure_loudness(path): return {"input_i": "-inf"}
def extract_segment(*args, **kw): sys.exit("the landscape step ran")
def main():
    edl_path = Path(sys.argv[1])
    edl = json.loads(edl_path.read_text())
    preview = "--preview" in sys.argv
    folder = edl_path.parent / ("clips_preview" if preview else "clips_graded")
    for i, r in enumerate(edl["ranges"]):
        out = folder / f"seg_{i:02d}_{r['source']}.mp4"
        extract_segment(Path(edl["sources"][r["source"]]), r["start"], r["end"] - r["start"], "", out, preview=preview, rate="30/1")
    print("loudness measured:", measure_loudness(out))
    print("captions:", "--build-subtitles" in sys.argv)
    shutil.copy(out, sys.argv[sys.argv.index("-o") + 1])
`;
const TIMELINE_VIEW = `
import sys
open(sys.argv[sys.argv.index("-o") + 1], "w").write("strip")
`;

type Say = [text: string, start: number, pace?: number];

/** Words of 0.3 s each, 0.05 s apart, from the start of each line. */
const say = (...lines: Say[]) => ({
  words: lines.flatMap(([text, start, pace = 0.35]) =>
    text.split(' ').map((word, i) => ({
      text: word,
      type: 'word',
      start: start + i * pace,
      end: start + i * pace + 0.3,
    }))
  ),
});

const TALK = say(
  ['So that is how we set the thing up last week.', 1],
  ['And it went on like that for a while, um, as they do.', 6],
  ['Why do most backups fail when you need them?', 13],
  ['Because nobody restores one until the day it matters.', 17],
  ['We tested ninety of them and forty failed.', 21],
  ['That was the whole report.', 27]
);

interface Media {
  duration?: number;
  width?: number;
  height?: number;
  rotation?: number;
  audio?: boolean;
}

function setUp(t: ExecutionContext) {
  const root = mkdtempSync(join(tmpdir(), 'video-clips-'));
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
  symlinkSync(at('clips'), at('job/footage'));

  const addClip = (name: string, media: Media = {}, transcript?: object) => {
    writeFileSync(
      at('clips', name),
      JSON.stringify({
        duration: 60,
        width: 1920,
        height: 1080,
        audio: true,
        ...media,
      })
    );
    if (transcript) {
      const stem = name.replace(/\.\w+$/, '');
      writeFileSync(
        at(`job/edit/transcripts/${stem}.json`),
        JSON.stringify(transcript)
      );
    }
  };
  const addClicks = (stem: string, clicks: [t: number, x: number][]) =>
    writeFileSync(
      at(`clips/${stem}.clicks.json`),
      JSON.stringify(
        clicks.map(([time, x]) => ({ t: time, x, y: 500, selector: '#go' }))
      )
    );

  /** Call one of the profile's tools as the runner does. */
  const call = (name: string, env: Record<string, string> = {}) => {
    const tool = profileFor('video-editor')!.automation.tools.find(
      candidate => candidate.name === name
    )!;
    const done = spawnSync(
      'sh',
      [
        '-c',
        tool.run
          .replaceAll('{job_dir}', at('job'))
          .replaceAll('{cache}', at('cache')),
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: `${at('bin')}:${process.env.PATH}`,
          HOME: root,
          LANG: 'C.UTF-8',
          FFMPEG_LOG: at('ffmpeg.log'),
          ...env,
        },
      }
    );
    return { code: done.status, output: done.stdout + done.stderr };
  };
  const save = (clips: unknown) =>
    call('save_clips', { ARG_CLIPS: JSON.stringify(clips) });
  /** The -vf of each segment extracted so far. */
  const filters = () =>
    readFileSync(at('ffmpeg.log'), 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as string[])
      .filter(args => args.includes('-ss'))
      .map(args => args[args.indexOf('-vf') + 1]);
  return { at, addClip, addClicks, call, save, filters };
}

/** Where the crop of a filter has its left edge at a time, as ffmpeg works it out. */
function leftAt(filter: string, time: number): number {
  const x = filter.match(/^crop=\d+:\d+:(.*?):0,/)![1].replaceAll('\\,', ',');
  const clip = (v: number, low: number, high: number) =>
    Math.min(Math.max(v, low), high);
  // oxlint-disable-next-line no-new-func
  return new Function('t', 'clip', 'pow', `return ${x}`)(time, clip, Math.pow);
}

test('the scripts survive the shell quotes and the runner placeholders', t => {
  for (const script of [
    FIND_CLIPS_SCRIPT,
    SAVE_CLIPS_SCRIPT,
    RENDER_CLIP_SCRIPT,
  ]) {
    t.false(script.includes("'"));
    t.notRegex(
      script,
      /\{(job_id|job_short|job_dir|prompt_file|branch|repo|base_branch|cache)\}/
    );
  }
});

test('find_clips puts the passage with a hook first, over one that leans on the last', t => {
  const { addClip, call } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  const { code, output } = call('find_clips', { ARG_MIN_S: '8' });
  t.is(code, 0, output);
  const [first, second] = output.split(/^2\. /m);
  t.regex(first, /^1\. score \d+ {2}source talk {2}start 12\.900 /);
  t.regex(first, /opens with a question/);
  t.regex(first, /"Why do most backups fail/);
  t.regex(second, /BUT opens on "So"/);
});

test('what find_clips prints passes the check render_clips makes', t => {
  const { addClip, call, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  const { output } = call('find_clips', { ARG_MIN_S: '8' });
  const found = [
    ...output.matchAll(/source (\S+) {2}start ([\d.]+) {2}end ([\d.]+)/g),
  ];
  t.true(found.length >= 2, output);
  const saved = save(
    found.map(([, source, start, end], i) => ({
      name: `clip-${i}`,
      ranges: [{ source, start: Number(start), end: Number(end) }],
    }))
  );
  t.is(saved.code, 0, saved.output);
  const rendered = call('render_clips', { ARG_PREVIEW: '1' });
  t.is(rendered.code, 0, rendered.output);
});

test('find_clips lists the clicks of a silent screen recording', t => {
  const { addClip, addClicks, call } = setUp(t);
  addClip('flow.mp4', { audio: false });
  addClicks('flow', [[2.5, 1700]]);
  const { code, output } = call('find_clips');
  t.is(code, 0, output);
  t.regex(output, /flow has a click log.*\n {2}2\.50 s {2}#go/);
  t.regex(output, /flow: no transcript.*Pick its ranges from the clicks/);
});

test('save_clips writes one EDL per clip and replaces the set', t => {
  const { at, addClip, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  const ranges = [{ source: 'talk', start: 12.9, end: 24 }];
  t.is(
    save([
      { name: 'one', ranges },
      { name: 'two', ranges },
    ]).code,
    0
  );
  const edl = JSON.parse(
    readFileSync(at('job/edit/clips/one/edl.json'), 'utf8')
  );
  t.deepEqual(edl.sources, { talk: at('job/footage/talk.mp4') });
  t.deepEqual(edl.ranges, ranges);
  t.true(existsSync(at('job/edit/clips/two/transcripts/talk.json')));
  t.is(save([{ name: 'two', ranges }]).code, 0);
  t.is(readFileSync(at('job/edit/clips/clips.txt'), 'utf8'), 'two\n');
});

test('save_clips lists every problem and saves nothing', t => {
  const { at, addClip, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  const good = { source: 'talk', start: 1, end: 2 };
  const { code, output } = save([
    { name: 'good', ranges: [good] },
    { name: '../out', ranges: [good] },
    { name: 'good', ranges: [good] },
    { name: 'a', ranges: [{ ...good, source: 'gone' }] },
    { name: 'b', ranges: [{ ...good, end: 1 }] },
    { name: 'c', ranges: [{ ...good, crop: 1.5 }] },
    { name: 'd', ranges: [] },
  ]);
  t.is(code, 1);
  for (const problem of [
    /clip 2: name must be/,
    /name good is used twice/,
    /clip a, range 1: no clip gone/,
    /clip b, range 1: needs source, start and end/,
    /clip c, range 1: crop is/,
    /clip d: needs a non-empty list/,
  ]) {
    t.regex(output, problem);
  }
  t.false(existsSync(at('job/edit/clips')));
});

test('render_clips renders none when one cuts into a word', t => {
  const { at, addClip, call, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  save([
    { name: 'good', ranges: [{ source: 'talk', start: 12.9, end: 16.2 }] },
    { name: 'bad', ranges: [{ source: 'talk', start: 13.1, end: 16.2 }] },
  ]);
  const { code, output } = call('render_clips');
  t.is(code, 1);
  t.regex(output, /cuts inside "Why"/);
  t.regex(output, /No clip was rendered/);
  t.false(existsSync(at('job/edit/clips/good/good.mp4')));
});

test('each clip comes out 9:16, from the middle or from the crop it names', t => {
  const { at, addClip, call, save, filters } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  addClip('phone.mp4', { rotation: -90 }, TALK);
  const cut = { start: 12.9, end: 16.2 };
  save([
    {
      name: 'mix',
      ranges: [
        { source: 'talk', ...cut },
        { source: 'talk', ...cut, crop: 1 },
        { source: 'phone', ...cut },
      ],
    },
  ]);
  const { code, output } = call('render_clips');
  t.is(code, 0, output);
  t.regex(output, /mix\.mp4 \(1080x1920\)\n/);
  t.regex(output, /range 1: centred, no click log/);
  const [centred, right, phone] = filters();
  t.regex(centred, /^crop=606:1080,scale=1080:1920/);
  t.regex(right, /^crop=606:1080:1314\.0:0,/);
  // Stored as 1920x1080 with a quarter turn, so ffmpeg sees 1080x1920.
  t.regex(phone, /^crop=1080:1920,/);
  t.true(existsSync(at('job/edit/clips/mix/verify')));

  t.regex(
    call('render_clips', { ARG_PREVIEW: '1' }).output,
    /mix-preview\.mp4 \(720x1280\)\n/
  );
});

test('the crop is on each click before it lands, and still in between', t => {
  const { addClip, addClicks, call, save, filters } = setUp(t);
  addClip('flow.mp4', { audio: false });
  addClicks('flow', [
    [1, 300],
    [12, 400],
    [14, 1000],
    [17, 1050],
    [19, 1900],
    [40, 100],
  ]);
  save([{ name: 'flow', ranges: [{ source: 'flow', start: 10, end: 20 }] }]);
  const { code, output } = call('render_clips');
  t.is(code, 0, output);
  t.regex(output, /range 1: follows the click log, 2 moves; the source has no/);
  t.regex(output, /the whole clip is silent: the loudness CHECK/);
  // Silence measures as -inf, which the second loudness pass cannot take.
  t.regex(output, /loudness measured: None/);
  const [filter] = filters();
  const left = (time: number) => Math.round(leftAt(filter, time - 10));
  t.is(left(10), 0);
  // 400 is well inside the frame that 300 left.
  t.is(left(12), 0);
  t.is(left(13.2), 0);
  t.is(left(14), 697);
  t.is(left(17), 697);
  // 1900 is at the edge, so the frame stops at the side of the picture.
  t.is(left(19), 1314);
  t.is(left(20), 1314);
});

test('captions are refused before any work when ffmpeg cannot burn them', t => {
  const { at, addClip, call, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  save([{ name: 'a', ranges: [{ source: 'talk', start: 12.9, end: 16.2 }] }]);
  const refused = call('render_clips', { ARG_SUBTITLES: '1' });
  t.is(refused.code, 1);
  t.regex(refused.output, /built without libass/);
  t.false(existsSync(at('job/edit/clips/a/a.mp4')));
  const { code, output } = call('render_clips', {
    ARG_SUBTITLES: '1',
    LIBASS: '1',
  });
  t.is(code, 0, output);
  t.regex(output, /captions: True/);
});

test('one clip that fails does not stop the others', t => {
  const { at, addClip, call, save } = setUp(t);
  addClip('talk.mp4', {}, TALK);
  const ranges = [{ source: 'talk', start: 12.9, end: 16.2 }];
  save([
    { name: 'one', ranges },
    { name: 'two', ranges },
  ]);
  const { code, output } = call('render_clips', { BREAK: 'clips/one/' });
  t.is(code, 1);
  t.regex(output, /ffmpeg failed: no space left/);
  t.regex(output, /Failed to render: one\n/);
  t.true(existsSync(at('job/edit/clips/two/two.mp4')));
});

test('render_clips takes names from the saved set only', t => {
  const { at, addClip, call, save } = setUp(t);
  t.regex(call('render_clips').output, /Call save_clips first/);
  addClip('talk.mp4', {}, TALK);
  const ranges = [{ source: 'talk', start: 12.9, end: 16.2 }];
  save([
    { name: 'one', ranges },
    { name: 'two', ranges },
  ]);
  t.regex(
    call('render_clips', { ARG_NAMES: 'three' }).output,
    /no saved clip three\. There are: one two/
  );
  t.is(call('render_clips', { ARG_NAMES: 'two' }).code, 0);
  t.false(existsSync(at('job/edit/clips/one/one.mp4')));
  t.true(existsSync(at('job/edit/clips/two/two.mp4')));
});
