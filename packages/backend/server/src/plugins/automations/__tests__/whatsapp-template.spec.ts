import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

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
  ZISFROMME integer, ZGROUPMEMBER integer, ZTEXT text, ZMESSAGETYPE integer);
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
  (1, 1, 799999000, 0, null, 'hello', 0),
  (2, 1, 799999500, 1, null, null, 1),
  (3, 1, 800000000, 0, null, 'see you', 0),
  (4, 2, 800000100, 0, 1, 'first move', 0),
  (5, 2, 800000200, 0, 2, null, 3),
  (6, 2, 800000300, 0, null, null, 6);
''')
con.commit()
`;

function readerIn(dir: string) {
  const py = join(dir, 'read_whatsapp.py');
  writeFileSync(py, READ_WHATSAPP_PY);
  writeFileSync(join(dir, 'fixture.py'), FIXTURE_PY);
  const db = join(dir, 'ChatStorage.sqlite');
  execFileSync('python3', [join(dir, 'fixture.py'), db]);
  return (...args: string[]) =>
    JSON.parse(
      execFileSync('python3', ['-I', py, '--db', db, ...args]).toString()
    );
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
