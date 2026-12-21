import { runInNewContext } from 'node:vm';

import test from 'ava';

import {
  GO_BOARD_TEMPLATE,
  GO_BOARD_TEMPLATES,
  READ_BOARD_PY,
} from '../go-board-template';
import { AUTOMATION_TEMPLATES } from '../hooks';

const SGF = '(;GM[1]FF[4]CA[UTF-8]SZ[19]GN[game.png]AB[dd]AW[pp])';

interface Options {
  input?: unknown;
  /** The files the line holds, as GET .../files answers. */
  files?: unknown[];
  /** What the reader prints, and its exit code. */
  readOut?: string;
  readExit?: number;
  /** go-ai is missing from the device. */
  noGoAi?: boolean;
}

/** Runs the template as a wf device does: a fake `sh`, `fetch` and server. */
async function run(opts: Options = {}) {
  const sh: { command: string; env?: Record<string, string> }[] = [];
  const api: { method: string; path: string; body: any }[] = [];
  const shFn = async (
    command: string,
    o: { check?: boolean; env?: Record<string, string> } = {}
  ) => {
    sh.push({ command, env: o.env });
    const respond = (code: number, output = '') => {
      if (code !== 0 && o.check !== false) {
        throw new Error(`exited ${code}: ${output}`);
      }
      return { code, output };
    };
    if (command.startsWith('test -x')) return respond(opts.noGoAi ? 1 : 0);
    if (command.startsWith('mktemp')) return respond(0, '/tmp/go1\n');
    if (command.includes('read_board.py" "')) {
      return respond(
        opts.readExit ?? 0,
        opts.readOut ??
          'loading classifier\n' +
            JSON.stringify({
              kind: 'image',
              size: 19,
              positions: 1,
              stones: 2,
              sgf: SGF,
              notes: [],
            }) +
            '\n'
      );
    }
    return respond(0);
  };
  const fetch = async (url: string, init: any = {}) => {
    const path = url.replace('https://app.notesgraph.com', '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    api.push({ method: init.method ?? 'GET', path, body });
    const reply = (status: number, value: unknown) => ({
      ok: status < 400,
      status,
      text: async () => JSON.stringify(value),
    });
    if (path.endsWith('/files')) {
      return reply(200, {
        files: opts.files ?? [
          {
            blockId: 'img',
            flavour: 'image',
            key: 'key/1=',
            name: null,
            type: null,
          },
        ],
      });
    }
    return reply(200, { ok: true });
  };

  const output = await runInNewContext(
    `(async () => {\n${GO_BOARD_TEMPLATE}\n})`,
    {
      console,
      input: opts.input ?? { docId: 'doc1', blockIds: ['line1'], text: '' },
      secrets: { NOTESGRAPH_TOKEN: 'tok', NOTESGRAPH_WORKSPACE: 'ws1' },
      sh: shFn,
      fetch,
      JSON,
      Array,
      Error,
      encodeURIComponent,
    }
  )();
  const written = api.filter(c => c.method === 'POST');
  return { output, sh, api, written };
}

test('a photo on the line becomes an sgf block under it', async t => {
  const { output, sh, api, written } = await run();

  t.like(output, { read: true, kind: 'image', size: 19, positions: 1 });
  t.is(api[0].path, '/api/notes/workspaces/ws1/docs/doc1/blocks/line1/files');
  // The file is downloaded with the token in the environment only.
  const download = sh.find(c => c.command.startsWith('curl'))!;
  t.false(download.command.includes('tok'));
  t.deepEqual(download.env, {
    NG_TOKEN: 'tok',
    NG_URL: 'https://app.notesgraph.com/api/workspaces/ws1/blobs/key%2F1%3D',
  });
  // The reader goes to the device through the environment too.
  t.is(
    sh.find(c => c.command.startsWith('printf'))!.env!.READ_BOARD_PY,
    READ_BOARD_PY
  );
  const read = sh.find(c => c.command.includes('read_board.py" "'))!;
  t.regex(read.command, /--kind image /);
  t.regex(read.command, /PYTHONDONTWRITEBYTECODE=1/);
  t.is(written.length, 1);
  t.is(
    written[0].path,
    '/api/notes/workspaces/ws1/docs/doc1/blocks/line1/children'
  );
  t.deepEqual(written[0].body.items, [
    {
      text: 'The position in the photo (19×19, 2 stones), read by machine: check the stones.',
    },
    { code: { text: SGF, language: 'sgf' } },
  ]);
  t.true(sh.some(c => c.command.startsWith('rm -rf "/tmp/go1"')));
});

test('a video attachment is read as a video, notes included', async t => {
  const { sh, written } = await run({
    files: [
      {
        blockId: 'pdf',
        flavour: 'attachment',
        key: 'k0',
        name: 'rules.pdf',
        type: 'application/pdf',
      },
      {
        blockId: 'vid',
        flavour: 'attachment',
        key: 'k1',
        name: 'review.mov',
        type: 'video/quicktime',
      },
    ],
    readOut:
      JSON.stringify({
        kind: 'video',
        size: 13,
        positions: 3,
        sgf: SGF,
        notes: ['The video shows 80 positions; the first 60 are kept.'],
      }) + '\n',
  });

  const read = sh.find(c => c.command.includes('read_board.py" "'))!;
  t.regex(
    read.command,
    /board\.mov" --kind video --fps 0\.5 --max-positions 60/
  );
  t.deepEqual(
    written[0].body.items.map((i: any) => i.text ?? i.code.language),
    [
      '3 positions from review.mov (13×13), read by machine: check the stones.',
      'The video shows 80 positions; the first 60 are kept.',
      'sgf',
    ]
  );
});

test('a line with no photo or video says so under it', async t => {
  const { output, sh, written } = await run({ files: [] });
  t.like(output, { read: false });
  t.deepEqual(written[0].body.items, [
    {
      text: 'No Go board read: there is no photo or video on this line or under it.',
    },
  ]);
  t.is(sh.length, 0);
});

test('a reading that fails is reported under the line', async t => {
  const { output, sh, written } = await run({
    readExit: 1,
    readOut: 'Traceback...\nValueError: no grid found\n',
  });
  t.like(output, { read: false });
  t.regex(
    written[0].body.items[0].text,
    /^No Go board read from the photo: .*no grid found/
  );
  t.true(sh.some(c => c.command.startsWith('rm -rf')));
});

test('go-ai missing, or no line to work on, stops the run', async t => {
  await t.throwsAsync(run({ noGoAi: true }), {
    message: /go-ai is not set up/,
  });
  await t.throwsAsync(run({ input: { url: 'x' } }), {
    message: /no line was picked: put the cursor on the line/,
  });
  // The palette with no caret in the note sends the note and no block.
  await t.throwsAsync(
    run({
      input: { text: '', docId: 'doc1', source: 'palette', blockIds: [] },
    }),
    { message: /no line was picked/ }
  );
});

test('it is offered with the other templates, for a device', t => {
  const template = AUTOMATION_TEMPLATES.find(
    x => x.id === 'go-board-from-media'
  );
  t.truthy(template);
  t.is(GO_BOARD_TEMPLATES[0].runtime, 'shell');
  t.false(GO_BOARD_TEMPLATE.includes('__READ_BOARD_PY__'));
});
