import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { beforeEach, describe, expect, test } from 'vitest';

import {
  sharedContentTitle,
  sharedTextSegments,
  writeSharedContent,
} from '../utils/shared-content';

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
});

const children = () => store.getModelById(noteId)!.children;
const image = (type = 'image/jpeg') =>
  new Blob([new Uint8Array([1, 2, 3, 4])], { type });
const size = async () => ({ width: 640, height: 480 });

describe('sharedTextSegments', () => {
  test('cards the link and keeps the words around it', () => {
    expect(sharedTextSegments('Look at this\nhttps://example.com/a b')).toEqual(
      [
        { type: 'text', value: 'Look at this' },
        { type: 'url', value: 'https://example.com/a' },
        { type: 'text', value: 'b' },
      ]
    );
  });

  test('has nothing for an image shared without text', () => {
    expect(sharedTextSegments('')).toEqual([]);
  });
});

describe('sharedContentTitle', () => {
  test('names a note of images alone after them', () => {
    expect(sharedContentTitle([], 1)).toBe('Shared image');
    expect(sharedContentTitle([], 3)).toBe('Shared images');
  });

  test("prefers the app's title, then the text, then the link's host", () => {
    const segments = sharedTextSegments('https://example.com/a');
    expect(sharedContentTitle(segments, 1, ' Article ')).toBe('Article');
    expect(sharedContentTitle(segments, 1)).toBe('example.com');
    expect(sharedContentTitle(sharedTextSegments('Caption'), 1)).toBe(
      'Caption'
    );
  });
});

describe('writeSharedContent', () => {
  test('adds each shared image as an image block, after the text', async () => {
    const photos = [image(), image('image/png')];

    await writeSharedContent(
      store,
      noteId,
      sharedTextSegments('Caption'),
      photos,
      size
    );

    const [caption, first, second] = children();
    expect(caption.text?.toString()).toBe('Caption');
    for (const block of [first, second]) {
      expect(block.flavour).toBe('notesgraph:image');
      expect(block.props).toMatchObject({ size: 4, width: 640, height: 480 });
    }
    const sourceId = (first.props as { sourceId: string }).sourceId;
    expect(await store.blobSync.get(sourceId)).toBeTruthy();
  });

  test('leaves out a shared file that is not an image', async () => {
    await writeSharedContent(
      store,
      noteId,
      [],
      [image('application/pdf')],
      size
    );

    expect(children()).toEqual([]);
  });
});
