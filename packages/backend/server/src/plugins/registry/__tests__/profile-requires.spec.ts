import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import test from 'ava';

import { profileFor } from '../agent-profiles';
import {
  BREW_PATH,
  requiresStep,
  type ToolRequirement,
} from '../profile-requires';

const dirs: string[] = [];
test.after.always(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const script = (file: string, body: string) => {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

/**
 * Runs the step on a fake Mac: `bin` is the whole PATH (with sh's own tools
 * linked in), uname says Darwin, and brew writes the formula as a command
 * printing `version`, or fails when `brewWorks` is false.
 */
function runStep(
  requires: ToolRequirement[],
  {
    present = {},
    brewWorks = true,
    version = '1.0.0',
  }: {
    present?: Record<string, string>;
    brewWorks?: boolean;
    version?: string;
  } = {}
) {
  const bin = mkdtempSync(path.join(tmpdir(), 'requires-'));
  dirs.push(bin);
  for (const tool of ['grep', 'head', 'sort', 'printf', 'id', 'cat', 'chmod']) {
    const real = spawnSync('sh', ['-c', `command -v ${tool}`])
      .stdout.toString()
      .trim();
    if (real.startsWith('/')) script(path.join(bin, tool), `exec ${real} "$@"`);
  }
  script(path.join(bin, 'uname'), 'echo Darwin');
  for (const [name, v] of Object.entries(present)) {
    script(path.join(bin, name), `echo "${name} version ${v}"`);
  }
  script(
    path.join(bin, 'brew'),
    brewWorks
      ? `f="${bin}/$3"; printf '#!/bin/sh\\necho "$3 version ${version}"\\n' > "$f"; chmod +x "$f"`
      : 'echo "brew: no such formula" >&2; exit 1'
  );
  const run = requiresStep(requires).run.replace(
    BREW_PATH,
    `export PATH="${bin}"`
  );
  const result = spawnSync('/bin/sh', ['-c', run], { env: { PATH: bin } });
  return {
    code: result.status,
    out: result.stdout.toString() + result.stderr.toString(),
  };
}

const FFMPEG: ToolRequirement = {
  command: 'ffmpeg',
  also: ['ffprobe'],
  for: 'video',
};

test('a tool that is there is left alone', t => {
  const { code, out } = runStep([FFMPEG], {
    present: { ffmpeg: '8.1', ffprobe: '8.1' },
    brewWorks: false,
  });
  t.is(code, 0, out);
  t.regex(out, /ffmpeg: ok/);
});

test('a missing tool is installed with Homebrew', t => {
  const { code, out } = runStep([{ command: 'vhs', for: 'terminal clips' }]);
  t.is(code, 0, out);
  t.regex(out, /installing vhs \(terminal clips\)/);
  t.regex(out, /vhs: installed/);
});

test('a tool that cannot be installed stops the run, naming it', t => {
  const { code, out } = runStep(
    [{ command: 'vhs', for: 'terminal clips' }, FFMPEG],
    { present: { ffmpeg: '8', ffprobe: '8' }, brewWorks: false }
  );
  t.is(code, 1);
  t.regex(out, /could not install: vhs\./);
  t.regex(out, /ffmpeg: ok/);
});

test('an optional tool that cannot be installed is only noted', t => {
  const { code, out } = runStep(
    [{ command: 'vhs', for: 'terminal clips', optional: true }],
    { brewWorks: false }
  );
  t.is(code, 0, out);
  t.regex(out, /note: vhs is not installed, so terminal clips will not work/);
});

test('a tool older than the minimum is upgraded', t => {
  const node: ToolRequirement = {
    command: 'node',
    minVersion: '22.19',
    for: 'x',
  };
  // 22.9 is older than 22.19: versions compare by number, not as text.
  const old = runStep([node], {
    present: { node: 'v22.9.0' },
    version: 'v24.1.0',
  });
  t.is(old.code, 0, old.out);
  t.regex(old.out, /installing node 22\.19\+/);
  t.regex(old.out, /node 22\.19\+: installed/);

  const fine = runStep([node], {
    present: { node: 'v22.19.1' },
    brewWorks: false,
  });
  t.is(fine.code, 0, fine.out);
  t.regex(fine.out, /node 22\.19\+: ok/);

  const stuck = runStep([node], {
    present: { node: 'v20.1.0' },
    version: 'v21.0.0',
  });
  t.is(stuck.code, 1);
  t.regex(stuck.out, /could not install: node 22\.19\+/);
});

test('names that are not commands or packages are refused', t => {
  t.throws(() => requiresStep([{ command: 'ffmpeg; rm -rf ~', for: 'x' }]));
  t.throws(() => requiresStep([{ command: 'x', brew: '$(whoami)', for: 'x' }]));
  t.throws(() =>
    requiresStep([{ command: 'x', minVersion: '1; true', for: 'x' }])
  );
});

test('the video agents install their tools before anything else', t => {
  const maker = profileFor('video-maker')!.automation;
  t.is(maker.setup[0].name, 'tools');
  t.deepEqual(
    maker.requires!.map(r => [r.command, !!r.optional]),
    [
      ['node', false],
      ['ffmpeg', false],
      ['python3', false],
      ['vhs', true],
    ]
  );
  const editor = profileFor('video-editor')!.automation;
  t.is(editor.setup[0].name, 'tools');
  t.deepEqual(
    editor.requires!.map(r => r.command),
    ['ffmpeg', 'python3']
  );
});
