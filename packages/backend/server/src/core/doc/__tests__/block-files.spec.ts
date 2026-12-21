import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown } from '../../../native';
import { blockFiles, BlockNotFoundError } from '../blocksuite-headless';

const docId = 'note';

/** The note's top blocks, and a way to put a block under one of them. */
function open(binary: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  const top = (note!.get('sys:children') as Y.Array<string>).toArray();
  const addUnder = (parentId: string, id: string, props: object) => {
    const block = new Y.Map<unknown>();
    blocks.set(id, block);
    block.set('sys:id', id);
    block.set('sys:children', new Y.Array<string>());
    for (const [key, value] of Object.entries(props)) block.set(key, value);
    (blocks.get(parentId)!.get('sys:children') as Y.Array<string>).push([id]);
  };
  const parentOf = (id: string) => {
    let found = '';
    blocks.forEach((block, key) => {
      const children = block.get('sys:children');
      if (children instanceof Y.Array && children.toArray().includes(id)) {
        found = key;
      }
    });
    return found;
  };
  const insertAfter = (
    parentId: string,
    afterId: string,
    id: string,
    props: object
  ) => {
    const block = new Y.Map<unknown>();
    blocks.set(id, block);
    block.set('sys:id', id);
    block.set('sys:children', new Y.Array<string>());
    for (const [key, value] of Object.entries(props)) block.set(key, value);
    const children = blocks
      .get(parentId)!
      .get('sys:children') as Y.Array<string>;
    children.insert(children.toArray().indexOf(afterId) + 1, [id]);
  };
  return {
    top,
    addUnder,
    parentOf,
    insertAfter,
    binary: () => Y.encodeStateAsUpdate(doc),
  };
}

test('the files on a line and under it, the line first', t => {
  const note = open(
    createDocWithMarkdown('Games', 'A game I photographed\n\nOther', docId)
  );
  const [line, other] = note.top;
  note.addUnder(line, 'video', {
    'sys:flavour': 'notesgraph:attachment',
    'prop:sourceId': 'video-key',
    'prop:name': 'review.mp4',
    'prop:type': 'video/mp4',
  });
  note.addUnder('video', 'photo', {
    'sys:flavour': 'notesgraph:image',
    'prop:sourceId': 'photo-key',
  });
  note.addUnder(other, 'elsewhere', {
    'sys:flavour': 'notesgraph:image',
    'prop:sourceId': 'not-this-one',
  });

  t.deepEqual(blockFiles(note.binary(), docId, line), [
    {
      blockId: 'video',
      flavour: 'attachment',
      key: 'video-key',
      name: 'review.mp4',
      type: 'video/mp4',
    },
    {
      blockId: 'photo',
      flavour: 'image',
      key: 'photo-key',
      name: null,
      type: null,
    },
  ]);
  t.deepEqual(
    blockFiles(note.binary(), docId, 'photo').map(f => f.key),
    ['photo-key']
  );
});

test('a line with no files has none; an image not yet uploaded is skipped', t => {
  const note = open(createDocWithMarkdown('Games', 'Just text', docId));
  const [line] = note.top;
  note.addUnder(line, 'uploading', {
    'sys:flavour': 'notesgraph:image',
    'prop:sourceId': '',
  });
  t.deepEqual(blockFiles(note.binary(), docId, line), []);
});

test('with nothing under the line, the files right after it', t => {
  const note = open(
    createDocWithMarkdown('Games', 'A game\n\nNext line', docId)
  );
  const [line, next] = note.top;
  const noteId = note.parentOf(line);
  note.insertAfter(noteId, line, 'photo', {
    'sys:flavour': 'notesgraph:image',
    'prop:sourceId': 'photo-key',
  });
  note.insertAfter(noteId, 'photo', 'video', {
    'sys:flavour': 'notesgraph:attachment',
    'prop:sourceId': 'video-key',
    'prop:name': 'game.mp4',
    'prop:type': 'video/mp4',
  });
  note.addUnder(next, 'later', {
    'sys:flavour': 'notesgraph:image',
    'prop:sourceId': 'not-this-one',
  });

  t.deepEqual(
    blockFiles(note.binary(), docId, line).map(f => f.key),
    ['photo-key', 'video-key']
  );
  // The line after the files ends them: it has none of its own to give.
  t.deepEqual(
    blockFiles(note.binary(), docId, next).map(f => f.key),
    ['not-this-one']
  );
});

test('a block that is not in the note is refused', t => {
  const note = open(createDocWithMarkdown('Games', 'Text', docId));
  t.throws(() => blockFiles(note.binary(), docId, 'missing'), {
    instanceOf: BlockNotFoundError,
  });
});
