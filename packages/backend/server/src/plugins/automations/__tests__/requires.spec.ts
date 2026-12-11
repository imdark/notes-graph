import test from 'ava';

import {
  checkCode,
  installCode,
  parseRequires,
  preflightPrefix,
  type Requirement,
  storedRequires,
  updatable,
  updateCode,
} from '../requires';

/**
 * The code made from a list of tools, run as the device runs it: the body
 * of an async function given `sh` and `console`.
 */

const REQUIRES: Requirement[] = [
  { command: 'yt-dlp', install: 'brew install yt-dlp' },
  { command: 'ffmpeg', install: 'brew install ffmpeg' },
  { command: 'whisper-cli' },
];

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** A device with these commands; an install command adds what it names. */
function device(
  present: string[],
  { installs = {} as Record<string, string | Error> } = {}
) {
  const have = new Set(present);
  const calls: string[] = [];
  const sh = async (command: string, opts: { check?: boolean } = {}) => {
    calls.push(command);
    const probe = /command -v (\S+)/.exec(command);
    if (probe) return { code: have.has(probe[1]) ? 0 : 1, output: '' };
    for (const [installCommand, gives] of Object.entries(installs)) {
      if (!command.endsWith(installCommand)) continue;
      if (gives instanceof Error) {
        if (opts.check === false) return { code: 1, output: gives.message };
        throw gives;
      }
      have.add(gives);
      return { code: 0, output: '' };
    }
    return { code: 0, output: '' };
  };
  const run = (code: string) =>
    new AsyncFunction('sh', 'console', code)(sh, { log() {} });
  return { run, calls };
}

test('the prefix lets the code run when every tool is there', async t => {
  const { run } = device(['yt-dlp', 'ffmpeg', 'whisper-cli']);
  t.is(await run(preflightPrefix(REQUIRES) + 'return "ran"'), 'ran');
});

test('the prefix stops the run, naming each missing tool and its install', async t => {
  const { run } = device(['ffmpeg']);
  const err = await t.throwsAsync<Error>(
    run(preflightPrefix(REQUIRES) + 'return "ran"')
  );
  t.is(
    err?.message,
    'Missing on this device: yt-dlp (brew install yt-dlp), whisper-cli. Install from the Automations page (Check tools), or on the device.'
  );
});

test("the prefix leaves the code's names and line numbers alone", async t => {
  const { run } = device(['yt-dlp', 'ffmpeg', 'whisper-cli']);
  // The code declares names the prefix uses inside its own block.
  t.is(
    await run(
      preflightPrefix(REQUIRES) + 'const m = 1; const r = 2;\nreturn m + r;'
    ),
    3
  );
  t.false(preflightPrefix(REQUIRES).includes('\n'));
  t.is(preflightPrefix([]), '');
});

test('the check finds homebrew tools a bare PATH would miss', async t => {
  const { run, calls } = device(['yt-dlp']);
  await run(checkCode(REQUIRES));
  t.true(calls.every(c => c.includes('/opt/homebrew/bin')));
});

test('a check reports what is there and what is missing', async t => {
  const { run } = device(['ffmpeg']);
  t.deepEqual(await run(checkCode(REQUIRES)), {
    missing: [
      { command: 'yt-dlp', install: 'brew install yt-dlp' },
      { command: 'whisper-cli' },
    ],
    found: ['ffmpeg'],
  });
});

test('an install runs the install of each missing tool and checks again', async t => {
  const { run, calls } = device(['ffmpeg'], {
    installs: { 'brew install yt-dlp': 'yt-dlp' },
  });
  t.deepEqual(await run(installCode(REQUIRES)), {
    installed: ['yt-dlp'],
    // No install command: it is for the person to put there.
    missing: [{ command: 'whisper-cli' }],
    failed: [],
  });
  t.false(calls.some(c => c.includes('brew install ffmpeg')));
});

test('one failing install does not stop the next', async t => {
  const { run } = device([], {
    installs: {
      'brew install yt-dlp': new Error('brew: command not found'),
      'brew install ffmpeg': 'ffmpeg',
    },
  });
  const out = await run(installCode(REQUIRES));
  t.deepEqual(out.installed, ['ffmpeg']);
  t.deepEqual(out.failed, [
    { command: 'yt-dlp', error: 'brew: command not found' },
  ]);
  t.deepEqual(
    out.missing.map((r: Requirement) => r.command),
    ['yt-dlp', 'whisper-cli']
  );
});

const UPDATABLE: Requirement[] = [
  {
    command: 'yt-dlp',
    install: 'brew install yt-dlp',
    update: 'brew upgrade yt-dlp',
  },
  { command: 'ffmpeg', update: 'brew upgrade ffmpeg' },
  { command: 'whisper-cli', install: 'brew install whisper-cpp' },
];

test('an update runs the update of each tool that is there and has one', async t => {
  const { run, calls } = device(['yt-dlp', 'whisper-cli']);
  t.deepEqual(await run(updateCode(UPDATABLE)), {
    updated: ['yt-dlp'],
    failed: [],
    // Not there, so not updated; installing it is the install's job.
    missing: [{ command: 'ffmpeg', update: 'brew upgrade ffmpeg' }],
  });
  t.true(calls.some(c => c.endsWith('brew upgrade yt-dlp')));
  t.true(calls.some(c => c.includes('/opt/homebrew/bin')));
  t.false(calls.some(c => c.includes('brew upgrade ffmpeg')));
  t.false(calls.some(c => c.includes('brew install')));
});

test('one failing update does not stop the next', async t => {
  const { run } = device(['yt-dlp', 'ffmpeg', 'whisper-cli'], {
    installs: { 'brew upgrade yt-dlp': new Error('brew: no network') },
  });
  t.deepEqual(await run(updateCode(UPDATABLE)), {
    updated: ['ffmpeg'],
    failed: [{ command: 'yt-dlp', error: 'brew: no network' }],
    missing: [],
  });
});

test('an update command is read like an install command', t => {
  t.deepEqual(
    parseRequires([
      { command: 'yt-dlp', update: ' brew upgrade yt-dlp ' },
      { command: 'ffmpeg', install: 'brew install ffmpeg', update: '' },
    ]),
    [
      { command: 'yt-dlp', update: 'brew upgrade yt-dlp' },
      { command: 'ffmpeg', install: 'brew install ffmpeg' },
    ]
  );
  t.throws(() => parseRequires([{ command: 'x', update: 'one\ntwo' }]), {
    message: /the update command for x must be one line/,
  });
  t.deepEqual(
    updatable(UPDATABLE).map(r => r.command),
    ['yt-dlp', 'ffmpeg']
  );
});

test('a list is read from names or {command, install}, once each', t => {
  t.deepEqual(
    parseRequires([
      'ffmpeg',
      { command: ' yt-dlp ', install: ' brew install yt-dlp ' },
      { command: 'ffmpeg', install: 'ignored: already listed' },
    ]),
    [
      { command: 'ffmpeg' },
      { command: 'yt-dlp', install: 'brew install yt-dlp' },
    ]
  );
  t.deepEqual(parseRequires(undefined), []);
});

test('a name that is not a command name is refused', t => {
  for (const command of ['', 'yt-dlp; rm -rf ~', '$(id)', 'a b', '-rf']) {
    t.throws(() => parseRequires([{ command }]), {
      message: /is not a command name/,
    });
  }
  t.throws(() => parseRequires('yt-dlp'), { message: /must be a list/ });
  t.throws(() => parseRequires([{ command: 'x', install: 'one\ntwo' }]), {
    message: /one line/,
  });
  t.throws(() => parseRequires(Array.from({ length: 31 }, () => 'x')), {
    message: /at most 30/,
  });
});

test('what is stored unreadable counts as no tools', t => {
  t.deepEqual(storedRequires('nonsense'), []);
  t.deepEqual(storedRequires(null), []);
});
