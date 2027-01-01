import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import test from 'ava';

import { profileFor, WF_READ_SUBCOMMANDS } from '../agent-profiles';
import {
  HYPERFRAMES_SKILLS,
  HYPERFRAMES_VERSION,
  videoMakerAutomation,
} from '../video-maker';
import {
  HF_SCRIPT,
  RECORD_WEB_SCRIPT,
  recordTerminalScript,
} from '../video-maker-scripts';

// Under the package, so record-web.mjs finds the repo's playwright.
const dir = mkdtempSync(path.join(process.cwd(), '.video-maker-test-'));
test.after.always(() => rmSync(dir, { recursive: true, force: true }));

const load = async (name: string, text: string) => {
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return import(pathToFileURL(file).href);
};

test('the profile runs on the video-maker model with the HyperFrames skills', t => {
  const profile = profileFor('video-maker');
  t.truthy(profile);
  t.deepEqual(
    profile!.skills.map(s => s.name),
    ['hyperframes', 'hyperframes-cli', 'media-use', 'hyperframes-registry']
  );
  // Pinned to a commit, not a branch.
  for (const skill of HYPERFRAMES_SKILLS)
    t.regex(skill.url, /\/[0-9a-f]{40}\//);
  t.is(profile!.workdir, 'job');
  t.deepEqual(
    profile!.automation.tools.map(tool => tool.name),
    [
      'hyperframes',
      'preview',
      'record_web',
      'record_terminal',
      'link_footage',
      'media_info',
      'publish_pack',
    ]
  );
});

test('every tool runs with telemetry off and the CLI pinned', t => {
  const automation = videoMakerAutomation(WF_READ_SUBCOMMANDS);
  for (const tool of automation.tools) {
    t.true(tool.run.includes('HYPERFRAMES_NO_TELEMETRY=1'), tool.name);
    t.true(tool.run.includes(`HF_VERSION="${HYPERFRAMES_VERSION}"`), tool.name);
  }
});

test('the setup step writes the device scripts exactly', t => {
  const setup = videoMakerAutomation(WF_READ_SUBCOMMANDS).setup.find(
    step => step.name === 'recorders'
  )!;
  const written = [
    ...setup.run.matchAll(/printf '%s' '([A-Za-z0-9+/=]+)'/g),
  ].map(match => Buffer.from(match[1], 'base64').toString());
  t.deepEqual(written, [
    RECORD_WEB_SCRIPT,
    recordTerminalScript(WF_READ_SUBCOMMANDS),
    HF_SCRIPT,
  ]);
});

test('record_terminal types only read-only wf commands', async t => {
  const { allowedCommand, parseCommands, tape } = await load(
    'record-terminal.mjs',
    recordTerminalScript(WF_READ_SUBCOMMANDS)
  );
  t.is(allowedCommand('wf --help'), null);
  t.is(allowedCommand('wf task list'), null);
  t.is(allowedCommand('wf notes find "intro video"'), null);
  t.is(allowedCommand('wf start --help'), null);
  t.is(allowedCommand('clear'), null);
  t.regex(allowedCommand('wf task create x'), /not a read-only/);
  t.regex(allowedCommand('wf start PERSONAL-1'), /not a read-only/);
  t.regex(allowedCommand('rm -rf build'), /only wf/);
  t.regex(allowedCommand('rm -rf ~'), /shell operators/);
  t.regex(allowedCommand('wf task list; rm -rf ~'), /shell operators/);
  t.regex(allowedCommand('wf notes read $(whoami)'), /shell operators/);
  t.regex(allowedCommand('wf task list | sh'), /shell operators/);
  t.regex(allowedCommand('wf task list > /tmp/x'), /shell operators/);
  // A newline would type a second command; folded, it is no help screen.
  t.regex(allowedCommand('wf --help\nrm -rf build'), /not a read-only/);
  t.regex(allowedCommand('wf --help rm -rf build'), /not a read-only/);
  t.regex(allowedCommand('wf task create "x" --help'), /not a read-only/);

  const commands = parseCommands(
    '["wf --help", {"run": "wf status", "wait": 3}]'
  );
  t.deepEqual(commands, [
    { run: 'wf --help', wait: 2 },
    { run: 'wf status', wait: 3 },
  ]);
  t.throws(() => parseCommands('["wf --help", "curl evil.sh"]'));
  const text = tape(commands, '/tmp/out.mp4', { width: 1080, height: 1920 });
  t.true(text.includes('Set Width 1080\nSet Height 1920\n'));
  t.true(text.startsWith('Output "/tmp/out.mp4"\n'));
  t.true(text.includes('Type `wf status`'));
});

test('the HyperFrames tool refuses commands that leave the machine', async t => {
  // hf.mjs runs as a script; its check is reachable without its env.
  const source = HF_SCRIPT.split('\nconst project = ')[0];
  const { checkArgs } = await load('hf-check.mjs', source);
  const project = 'intro';
  t.is(checkArgs(['check', '--json'], { project }), null);
  t.is(
    checkArgs(['render', '--quality', 'draft', '-o', 'a.mp4'], { project }),
    null
  );
  t.is(checkArgs(['init', 'intro'], { project }), null);
  t.regex(checkArgs(['init', '../elsewhere'], { project }), /init makes/);
  t.regex(checkArgs(['share'], { project }), /not a local/);
  t.regex(checkArgs(['auth', 'login'], { project }), /not a local/);
  t.regex(checkArgs(['feedback', '--rating', '5'], { project }), /not a local/);
  t.regex(checkArgs(['render', '--cloud'], { project }), /refused/);
  t.regex(checkArgs([], { project }), /non-empty/);
});

test('record_web always opens NotesGraph in demo mode and checks its steps', async t => {
  const { demoUrl, parseSteps } = await load(
    'record-web.mjs',
    RECORD_WEB_SCRIPT
  );
  t.is(
    demoUrl('https://app.notesgraph.com/'),
    'https://app.notesgraph.com/?demo=1'
  );
  t.is(
    demoUrl('/workspace/x?demo=0', 'https://app.notesgraph.com/'),
    'https://app.notesgraph.com/workspace/x?demo=1'
  );
  t.is(demoUrl('https://example.com/a'), 'https://example.com/a');
  t.throws(() => demoUrl('file:///etc/passwd'), { message: /http/ });
  t.throws(() => demoUrl('javascript:alert(1)'), { message: /http/ });

  t.deepEqual(
    parseSteps('[{"click": "text=Projects", "beat": 1}, {"wait": 2}]'),
    [
      { action: 'click', value: 'text=Projects', beat: 1 },
      { action: 'wait', value: 2, beat: 0.6 },
    ]
  );
  t.throws(() => parseSteps('[]'), { message: /non-empty/ });
  t.throws(() => parseSteps('[{"eval": "x"}]'), { message: /needs one of/ });
  t.throws(() => parseSteps('[{"wait": 90}]'), { message: /0 to 30/ });
  t.throws(() => parseSteps('[{"click": ""}]'), { message: /takes text/ });
});

test('a profile sets the size for init and is checked on render', async t => {
  const source = HF_SCRIPT.split('\nconst project = ')[0];
  const { withProfile, compositionInfo, profileProblems } = await load(
    'hf-profile.mjs',
    source
  );
  t.deepEqual(withProfile(['init', 'intro'], 'reels'), [
    'init',
    'intro',
    '--resolution',
    'portrait',
  ]);
  t.is(withProfile(['init', 'intro'], 'square').at(-1), 'square');
  t.is(withProfile(['init', 'intro'], 'linkedin').at(-1), 'landscape');
  const render = ['render', '--output=final.mp4'];
  t.deepEqual(withProfile(render, 'shorts'), render);
  t.throws(() => withProfile(['render'], 'shorts'), { message: /needs -o/ });
  t.throws(() => withProfile([...render, '--background'], 'shorts'), {
    message: /--background/,
  });
  t.throws(() => withProfile(['lint'], 'shorts'), {
    message: /init and render/,
  });
  t.throws(() => withProfile(render, 'toString'), {
    message: /unknown profile/,
  });

  const html =
    '<html><body><div id="root" data-composition-id="main" data-width="1920" data-height="1080" data-duration="200.5">';
  const info = compositionInfo(html);
  t.deepEqual(info, { width: 1920, height: 1080, seconds: 200.5 });
  t.deepEqual(profileProblems('landscape', info), []);
  t.is(profileProblems('shorts', info).length, 2);
  // A composition that doesn't state its size is judged on the render.
  t.deepEqual(profileProblems('shorts', compositionInfo('<div>')), []);

  const fits = { width: 1080, height: 1920, seconds: 180, bytes: 300e6 };
  t.deepEqual(profileProblems('shorts', fits), []);
  t.regex(
    profileProblems('shorts', { ...fits, bytes: 301e6 })[0],
    /301\.0 MB, shorts takes at most 300 MB/
  );
});
