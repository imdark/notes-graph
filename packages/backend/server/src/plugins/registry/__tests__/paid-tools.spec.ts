import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import test from 'ava';

import {
  alwaysAsks,
  permissionAlwaysAsks,
  profileFor,
} from '../agent-profiles';

const tools = profileFor('video-editor')!.automation.tools;
const hosted = tools.find(tool => tool.name === 'transcribe_hosted')!;

const root = mkdtempSync(path.join(tmpdir(), 'paid-tools-'));
test.after.always(() => rmSync(root, { recursive: true, force: true }));

/** A video-use checkout with stand-in helpers: no network, no ffmpeg. */
function sandbox(name: string, key = true) {
  const dir = path.join(root, name);
  const at = (...parts: string[]) => path.join(dir, ...parts);
  const script = (file: string, text: string) => {
    writeFileSync(file, text);
    chmodSync(file, 0o755);
  };
  mkdirSync(at('cache/video-use/helpers'), { recursive: true });
  mkdirSync(at('cache/video-use/.venv/bin'), { recursive: true });
  mkdirSync(at('job/footage'), { recursive: true });
  mkdirSync(at('job/edit/transcripts'), { recursive: true });
  mkdirSync(at('bin'));
  script(
    at('cache/video-use/.venv/bin/python'),
    '#!/bin/sh\nexec python3 "$@"\n'
  );
  // Every clip is 90 seconds long.
  script(at('bin/ffprobe'), '#!/bin/sh\necho 90.0\n');
  const helper = (file: string, text: string) =>
    writeFileSync(at('cache/video-use/helpers', file), text);
  helper(
    'transcribe.py',
    `import sys
def load_api_key():
    ${key ? 'return "k"' : 'sys.exit("ELEVENLABS_API_KEY not found")'}
def transcript_path(edit, video):
    return edit / "transcripts" / f"{video.stem}.json"
`
  );
  helper(
    'transcribe_batch.py',
    `import sys, requests
def find_videos(d):
    return sorted(p for p in d.iterdir() if p.suffix == ".mp4")
def main():
    requests.post("url", data={"model_id": "scribe_v1", "diarize": "true"})
    print("args", *sys.argv[1:])
`
  );
  helper(
    'requests.py',
    `import json
def post(url, data):
    open(${JSON.stringify(at('sent.json'))}, "w").write(json.dumps(data))
`
  );
  helper('pack_transcripts.py', '');
  writeFileSync(at('job/edit/takes_packed.md'), 'packed\n');
  writeFileSync(at('job/footage/a.mp4'), '');
  writeFileSync(at('job/footage/b.mp4'), '');
  const sh = (command: string, env: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync(
      'sh',
      [
        '-c',
        command
          .replaceAll('{cache}', at('cache'))
          .replaceAll('{job_dir}', at('job')),
      ],
      {
        env: { PATH: `${at('bin')}:${process.env.PATH}`, ...env },
        encoding: 'utf8',
      }
    );
    return { status, output: `${stdout}${stderr}`.trim() };
  };
  return { at, sh };
}

test('only the hosted transcription is paid', t => {
  t.deepEqual(
    tools.filter(tool => tool.paid).map(tool => tool.name),
    ['transcribe_hosted']
  );
  t.is((hosted.paid!.usdPerMin * 60).toFixed(2), '0.20');
});

test('"Allow all" does not cover a paid tool', t => {
  t.true(alwaysAsks('Allow mcp__automation__transcribe_hosted?', '{}'));
  t.true(permissionAlwaysAsks('mcp__automation__transcribe_hosted'));
  t.false(alwaysAsks('Allow mcp__automation__transcribe?', '{}'));
});

test('the estimate counts the clips with no transcript yet', t => {
  const { at, sh } = sandbox('estimate');
  t.deepEqual(sh(hosted.paid!.minutes), { status: 0, output: '3.0000' });
  writeFileSync(at('job/edit/transcripts/a.json'), '{}');
  t.is(sh(hosted.paid!.minutes).output, '1.5000');
  writeFileSync(at('job/edit/transcripts/b.json'), '{}');
  t.is(sh(hosted.paid!.minutes).output, '0.0000');
});

test('no estimate without an API key, so nobody is asked for nothing', t => {
  const { status, output } = sandbox('no-key', false).sh(hosted.paid!.minutes);
  t.not(status, 0);
  t.regex(output, /ELEVENLABS_API_KEY not found/);
});

test('a runner that does not ask cannot spend', t => {
  const { at, sh } = sandbox('unasked');
  const { status, output } = sh(hosted.run);
  t.is(status, 1);
  t.regex(output, /not run: transcribe_hosted costs money/);
  t.false(existsSync(at('sent.json')));
});

test('an approved call sends the model the price is for', t => {
  const { at, sh } = sandbox('approved');
  const { status, output } = sh(hosted.run, {
    PAID_APPROVED: '1',
    ARG_NUM_SPEAKERS: '2',
  });
  t.is(status, 0, output);
  t.deepEqual(JSON.parse(readFileSync(at('sent.json'), 'utf8')), {
    model_id: 'scribe_v2',
    diarize: 'true',
  });
  t.regex(output, /--num-speakers 2/);
  t.regex(output, /packed$/);
});
