import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';

import test from 'ava';

import { AUTOMATION_TEMPLATES } from '../hooks';
import {
  READ_WHATSAPP_PY,
  WHATSAPP_TEMPLATE,
  WHATSAPP_TEMPLATE_ID,
} from '../whatsapp-template';

const PEM =
  '-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA\n-----END PUBLIC KEY-----\n';
const SEALED = { key: 'a2V5', iv: 'aXY=', data: 'ZGF0YQ==' };

interface Options {
  input?: unknown;
  /** What the reader prints, and its exit code. */
  readOut?: string;
  readExit?: number;
}

/** Runs the template as a wf device does, with a fake `sh`. */
async function run(opts: Options = {}) {
  const sh: { command: string; env?: Record<string, string> }[] = [];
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
    if (command.startsWith('mktemp')) return respond(0, '/tmp/wa1\n');
    if (command.includes('read_whatsapp.py" --key')) {
      return respond(
        opts.readExit ?? 0,
        opts.readOut ?? JSON.stringify({ sealed: SEALED }) + '\n'
      );
    }
    return respond(0);
  };
  const output = await runInNewContext(
    `(async () => {\n${WHATSAPP_TEMPLATE}\n})`,
    {
      console,
      input: 'input' in opts ? opts.input : { mode: 'chats', publicKey: PEM },
      secrets: {},
      sh: shFn,
      JSON,
      Math,
      Number,
      Error,
    }
  )();
  return { output, sh };
}

const reads = (sh: { command: string; env?: Record<string, string> }[]) =>
  sh.filter(c => c.command.includes('read_whatsapp.py" --key'));

test('it is offered with the other templates, for a device', t => {
  const template = AUTOMATION_TEMPLATES.find(
    x => x.id === WHATSAPP_TEMPLATE_ID
  );
  t.truthy(template);
  t.is((template as { runtime?: string }).runtime, 'shell');
});

test('the chats come back sealed, the reader and key through the environment', async t => {
  const { output, sh } = await run();
  t.deepEqual(output, { mode: 'chats', sealed: SEALED });
  const written = sh.filter(c => c.command.startsWith('printf'));
  t.is(written[0].env!.READ_WHATSAPP_PY, READ_WHATSAPP_PY);
  t.is(written[1].env!.WA_KEY, PEM);
  const [read] = reads(sh);
  t.true(read.command.includes(' chats --limit 1000'));
  // The temporary folder is removed.
  t.true(sh.at(-1)!.command.startsWith('rm -rf "/tmp/wa1"'));
});

test("a chat's messages: the chat goes in through the environment", async t => {
  const { output, sh } = await run({
    input: {
      mode: 'messages',
      jid: '972500000000@s.whatsapp.net',
      limit: 50,
      publicKey: PEM,
    },
  });
  t.like(output, { mode: 'messages' });
  const [read] = reads(sh);
  t.true(read.command.includes('messages "$WA_JID" --limit 50'));
  t.false(read.command.includes('972500000000'));
  t.is(read.env!.WA_JID, '972500000000@s.whatsapp.net');
});

test('without a public key nothing is read: messages never come back in the clear', async t => {
  for (const input of [
    { mode: 'chats' },
    { mode: 'chats', publicKey: 'not a key' },
    null,
  ]) {
    const error = await t.throwsAsync(() => run({ input }));
    t.regex(error!.message, /no public key/);
  }
});

test('a chat that is not a WhatsApp id is refused before anything runs', async t => {
  const error = await t.throwsAsync(() =>
    run({ input: { mode: 'messages', jid: 'x"; rm -rf ~', publicKey: PEM } })
  );
  t.regex(error!.message, /no chat picked/);
});

test('a sync gives its chats and cursors through the environment', async t => {
  const chats = [
    { jid: '222@g.us', after: 'DB-1:4' },
    { jid: '111@s.whatsapp.net' },
  ];
  const { output, sh } = await run({
    input: { mode: 'sync', chats, publicKey: PEM },
  });
  t.deepEqual(output, { mode: 'sync', sealed: SEALED });
  const [read] = reads(sh);
  t.true(read.command.endsWith(' sync --limit 1000'));
  t.deepEqual(JSON.parse(read.env!.WA_CHATS), [
    { jid: '222@g.us', after: 'DB-1:4' },
    { jid: '111@s.whatsapp.net', after: '' },
  ]);
});

test('a sync with no chats, a bad chat or a bad cursor is refused', async t => {
  for (const chats of [
    undefined,
    [],
    [{ jid: 'x"; rm -rf ~' }],
    [{ jid: '222@g.us', after: '$(id)' }],
  ]) {
    const error = await t.throwsAsync(() =>
      run({ input: { mode: 'sync', chats, publicKey: PEM } })
    );
    t.regex(error!.message, /no chat picked/);
  }
});

test("the reader's own error is the run's error", async t => {
  const error = await t.throwsAsync(() =>
    run({
      readOut:
        JSON.stringify({
          error: "cannot read WhatsApp's database: turn on Full Disk Access",
        }) + '\n',
      readExit: 1,
    })
  );
  t.regex(error!.message, /Full Disk Access/);
  const other = await t.throwsAsync(() =>
    run({ readOut: 'Traceback: boom\n', readExit: 1 })
  );
  t.regex(other!.message, /the WhatsApp reader failed: Traceback: boom/);
});

// --- the reader itself, on a made-up WhatsApp database ---------------------

const OPENSSL = '/usr/bin/openssl';
const python = (() => {
  try {
    execFileSync('python3', ['-c', 'import sqlite3']);
    return true;
  } catch {
    return false;
  }
})();
const canRead = python && existsSync(OPENSSL);

/** A ChatStorage.sqlite with the columns the reader uses, and a few chats. */
const FIXTURE_PY = `
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.executescript('''
create table ZWACHATSESSION (Z_PK integer primary key, ZCONTACTJID text, ZPARTNERNAME text,
  ZSESSIONTYPE integer, ZLASTMESSAGEDATE real, ZUNREADCOUNT integer, ZARCHIVED integer,
  ZLASTMESSAGETEXT text, ZREMOVED integer);
create table ZWAMESSAGE (Z_PK integer primary key, ZCHATSESSION integer, ZMESSAGEDATE real,
  ZISFROMME integer, ZGROUPMEMBER integer, ZTEXT text, ZMESSAGETYPE integer,
  ZSTANZAID text, ZMEDIAITEM integer);
create table ZWAMEDIAITEM (Z_PK integer primary key, ZTITLE text);
create table Z_METADATA (Z_VERSION integer primary key, Z_UUID text);
insert into Z_METADATA values (1, 'DB-1');
insert into ZWAMEDIAITEM values (1, 'the board');
create table ZWAGROUPMEMBER (Z_PK integer primary key, ZCONTACTNAME text, ZFIRSTNAME text, ZMEMBERJID text);
create table ZWAPROFILEPUSHNAME (Z_PK integer primary key, ZJID text, ZPUSHNAME text);
insert into ZWACHATSESSION values
  (1, '111@s.whatsapp.net', 'Dana', 0, 800000000, 2, 0, null, 0),
  (2, '222@g.us', 'Go club', 1, 126227808000, 0, 0, null, 0),
  (3, 'status@broadcast', null, 3, 800000500, 0, 0, null, 0),
  (4, '333@s.whatsapp.net', 'Gone', 0, 800000600, 0, 0, 'hi', 1),
  (5, '444@s.whatsapp.net', 'Nobody', 0, null, 0, 0, null, 0),
  (6, '555@g.us', 'Old group', 1, 700000000, 0, 1, 'from the summary', 0);
insert into ZWAGROUPMEMBER values (1, 'Lee', null, '999@s.whatsapp.net'), (2, null, null, '888@s.whatsapp.net');
insert into ZWAPROFILEPUSHNAME values (1, '888@s.whatsapp.net', 'Sam');
insert into ZWAMESSAGE values
  (1, 1, 799999000, 0, null, 'hello', 0, 'S1', null),
  (2, 1, 799999500, 1, null, null, 1, 'S2', 1),
  (3, 1, 800000000, 0, null, 'see you', 0, 'S3', null),
  (4, 2, 800000100, 0, 1, 'first move', 0, 'S4', null),
  (5, 2, 800000200, 0, 2, null, 3, 'S5', null),
  (6, 2, 800000300, 0, null, null, 6, 'S6', null);
''')
con.commit()
`;

function readerIn(dir: string) {
  const py = join(dir, 'read_whatsapp.py');
  writeFileSync(py, READ_WHATSAPP_PY);
  writeFileSync(join(dir, 'fixture.py'), FIXTURE_PY);
  const db = join(dir, 'ChatStorage.sqlite');
  execFileSync('python3', [join(dir, 'fixture.py'), db]);
  const read = (...args: string[]) =>
    JSON.parse(
      execFileSync('python3', ['-I', py, '--db', db, ...args]).toString()
    );
  return Object.assign(read, {
    sync: (
      chats: { jid: string; after?: string }[],
      ...args: string[]
    ): { chats: any[] } =>
      JSON.parse(
        execFileSync('python3', ['-I', py, '--db', db, 'sync', ...args], {
          env: { ...process.env, WA_CHATS: JSON.stringify(chats) },
        }).toString()
      ),
    /** Change the made-up database, as WhatsApp would. */
    sql: (statements: string) =>
      execFileSync('python3', [
        '-c',
        'import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.executescript(sys.argv[2]); c.commit()',
        db,
        statements,
      ]),
  });
}

/** Run `use` with a reader on a fresh made-up database. */
function withReader(use: (reader: ReturnType<typeof readerIn>) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'wa-'));
  try {
    use(readerIn(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const maybe = canRead ? test : test.skip;

maybe('the reader lists chats newest first, as a person would see them', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-'));
  try {
    const { chats } = readerIn(dir)('chats');
    t.deepEqual(
      chats.map((c: any) => c.name),
      // The group's placeholder date gives way to its newest message.
      ['Go club', 'Dana', 'Old group']
    );
    const [group, dana, old] = chats;
    // A group event is not the last message: the voice message before it is.
    t.like(group, { group: true, last: 'Voice message', from: 'Sam' });
    t.like(dana, { last: 'see you', from: null, unread: 2 });
    // A chat with no messages synced shows WhatsApp's own summary.
    t.like(old, { last: 'from the summary', archived: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

maybe(
  "the reader gives a chat's messages oldest first, with who wrote them",
  t => {
    const dir = mkdtempSync(join(tmpdir(), 'wa-'));
    try {
      const read = readerIn(dir);
      const { messages } = read('messages', '222@g.us');
      t.deepEqual(
        messages.map((m: any) => [m.from, m.text, m.system]),
        [
          ['Lee', 'first move', false],
          ['Sam', 'Voice message', false],
          [null, 'Group event', true],
        ]
      );
      const dana = read('messages', '111@s.whatsapp.net', '--limit', '2');
      t.deepEqual(
        dana.messages.map((m: any) => [m.from, m.text]),
        [
          ['You', 'Photo'],
          ['Dana', 'see you'],
        ]
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

const DANA = '111@s.whatsapp.net';
const CLUB = '222@g.us';
const ids = (chat: any) => chat.messages.map((m: any) => m.id);

maybe('a sync pages through whole chats, then gives only what is new', t => {
  withReader(reader => {
    const first = reader.sync([{ jid: DANA }, { jid: CLUB }], '--limit', '2');
    t.deepEqual(first.chats.map(ids), [['S1', 'S2'], []]);
    t.deepEqual(
      first.chats.map(c => [c.cursor, c.more]),
      [
        ['DB-1:2', true],
        ['DB-1:0', true],
      ]
    );
    t.like(first.chats[0].messages[1], {
      from: 'You',
      text: 'Photo',
      media: true,
      caption: 'the board',
    });

    const rest = reader.sync(
      first.chats.map(c => ({ jid: c.jid, after: c.cursor }))
    );
    // The group event is passed over, and the cursor moves beyond it.
    t.deepEqual(rest.chats.map(ids), [['S3'], ['S4', 'S5']]);
    t.deepEqual(
      rest.chats.map(c => [c.cursor, c.more]),
      [
        ['DB-1:3', false],
        ['DB-1:6', false],
      ]
    );

    // An old message the phone sent over late: older date, newer row.
    reader.sql(
      "insert into ZWAMESSAGE values (7, 1, 700000000, 0, null, 'from before', 0, 'S7', null)"
    );
    const late = reader.sync([{ jid: DANA, after: 'DB-1:3' }]);
    t.deepEqual(ids(late.chats[0]), ['S7']);
  });
});

maybe('a sync names messages deleted after they were read', t => {
  withReader(reader => {
    reader.sql(
      "update ZWAMESSAGE set ZMESSAGETYPE = 14, ZTEXT = 'left over' where Z_PK = 1"
    );
    const [seen] = reader.sync([{ jid: DANA, after: 'DB-1:3' }]).chats;
    t.deepEqual([ids(seen), seen.deleted], [[], ['S1']]);
    // Read for the first time, it says so and not what it said.
    const [fresh] = reader.sync([{ jid: DANA }]).chats;
    t.like(fresh.messages[0], { id: 'S1', text: 'Deleted message' });
  });
});

maybe('a sync starts over when WhatsApp made a new database', t => {
  withReader(reader => {
    const [chat] = reader.sync([{ jid: DANA, after: 'OLD-DB:900' }]).chats;
    t.deepEqual(ids(chat), ['S1', 'S2', 'S3']);
    t.is(chat.cursor, 'DB-1:3');
  });
});

maybe('a chat gone from WhatsApp does not stop the others', t => {
  withReader(reader => {
    const { chats } = reader.sync([{ jid: '000@g.us' }, { jid: DANA }]);
    t.deepEqual(chats[0], { jid: '000@g.us', missing: true });
    t.is(chats[1].messages.length, 3);
  });
});

maybe('a page never seals to more than the device passes on', t => {
  withReader(reader => {
    // 300 messages of 1,000 random hex characters: about 200 KB sealed.
    reader.sql(
      "with recursive n(i) as (select 100 union all select i + 1 from n where i < 399) insert into ZWAMESSAGE select i, 1, 800000000 + i, 0, null, hex(randomblob(500)), 0, 'B' || i, null from n"
    );
    let after: string | undefined;
    const seen: string[] = [];
    let pages = 0;
    for (let more = true; more; pages++) {
      const answer = reader.sync([{ jid: DANA, after }]);
      const packed = gzipSync(JSON.stringify(answer)).length;
      t.true((packed * 4) / 3 < 95_000);
      seen.push(...ids(answer.chats[0]));
      after = answer.chats[0].cursor;
      more = answer.chats[0].more;
    }
    t.true(pages > 1);
    t.is(new Set(seen).size, 303);
    t.is(seen.length, 303);
  });
});

maybe('what the reader seals, only the key holder opens', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wa-'));
  try {
    const { subtle } = webcrypto;
    const pair = await subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['encrypt', 'decrypt']
    );
    const spki = Buffer.from(
      await subtle.exportKey('spki', pair.publicKey)
    ).toString('base64');
    const pem = join(dir, 'app.pem');
    writeFileSync(
      pem,
      `-----BEGIN PUBLIC KEY-----\n${spki.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----\n`
    );
    const read = readerIn(dir);
    const { sealed } = read('--key', pem, 'chats');
    t.false(JSON.stringify(sealed).includes('Dana'));

    const b = (s: string) => Buffer.from(s, 'base64');
    const raw = await subtle.decrypt(
      { name: 'RSA-OAEP' },
      pair.privateKey,
      b(sealed.key)
    );
    const key = await subtle.importKey('raw', raw, 'AES-CBC', false, [
      'decrypt',
    ]);
    const gz = await subtle.decrypt(
      { name: 'AES-CBC', iv: b(sealed.iv) },
      key,
      b(sealed.data)
    );
    const { gunzipSync } = await import('node:zlib');
    t.deepEqual(
      JSON.parse(gunzipSync(Buffer.from(gz)).toString('utf8')),
      read('chats')
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
