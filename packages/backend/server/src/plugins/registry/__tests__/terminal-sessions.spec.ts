import test from 'ava';

import {
  parseCwd,
  parseHarness,
  parseResume,
  SCROLLBACK_LIMIT,
  takeTitle,
  terminalFolder,
  TerminalSessionService,
} from '../terminal-sessions';

const open = (s: TerminalSessionService, workspaceId = 'w') =>
  s.open({ workspaceId, deviceKey: 'box', userId: 'u', harness: 'claude' });

test('harness is one of the known ones', t => {
  t.is(parseHarness('codex'), 'codex');
  t.throws(() => parseHarness('rm -rf'));
});

test('resume ids stay shell-safe', t => {
  t.is(parseResume(undefined), null);
  t.is(parseResume('abc-123_x.y'), 'abc-123_x.y');
  t.throws(() => parseResume('a; b'));
});

test('a session starts in a folder registered on its device, or in none', t => {
  const folder = { key: 'repo', kind: 'folder', parentKey: 'box', path: '/r' };
  t.deepEqual(terminalFolder(folder, 'box'), { key: 'repo', path: '/r' });
  t.throws(() => terminalFolder(null, 'box'));
  t.throws(() => terminalFolder(folder, 'other-box'));
  t.throws(() => terminalFolder({ ...folder, kind: 'machine' }, 'box'));
  t.throws(() => terminalFolder({ ...folder, path: null }, 'box'));

  const s = new TerminalSessionService();
  const plain = open(s);
  t.is(plain.cwd, null);
  t.is(plain.folderKey, null);
  const inFolder = s.open({
    workspaceId: 'w',
    deviceKey: 'box',
    userId: 'u',
    harness: 'claude',
    folder: terminalFolder(folder, 'box'),
  });
  t.is(inFolder.cwd, '/r');
  t.is(inFolder.folderKey, 'repo');
});

test('a shell starts at a path on its device, other harnesses in folders only', t => {
  t.is(parseCwd(undefined), null);
  t.is(parseCwd('/Users/me/code'), '/Users/me/code');
  t.throws(() => parseCwd('code'));
  t.throws(() => parseCwd('/a\nrm -rf /'));
  t.throws(() => parseCwd(7));

  const s = new TerminalSessionService();
  const at = (harness: string, cwd: string) =>
    s.open({ workspaceId: 'w', deviceKey: 'box', userId: 'u', harness, cwd });
  t.is(at('shell', '/Users/me/code').cwd, '/Users/me/code');
  t.is(at('claude', '/Users/me/code').cwd, null);
  // A registered folder comes first.
  const folder = { key: 'repo', path: '/r' };
  t.is(
    s.open({
      workspaceId: 'w',
      deviceKey: 'box',
      userId: 'u',
      harness: 'shell',
      folder,
      cwd: '/x',
    }).cwd,
    '/r'
  );
});

test('a session is titled by what its harness calls the window', t => {
  const ESC = '\x1b';
  const BEL = '\x07';
  t.deepEqual(takeTitle('', `hi${ESC}]0;✳ Fix the flaky test${BEL}more`), {
    title: 'Fix the flaky test',
    pending: '',
  });
  // OSC 2, ended by ESC \\; the last title in a piece wins.
  t.is(takeTitle('', `${ESC}]2;one${ESC}\\${ESC}]0;two${BEL}`).title, 'two');
  // Colour and cursor sequences are not titles.
  t.deepEqual(takeTitle('', `${ESC}[31mred${ESC}[0m`), {
    title: null,
    pending: '',
  });
  // Cut anywhere, a title is read once the rest arrives.
  const whole = `a${ESC}]0;Review the  release\tplan${ESC}\\b`;
  for (let cut = 1; cut < whole.length; cut++) {
    const first = takeTitle('', whole.slice(0, cut));
    const second = takeTitle(first.pending, whole.slice(cut));
    t.is(first.title ?? second.title, 'Review the release plan', `cut ${cut}`);
  }
  t.is(takeTitle('', `${ESC}]0;${'x'.repeat(300)}${BEL}`).title?.length, 80);
  // Nothing but decoration keeps the title it had.
  t.is(takeTitle('', `${ESC}]0; ⠂ ${BEL}`).title, null);

  const s = new TerminalSessionService();
  const { id } = open(s);
  t.is(s.get('w', id)?.title, null);
  s.append('w', id, `${ESC}]0;Claude`);
  t.is(s.get('w', id)?.title, null);
  s.append('w', id, ` Code${BEL}`);
  t.is(s.get('w', id)?.title, 'Claude Code');
  s.append('w', id, 'plain output');
  t.is(s.get('w', id)?.title, 'Claude Code');
  t.false('titlePending' in (s.get('w', id) ?? {}));
});

test('a session starts waiting and runs on first output', t => {
  const s = new TerminalSessionService();
  const session = open(s);
  t.is(session.status, 'starting');
  t.is(s.pending('w', 'box').length, 1);
  s.append('w', session.id, 'hi');
  t.is(s.get('w', session.id)?.status, 'running');
  t.is(s.pending('w', 'box').length, 0);
});

test('a viewer that comes back gets only what it missed', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  s.append('w', id, 'hello ');
  s.append('w', id, 'world');
  t.is(s.snapshot('w', id)?.data, 'hello world');
  const rest = s.snapshot('w', id, 6);
  t.is(rest?.data, 'world');
  t.is(rest?.from, 6);
});

test('output follows the offsets the device gives it', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  s.append('w', id, 'hello ', 0);
  t.is(s.append('w', id, 'world', 6)?.length, 11);
  t.is(s.snapshot('w', id)?.data, 'hello world');

  // Ahead of what is held: some never arrived. What is kept no longer
  // leads up to it, so a viewer is started over from there.
  t.is(s.append('w', id, 'later', 100)?.length, 105);
  t.deepEqual(
    {
      data: s.snapshot('w', id, 11)?.data,
      from: s.snapshot('w', id, 11)?.from,
    },
    { data: 'later', from: 100 }
  );

  // Not ahead (an older device sends none): it follows what is held.
  t.is(s.append('w', id, '!', 3)?.length, 106);
  t.is(s.append('w', id, '?')?.length, 107);
  t.is(s.snapshot('w', id, 100)?.data, 'later!?');
});

test('scrollback is capped and offsets stay absolute', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  s.append('w', id, 'a'.repeat(SCROLLBACK_LIMIT));
  s.append('w', id, 'bcd');
  const snap = s.snapshot('w', id, 0);
  t.is(snap?.data.length, SCROLLBACK_LIMIT);
  t.is(snap?.from, 3);
  t.true(snap?.data.endsWith('bcd'));
  t.is(snap?.session.length, SCROLLBACK_LIMIT + 3);
});

test('sessions are scoped to their workspace', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  t.is(s.get('other', id), null);
  t.is(s.append('other', id, 'x'), null);
  t.false(s.remove('other', id));
});

test('exit records the code; size is clamped', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  t.is(s.exit('w', id, 3)?.exitCode, 3);
  t.is(s.markRunning('w', id), null);
  const r = s.resize('w', id, 99999, 40);
  t.is(r?.cols, 120);
  t.is(r?.rows, 40);
});

test('a device holds a limited number of live sessions', t => {
  const s = new TerminalSessionService();
  for (let i = 0; i < 8; i++) open(s);
  t.throws(() => open(s));
});

test('a session can be opened with a name and a model', t => {
  const s = new TerminalSessionService();
  const named = s.open({
    workspaceId: 'w',
    deviceKey: 'box',
    userId: 'u',
    harness: 'claude',
    title: '  Release\tnotes  ',
    model: 'haiku',
  });
  t.is(named.name, 'Release notes');
  t.is(named.model, 'haiku');
  const plain = open(s);
  t.is(plain.name, null);
  t.is(plain.model, null);
  // A model is one command-line argument, and a shell takes none.
  t.throws(() => s.open({ ...named, harness: 'claude', model: 'haiku; rm' }));
  t.is(s.open({ ...named, harness: 'shell', model: 'haiku' }).model, null);
});

test('a session is called something else, or by its title again', t => {
  const s = new TerminalSessionService();
  const { id } = open(s);
  t.is(s.rename('w', id, '  Fixing the tests  ')?.name, 'Fixing the tests');
  t.is(s.get('w', id)?.name, 'Fixing the tests');
  // Control characters do not get into a list of sessions.
  t.is(s.rename('w', id, 'a\x07b\x1b')?.name, 'a b');
  // No name: the title names it, as before it had one.
  t.is(s.rename('w', id, '')?.name, null);
  t.is(s.rename('w', id, undefined)?.name, null);
  // Not in another workspace, and not one that is not there.
  t.is(s.rename('other', id, 'x'), null);
  t.is(s.rename('w', 'nope', 'x'), null);
});

test('a session takes where its device says it works now, and its conversation', t => {
  const s = new TerminalSessionService();
  const session = open(s);
  t.is(session.conversation, null);
  const moved = s.place('w', session.id, {
    cwd: '/code/app-wt',
    conversation: 'conv-1',
    conversationCwd: '/code/app',
  });
  t.is(moved?.conversationCwd, '/code/app');
  t.is(moved?.cwd, '/code/app-wt');
  t.is(moved?.conversation, 'conv-1');
  // Nothing changed, nothing to tell; what is not a path or an id is left out.
  t.is(s.place('w', session.id, { cwd: '/code/app-wt' }), null);
  t.is(
    s.place('w', session.id, { cwd: 'relative', conversation: 'a; b' }),
    null
  );
  t.is(s.get('w', session.id)?.cwd, '/code/app-wt');
  t.is(s.place('other', session.id, { cwd: '/x' }), null);
});
