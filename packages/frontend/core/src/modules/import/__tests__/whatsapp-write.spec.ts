import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { beforeEach, describe, expect, test } from 'vitest';

import { parseWhatsAppChat } from '../whatsapp/parse';
import { writeWhatsAppChat } from '../whatsapp/write';

const extensions = getStoreManager().config.init().value.get('store');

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

const size = async () => ({ width: 640, height: 480 });
const write = (text: string, media = new Map<string, Blob>()) =>
  writeWhatsAppChat(store, noteId, parseWhatsAppChat(text), media, {
    readSize: size,
  });
const lines = () =>
  store
    .getModelById(noteId)!
    .children.map(block =>
      block.flavour === 'notesgraph:paragraph'
        ? block.text!.toString()
        : block.flavour
    );
const file = (type: string) => new Blob([new Uint8Array([1, 2, 3])], { type });

// Synthetic chats, not real ones.
const FIRST_EXPORT = [
  '31/12/25, 21:41 - Alex: Happy new year’s eve!',
  '31/12/25, 21:42 - Sam: Same to you',
  'see you tomorrow',
  '01/01/26, 09:05 - Alex: IMG-20260101-WA0001.jpg (file attached)',
  'Fireworks',
].join('\n');

const LATER_EXPORT = [
  FIRST_EXPORT,
  '01/01/26, 09:06 - Sam: Wow',
  '02/01/26, 08:00 - Alex: PTT-20260102-WA0002.opus (file attached)',
].join('\n');

describe('writeWhatsAppChat', () => {
  test('writes a heading per day, a line per message, files where they were', async () => {
    const media = new Map([['IMG-20260101-WA0001.jpg', file('image/jpeg')]]);

    expect(await write(FIRST_EXPORT, media)).toEqual({
      added: 3,
      existing: 0,
    });

    expect(lines()).toEqual([
      '2025-12-31',
      '21:41 Alex: Happy new year’s eve!',
      '21:42 Sam: Same to you\nsee you tomorrow',
      '2026-01-01',
      '09:05 Alex:',
      'notesgraph:image',
      'Fireworks',
    ]);
    const children = store.getModelById(noteId)!.children;
    expect(children[0].props).toMatchObject({ type: 'h2' });
    expect(children[5].props).toMatchObject({ width: 640, height: 480 });
    const sourceId = (children[5].props as { sourceId: string }).sourceId;
    expect(await store.blobSync.get(sourceId)).toBeTruthy();
  });

  test('importing the same export again adds nothing', async () => {
    const media = new Map([['IMG-20260101-WA0001.jpg', file('image/jpeg')]]);
    await write(FIRST_EXPORT, media);
    const before = store.getModelById(noteId)!.children.map(b => b.id);

    expect(await write(FIRST_EXPORT, media)).toEqual({
      added: 0,
      existing: 3,
    });
    expect(store.getModelById(noteId)!.children.map(b => b.id)).toEqual(before);
  });

  test('a later export adds only the new messages, in place', async () => {
    const media = new Map([
      ['IMG-20260101-WA0001.jpg', file('image/jpeg')],
      ['PTT-20260102-WA0002.opus', file('audio/ogg')],
    ]);
    await write(FIRST_EXPORT, media);
    // something the user wrote under the chat stays below it
    store.addBlock(
      'notesgraph:paragraph',
      { text: new Text('my own note') },
      noteId
    );

    expect(await write(LATER_EXPORT, media)).toEqual({
      added: 2,
      existing: 3,
    });
    expect(lines()).toEqual([
      '2025-12-31',
      '21:41 Alex: Happy new year’s eve!',
      '21:42 Sam: Same to you\nsee you tomorrow',
      '2026-01-01',
      '09:05 Alex:',
      'notesgraph:image',
      'Fireworks',
      '09:06 Sam: Wow',
      '2026-01-02',
      '08:00 Alex:',
      'notesgraph:attachment',
      'my own note',
    ]);
    const voice = store.getModelById(noteId)!.children[10];
    expect(voice.props).toMatchObject({
      name: 'PTT-20260102-WA0002.opus',
      type: 'audio/ogg',
      embed: true,
    });
  });

  test('keeps repeated messages from the same minute, once each', async () => {
    const text = [
      '31/12/25, 21:41 - Alex: ok',
      '31/12/25, 21:41 - Alex: ok',
    ].join('\n');

    await write(text);
    await write(text);

    expect(lines()).toEqual(['2025-12-31', '21:41 Alex: ok', '21:41 Alex: ok']);
  });

  test('writes a chat longer than one batch in order, once', async () => {
    const text = Array.from(
      { length: 1100 },
      (_, i) =>
        `0${1 + Math.floor(i / 400)}/01/26, 10:${String(i % 60).padStart(2, '0')} - Alex: line ${i}`
    ).join('\n');

    expect(await write(text)).toEqual({ added: 1100, existing: 0 });
    expect(await write(text)).toEqual({ added: 0, existing: 1100 });

    const written = lines();
    expect(written).toHaveLength(1103);
    expect(written.filter(line => /^\d{4}-/.test(line))).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ]);
    const order = written
      .filter(line => line.includes('line '))
      .map(line => Number(line.split('line ')[1]));
    expect(order).toEqual(Array.from({ length: 1100 }, (_, i) => i));
  }, 120_000);

  test('keeps file order when a date comes back (a phone clock change)', async () => {
    await write(
      [
        '31/12/25, 23:50 - Alex: first',
        '01/01/26, 00:05 - Sam: second',
        '31/12/25, 23:58 - Alex: third, sent with the clock behind',
      ].join('\n')
    );

    expect(lines()).toEqual([
      '2025-12-31',
      '23:50 Alex: first',
      '2026-01-01',
      '00:05 Sam: second',
      '23:58 Alex: third, sent with the clock behind',
    ]);
  });

  test('adds the file once an export includes it', async () => {
    // exported without the zip: the marker has no file yet
    await write(FIRST_EXPORT);
    expect(lines()).toContain('IMG-20260101-WA0001.jpg (not in this export)');

    const media = new Map([['IMG-20260101-WA0001.jpg', file('image/jpeg')]]);
    expect(await write(FIRST_EXPORT, media)).toMatchObject({ added: 1 });

    expect(lines()).toEqual([
      '2025-12-31',
      '21:41 Alex: Happy new year’s eve!',
      '21:42 Sam: Same to you\nsee you tomorrow',
      '2026-01-01',
      '09:05 Alex:',
      'notesgraph:image',
      'Fireworks',
    ]);
  });

  test('an export made without media matches the one made with it', async () => {
    const without = [
      '01/01/26, 09:05 - Alex: <Media omitted>',
      '01/01/26, 09:06 - Sam: nice',
    ].join('\n');
    const withMedia = [
      '01/01/26, 09:05 - Alex: IMG-20260101-WA0001.jpg (file attached)',
      '01/01/26, 09:06 - Sam: nice',
    ].join('\n');
    await write(without);

    const media = new Map([['IMG-20260101-WA0001.jpg', file('image/jpeg')]]);
    expect(await write(withMedia, media)).toEqual({ added: 1, existing: 1 });

    expect(lines()).toEqual([
      '2026-01-01',
      '09:05 Alex: <Media omitted>',
      'notesgraph:image',
      '09:06 Sam: nice',
    ]);
  });

  test('links web addresses and sets system lines apart', async () => {
    await write(
      [
        '31/12/25, 21:41 - Alex created group "Trip"',
        '31/12/25, 21:42 - Alex: see https://example.com/plan',
      ].join('\n')
    );

    const [, system, message] = store.getModelById(noteId)!.children;
    expect(system.text!.toDelta()).toEqual([
      { insert: '21:41 ' },
      { insert: 'Alex created group "Trip"', attributes: { italic: true } },
    ]);
    expect(message.text!.toDelta()).toContainEqual({
      insert: 'https://example.com/plan',
      attributes: { link: 'https://example.com/plan' },
    });
  });
});
