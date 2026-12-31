import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { beforeEach, describe, expect, test } from 'vitest';
import * as Y from 'yjs';

import { sameText } from '../whatsapp/note-index';
import { parseWhatsAppChat } from '../whatsapp/parse';
import {
  syncedBlockId,
  type SyncedMessage,
  syncWhatsAppChat,
} from '../whatsapp/sync';
import { writeWhatsAppChat } from '../whatsapp/write';

const extensions = getStoreManager().config.init().value.get('store');
const JID = '15550001@s.whatsapp.net';

let store: Store;
let noteId: string;

beforeEach(() => {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  store = workspace.createDoc('doc').getStore({ extensions });
  store.load();
  const pageId = store.addBlock('notesgraph:page', { title: new Text('') });
  noteId = store.addBlock('notesgraph:note', {}, pageId);
  store.addBlock('notesgraph:paragraph', {}, noteId);
});

/** A made-up message; `when` is local time, as the note shows it. */
const msg = (
  id: string,
  when: string,
  from: string,
  text: string,
  more: Partial<SyncedMessage> = {}
): SyncedMessage => ({
  id,
  at: new Date(when.replace(' ', 'T')).getTime(),
  from,
  text,
  media: false,
  caption: null,
  ...more,
});
const sync = (messages: SyncedMessage[], deleted: string[] = []) =>
  syncWhatsAppChat(store, noteId, { jid: JID, messages, deleted });
const importText = (text: string, media = new Map<string, Blob>()) =>
  writeWhatsAppChat(store, noteId, parseWhatsAppChat(text), media, {
    readSize: async () => ({ width: 640, height: 480 }),
  });
const lines = () =>
  store
    .getModelById(noteId)!
    .children.map(block =>
      block.flavour === 'notesgraph:paragraph'
        ? block.text!.toString()
        : block.flavour
    );
const photo = () =>
  new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });

const TWO_DAYS = [
  msg('A1', '2025-12-31 21:41:05', 'Alex', 'Happy new year’s eve!'),
  msg('A2', '2025-12-31 21:42:00', 'You', 'Same to you'),
  msg('A3', '2026-01-01 09:05:00', 'Alex', 'Photo', {
    media: true,
    caption: 'Fireworks',
  }),
];

describe('syncing messages into a note', () => {
  test('writes a heading per day and a line per message, once', async () => {
    expect(await sync(TWO_DAYS)).toEqual({ added: 3, existing: 0, deleted: 0 });
    expect(await sync(TWO_DAYS)).toEqual({ added: 0, existing: 3, deleted: 0 });

    expect(lines()).toEqual([
      '2025-12-31',
      '21:41 Alex: Happy new year’s eve!',
      '21:42 You: Same to you',
      '2026-01-01',
      '09:05 Alex: Photo: Fireworks',
    ]);
    expect(store.getModelById(noteId)!.children[1].text!.toDelta()).toEqual([
      { insert: '21:41 ' },
      { insert: 'Alex', attributes: { bold: true } },
      { insert: ': Happy new year’s eve!' },
    ]);
  });

  test('new and late messages go where their time puts them, above what the user wrote', async () => {
    await sync(TWO_DAYS);
    store.addBlock(
      'notesgraph:paragraph',
      { text: new Text('my own note') },
      noteId
    );

    await sync([
      msg('A7', '2026-01-02 08:00', 'You', 'next day'),
      msg('A6', '2026-01-01 09:06', 'You', 'wow'),
      msg('A5', '2025-12-31 21:41:30', 'You', 'sent over late'),
      msg('A4', '2025-12-30 10:00', 'Alex', 'an older day'),
    ]);

    expect(lines()).toEqual([
      '2025-12-30',
      '10:00 Alex: an older day',
      '2025-12-31',
      '21:41 Alex: Happy new year’s eve!',
      '21:41 You: sent over late',
      '21:42 You: Same to you',
      '2026-01-01',
      '09:05 Alex: Photo: Fireworks',
      '09:06 You: wow',
      '2026-01-02',
      '08:00 You: next day',
      'my own note',
    ]);
  });

  test('the same words sent twice in a minute are two messages', async () => {
    const twice = [
      msg('B1', '2026-01-01 10:00:01', 'Alex', 'ok'),
      msg('B2', '2026-01-01 10:00:02', 'Alex', 'ok'),
    ];
    await sync(twice);
    await sync(twice);
    expect(lines()).toEqual(['2026-01-01', '10:00 Alex: ok', '10:00 Alex: ok']);
  });

  test('a message deleted in WhatsApp is blanked, and only once', async () => {
    await sync(TWO_DAYS);
    expect(await sync([], ['A1', 'never-read'])).toMatchObject({ deleted: 1 });
    expect(await sync([], ['A1'])).toMatchObject({ deleted: 0 });
    expect(lines()[1]).toBe('21:41 Alex: Deleted message');
  });

  test('a long chat is written whole and in order', async () => {
    const start = new Date('2026-01-01T00:00:00').getTime();
    const many = Array.from({ length: 1100 }, (_, i) => ({
      ...msg(`C${i}`, '2026-01-01 00:00', 'Alex', `line ${i}`),
      at: start + i * 3 * 60_000,
    }));
    await sync(many);
    const numbers = lines()
      .filter(line => line.includes('line '))
      .map(line => Number(line.split('line ')[1]));
    expect(numbers).toEqual(Array.from({ length: 1100 }, (_, i) => i));
  }, 120_000);

  test("isn't on the undo stack", async () => {
    store.resetHistory();
    store.addBlock('notesgraph:paragraph', { text: new Text('mine') }, noteId);
    await sync(TWO_DAYS);
    store.undo();
    expect(lines()).toContain('21:42 You: Same to you');
    expect(lines()).not.toContain('mine');
  });

  test('a write that fails is reported, so its cursor is not kept', async () => {
    store.readonly = true;
    await expect(sync(TWO_DAYS)).rejects.toThrow(/Couldn't write/);
  });

  test('two devices adding the same message at once leave it in once', async () => {
    const other = new TestWorkspace({ id: 'test' });
    other.meta.initialize();
    const theirs = other.createDoc('doc').getStore({ extensions });
    Y.applyUpdate(theirs.spaceDoc, Y.encodeStateAsUpdate(store.spaceDoc));
    theirs.load();

    await sync(TWO_DAYS);
    await syncWhatsAppChat(theirs, noteId, {
      jid: JID,
      messages: TWO_DAYS,
      deleted: [],
    });
    Y.applyUpdate(store.spaceDoc, Y.encodeStateAsUpdate(theirs.spaceDoc));

    // An open store keeps showing the block that lost; read the note anew.
    const later = new TestWorkspace({ id: 'test' });
    later.meta.initialize();
    const reopened = later.createDoc('doc').getStore({ extensions });
    Y.applyUpdate(reopened.spaceDoc, Y.encodeStateAsUpdate(store.spaceDoc));
    reopened.load();
    store = reopened;
    expect(lines()).toHaveLength(10);
    await sync([]);

    expect(lines()).toHaveLength(5);
    expect(new Set(lines()).size).toBe(5);
  });
});

describe('a note an export was imported into', () => {
  const EXPORT = [
    '31/12/25, 21:40 - Messages and calls are end-to-end encrypted.',
    '31/12/25, 21:41 - Alex: Happy new year’s eve!',
    '31/12/25, 21:42 - Robin: Same to you',
    '01/01/26, 09:05 - Alex: IMG-20260101-WA0001.jpg (file attached)',
    'Fireworks',
  ].join('\n');
  const media = () => new Map([['IMG-20260101-WA0001.jpg', photo()]]);

  test('sync adds only what the export lacks', async () => {
    await importText(EXPORT, media());
    const before = lines();
    expect(
      await sync([...TWO_DAYS, msg('A4', '2026-01-01 09:06', 'You', 'wow')])
    ).toEqual({ added: 1, existing: 3, deleted: 0 });
    expect(lines()).toEqual([...before, '09:06 You: wow']);
  });

  test('importing after a sync adds the files and system lines, no repeats', async () => {
    await sync(TWO_DAYS);
    await importText(EXPORT, media());
    const merged = [
      '2025-12-31',
      '21:40 Messages and calls are end-to-end encrypted.',
      '21:41 Alex: Happy new year’s eve!',
      '21:42 You: Same to you',
      '2026-01-01',
      '09:05 Alex: Photo: Fireworks',
      'notesgraph:image',
    ];
    expect(lines()).toEqual(merged);

    expect(await importText(EXPORT, media())).toMatchObject({ added: 0 });
    await sync(TWO_DAYS);
    expect(lines()).toEqual(merged);
  });

  test('an export with AM/PM times and omitted media matches too', async () => {
    await importText(
      [
        '12/31/25, 9:41 PM - Alex: Happy new year’s eve!',
        '12/31/25, 9:42 PM - Robin: Same to you',
        '1/1/26, 9:05 AM - Alex: <Media omitted>',
      ].join('\n')
    );
    expect(await sync(TWO_DAYS)).toMatchObject({ added: 0 });
  });

  test('two people saying the same in one minute both stay', async () => {
    await importText('01/01/26, 10:00 - Alex: ok');
    await sync([
      msg('D1', '2026-01-01 10:00:01', 'Sam', 'ok'),
      msg('D2', '2026-01-01 10:00:02', 'Alex', 'ok'),
    ]);
    expect(lines()).toEqual(['2026-01-01', '10:00 Alex: ok', '10:00 Sam: ok']);
  });
});

test('sameText reads a mention, an edit and a delete as an export writes them', () => {
  expect(
    sameText('hi @4915550001 and @4915550002!', 'hi @Alex B and @Sam!')
  ).toBe(true);
  expect(sameText('hi @4915550001', 'hi @')).toBe(false);
  expect(sameText('hi @4915550001 bye', 'hi @Alex ciao')).toBe(false);
  expect(sameText('fixed', 'fixed <This message was edited>')).toBe(true);
  expect(sameText('Deleted message', 'This message was deleted')).toBe(true);
});

test('the block id holds the chat, so ids shared by two chats stay apart', () => {
  expect(syncedBlockId('a@g.us', '1')).toMatch(/^wa-m-[0-9a-f]{16}$/);
  expect(syncedBlockId('a@g.us', '1')).not.toBe(syncedBlockId('b@g.us', '1'));
});
