import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import test, { type ExecutionContext } from 'ava';

import { profileFor } from '../agent-profiles';
import { PUBLISH_SCRIPT } from '../video-publish';

// A stand-in media file holds its duration.
const FFPROBE = '#!/bin/sh\nfor last; do :; done\ncat "$last"\n';

const word = (text: string, start: number, end: number, more = {}) => ({
  text,
  start,
  end,
  type: 'word',
  ...more,
});

function setUp(t: ExecutionContext, profile: 'video-editor' | 'video-maker') {
  const root = mkdtempSync(join(tmpdir(), 'video-publish-'));
  t.teardown(() => rmSync(root, { recursive: true, force: true }));
  const at = (path: string) => join(root, path);
  const put = (path: string, content: unknown, mode = 0o644) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(
      at(path),
      typeof content === 'string' ? content : JSON.stringify(content),
      { mode }
    );
  };
  put('bin/ffprobe', FFPROBE, 0o755);
  put(
    'cache/video-use/.venv/bin/python',
    '#!/bin/sh\nexec python3 "$@"\n',
    0o755
  );
  const tool = profileFor(profile)!.automation.tools.find(
    tool => tool.name === 'publish_pack'
  )!;
  // The maker's tools put Homebrew first on PATH; the stand-in goes before it.
  const command = tool.run
    .replaceAll('{job_dir}', at('job'))
    .replaceAll('{cache}', at('cache'))
    .replace('export PATH="', `export PATH="${at('bin')}:`);

  const publish = (args: Record<string, unknown> = {}) => {
    const all = { title: 'A title', description: 'What it shows.', ...args };
    const done = spawnSync('sh', ['-c', command], {
      encoding: 'utf8',
      env: {
        PATH: `${at('bin')}:${process.env.PATH}`,
        HOME: root,
        ...Object.fromEntries(
          Object.entries(all).map(([name, value]) => [
            `ARG_${name.toUpperCase()}`,
            typeof value === 'string' ? value : JSON.stringify(value),
          ])
        ),
      },
    });
    return { code: done.status, output: done.stdout + done.stderr };
  };
  const read = (path: string) => readFileSync(at(path), 'utf8');
  return { at, put, publish, read };
}

interface Range {
  source?: string;
  start: number;
  end: number;
  beat?: string;
}

const RANGES: Range[] = [
  { start: 100, end: 112, beat: 'HOOK' },
  { start: 10, end: 25, beat: 'the_problem' },
  { start: 40, end: 50, beat: 'the_problem' },
  { start: 200, end: 230, beat: 'FIX' },
];

/** A finished edit: the EDL, and a final as long as its ranges. */
function edited(t: ExecutionContext, ranges = RANGES) {
  const run = setUp(t, 'video-editor');
  run.put('clips/talk.mp4', '300');
  mkdirSync(run.at('job'));
  symlinkSync(run.at('clips'), run.at('job/footage'));
  const save = (folder: string, final: string) => {
    run.put(`job/edit/${folder}edl.json`, {
      sources: { A: run.at('clips/talk.mp4') },
      ranges: ranges.map(r => ({ source: 'A', ...r })),
    });
    const total = ranges.reduce((sum, r) => sum + r.end - r.start, 0);
    run.put(`job/edit/${folder}${final}`, String(total));
  };
  save('', 'final.mp4');
  return { ...run, save };
}

const MAKER = { project: 'intro' };

/** A finished project: final.mp4 of 60 s. */
function made(t: ExecutionContext) {
  const run = setUp(t, 'video-maker');
  run.put('job/video/intro/final.mp4', '60');
  return run;
}

test('the script survives the shell quotes and the runner placeholders', t => {
  t.false(PUBLISH_SCRIPT.includes("'"));
  t.notRegex(
    PUBLISH_SCRIPT,
    /\{(job_id|job_short|job_dir|prompt_file|branch|repo|base_branch|cache)\}/
  );
});

test('publish_pack needs no approval and costs nothing', t => {
  for (const name of ['video-editor', 'video-maker']) {
    const profile = profileFor(name)!;
    const tool = profile.automation.tools.find(t => t.name === 'publish_pack')!;
    t.is(tool.paid, undefined);
    t.false(
      (profile.gates ?? []).some(
        g => g.tool === 'mcp__automation__publish_pack'
      )
    );
    t.regex(profile.systemPrompt, /call publish_pack/);
  }
});

test('the editor gets chapters from the beats, at the times they play', t => {
  const { publish } = edited(t);
  const { code, output } = publish({ titles: { HOOK: 'Why edits drag' } });
  t.is(code, 0, output);
  t.true(
    output.includes(
      '## Publish\n\nTitle:\n\n```\nA title\n```\n\n' +
        'Description with chapters:\n\n```\nWhat it shows.\n\n' +
        '0:00 Why edits drag\n0:12 the problem\n0:37 FIX\n```\n\nCaptions: none'
    ),
    output
  );
});

test('a chapter starts where the rendered segments put it', t => {
  const { put, publish } = edited(t);
  // 12 s asked for; frames made it 11.9, so the next beat starts in second 11.
  put('job/edit/clips_graded/seg_00_A.mp4', '11.9');
  t.regex(publish().output, /^0:11 the problem$/m);
  // A leftover of another cut is not this range.
  put('job/edit/clips_graded/seg_00_A.mp4', '20');
  t.regex(publish().output, /^0:12 the problem$/m);
});

test('chapters under 10 s are joined, and the tool says so', t => {
  const { publish } = edited(t, [
    { start: 0, end: 4, beat: 'Tease' },
    { start: 10, end: 30, beat: 'Setup' },
    { start: 40, end: 45, beat: 'Aside' },
    { start: 50, end: 65 },
    { start: 70, end: 90, beat: 'Demo' },
    { start: 100, end: 115, beat: 'Close' },
  ]);
  const { output } = publish();
  t.true(output.includes('\n0:00 Setup\n0:24 Aside\n0:44 Demo\n1:04 Close\n'));
  t.regex(output, /note: chapter "Tease" at 0:00 is under 10 s/);

  const last = edited(t, [
    { start: 0, end: 20, beat: 'OPENING SHOT' },
    { start: 30, end: 50, beat: 'Two' },
    { start: 60, end: 80, beat: 'Three' },
    { start: 90, end: 95, beat: 'Bye' },
  ]).publish().output;
  t.true(last.includes('\n0:00 Opening shot\n0:20 Two\n0:40 Three\n```'), last);
  t.regex(last, /"Bye" at 1:00 .* part of "Three"/);
});

test('with fewer than three chapters there are none', t => {
  const { publish } = edited(t, RANGES.slice(0, 3));
  const { code, output } = publish();
  t.is(code, 0);
  t.notRegex(output, /^0:00/m);
  t.regex(output, /note: no chapters: YouTube needs 3 .* this video has 2/);
});

test('captions follow the words to where the cut plays them', t => {
  const { at, put, publish, read } = edited(t);
  put('job/edit/transcripts/talk.json', {
    words: [
      word('cut', 9, 9.5),
      word('Nobody', 10.5, 10.9),
      word('(laughs)', 11, 11.4, { type: 'audio_event' }),
      word('edits.', 11, 11.6),
      word('So', 11.7, 11.9),
      word('wait', 14, 14.3),
      word('Hello', 100.1, 100.5),
      word('there.', 100.5, 101.2),
    ],
  });
  const { output } = publish();
  t.is(
    read('job/edit/final.srt'),
    [
      '1\n00:00:00,100 --> 00:00:01,200\nHello there.\n',
      '2\n00:00:12,500 --> 00:00:13,600\nNobody edits.\n',
      '3\n00:00:13,700 --> 00:00:14,700\nSo\n',
      '4\n00:00:16,000 --> 00:00:17,000\nwait\n',
    ].join('\n')
  );
  t.true(output.includes('Captions: [final.srt](SRT_URL)'));
  t.regex(output, /SRT file: .*\/job\/edit\/final\.srt\n/);
  t.true(existsSync(at('job/edit/final.srt')));
});

test('long speech is split into cues of two lines', t => {
  const { put, publish, read } = edited(t, [{ start: 0, end: 60 }]);
  put('job/edit/transcripts/talk.json', {
    words: Array.from({ length: 60 }, (_, i) =>
      word('captions', i * 0.3, i * 0.3 + 0.28)
    ),
  });
  publish();
  const cues = read('job/edit/final.srt').trim().split('\n\n');
  t.true(cues.length > 1);
  for (const cue of cues) {
    const lines = cue.split('\n').slice(2);
    t.true(lines.length <= 2);
    for (const line of lines) t.true(line.length <= 42, line);
  }
  t.is(cues.join(' ').match(/captions/g)!.length, 60);
});

test('two speakers never share a cue, and Chinese gets no spaces', t => {
  const { put, publish, read } = edited(t, [{ start: 0, end: 60 }]);
  put('job/edit/transcripts/talk.json', {
    words: [
      word('你', 1, 1.2, { speaker_id: 'a' }),
      word('好', 1.2, 2.2, { speaker_id: 'a' }),
      word('Hi', 2.3, 2.6, { speaker_id: 'b' }),
    ],
  });
  publish();
  t.regex(read('job/edit/final.srt'), /\n你好\n\n2\n.*\nHi\n/);
});

test('a final that is not this EDL is refused', t => {
  const { at, put, publish } = edited(t);
  put('job/edit/final.mp4', '50');
  const { code, output } = publish();
  t.is(code, 1);
  t.regex(output, /runs 50\.00 s but the EDL 67\.00 s/);

  put('job/edit/final.mp4', '67');
  utimesSync(at('job/edit/final.mp4'), 1000, 1000);
  t.regex(publish().output, /note: the EDL was saved after the final/);

  rmSync(at('job/edit/final.mp4'));
  t.regex(publish().output, /there is no final render at/);
});

test('titles must name beats of the EDL', t => {
  const { code, output } = edited(t).publish({ titles: { Outro: 'Bye' } });
  t.is(code, 1);
  t.regex(output, /does not have: Outro\. It has: HOOK, the_problem, FIX/);
});

test('a clip has its own files and heading', t => {
  const { save, publish, read, put } = edited(t);
  save('clips/quick-win/', 'quick-win.mp4');
  put('job/edit/transcripts/talk.json', { words: [word('Yes', 101, 101.5)] });
  const { code, output } = publish({ clip: 'quick-win' });
  t.is(code, 0, output);
  t.true(output.includes('## Publish\n\n### quick-win\n'));
  t.regex(read('job/edit/clips/quick-win/quick-win.srt'), /Yes/);
  t.is(publish({ clip: '../x' }).code, 1);
});

test('YouTube limits on the text are enforced', t => {
  const { publish } = edited(t);
  t.is(publish({ title: 'x'.repeat(100) }).code, 0);
  t.regex(publish({ title: 'x'.repeat(101) }).output, /has 101 characters/);
  t.regex(publish({ title: 'a <b>' }).output, /takes no < or >/);
  t.regex(publish({ titles: { FIX: 'a > b' } }).output, /takes no < or >/);
  // Counted in bytes, chapters included.
  t.is(publish({ description: 'é'.repeat(2400) }).code, 0);
  t.regex(
    publish({ description: 'é'.repeat(2490) }).output,
    /is 50\d\d bytes with its chapters/
  );
  t.regex(
    publish({ description: 'Intro\n0:00 Start' }).output,
    /leave chapter times out/
  );
  t.regex(publish({ description: ' ' }).output, /needs a title and a descr/);
});

test('text with code fences still copies as one block', t => {
  const { output } = edited(t).publish({ description: 'Run\n```\nwf\n```' });
  t.true(output.includes('````\nRun\n```\nwf\n```\n'), output);
});

test('the maker gets the chapters and captions it passes', t => {
  const { put, publish, read } = made(t);
  put('job/video/intro/captions/transcript.json', [
    { id: 'w0', text: 'Meet', start: 0.2, end: 0.5 },
    { id: 'w1', text: 'NotesGraph.', start: 0.5, end: 1.4 },
  ]);
  const { code, output } = publish({
    ...MAKER,
    chapters: [
      { start: 0, title: 'Meet it' },
      { start: 20.7, title: 'Write' },
      { start: 40, title: 'Link' },
    ],
    captions: 'captions/transcript.json',
  });
  t.is(code, 0, output);
  t.true(output.includes('## Publish\n\n### intro\n'));
  t.true(output.includes('\n\n0:00 Meet it\n0:20 Write\n0:40 Link\n```'));
  t.is(
    read('job/video/intro/final.srt'),
    '1\n00:00:00,200 --> 00:00:01,400\nMeet NotesGraph.\n'
  );
});

test('the maker may leave chapters and captions out', t => {
  const { at, publish } = made(t);
  const { code, output } = publish(MAKER);
  t.is(code, 0, output);
  t.regex(output, /note: no chapters were given/);
  t.regex(output, /note: no SRT: no captions file was given/);
  t.false(existsSync(at('job/video/intro/final.srt')));
});

test('chapters out of order or past the end are refused', t => {
  const { publish } = made(t);
  for (const starts of [
    [5, 20, 40],
    [0, 40, 20],
    [0, 20, 20],
    [0, 20, 60],
  ]) {
    const chapters = starts.map(start => ({ start, title: 'x' }));
    const { code, output } = publish({ ...MAKER, chapters });
    t.is(code, 1, output);
    t.regex(output, /chapters must start at 0/);
  }
  t.regex(
    publish({ ...MAKER, chapters: [{ title: 'x' }] }).output,
    /each chapter needs a start/
  );
  t.regex(publish({ ...MAKER, chapters: '[0' }).output, /is not JSON/);
});

test('captions that are missing or of another video are refused', t => {
  const { put, publish, read } = made(t);
  const captions = (file: string) => publish({ ...MAKER, captions: file });
  t.regex(captions('gone.srt').output, /there is no captions file/);
  put('job/video/other/x.srt', 'x');
  t.regex(captions('../other/x.srt').output, /is outside/);
  put('job/video/intro/long.json', [word('late', 61, 62)]);
  t.regex(captions('long.json').output, /runs past the end/);

  const cue = (from: string, to: string) =>
    `1\n00:00:${from},000 --> 00:00:${to},000\nHi\n`;
  put('job/video/intro/long.srt', cue('10', '70'));
  t.regex(captions('long.srt').output, /they are of another version/);
  put('job/video/intro/back.srt', `${cue('10', '12')}\n${cue('05', '06')}`);
  t.regex(captions('back.srt').output, /out of order/);
  put('job/video/intro/good.srt', cue('10', '12'));
  t.is(captions('good.srt').code, 0);
  t.is(read('job/video/intro/final.srt'), cue('10', '12'));
});
