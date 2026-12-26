import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown } from '../../../native';
import { BlockNotFoundError, insertUnderBlock } from '../blocksuite-headless';

const docId = 'note';

function load(binary: Uint8Array, ...updates: Uint8Array[]) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  for (const update of updates) Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  const kids = (id: string) =>
    (blocks.get(id)!.get('sys:children') as Y.Array<string>).toArray();
  const text = (id: string) => blocks.get(id)!.get('prop:text') as Y.Text;
  const line = (id: string) => {
    const block = blocks.get(id)!;
    const flavour = String(block.get('sys:flavour')).replace('notesgraph:', '');
    return `${flavour}/${block.get('prop:type')}: ${text(id).toString()}`;
  };
  return {
    blocks,
    top: (note!.get('sys:children') as Y.Array<string>).toArray(),
    kids,
    text,
    line,
  };
}

const note = () =>
  createDocWithMarkdown(
    'Videos',
    'Watch https://youtu.be/dQw4w9WgXcQ\n\nAnother line.',
    docId
  );

test('lines go under the block as its last children, nothing else changes', t => {
  const original = note();
  const before = load(original);
  const [first, second] = before.top;

  const { update, blockIds } = insertUnderBlock(original, docId, first, [
    { text: 'Transcript failed: no network' },
    { text: 'See [the docs](https://example.com/d).' },
  ]);
  const after = load(original, update);

  t.deepEqual(after.top, before.top);
  t.deepEqual(after.kids(first), blockIds);
  t.deepEqual(blockIds.map(after.line), [
    'paragraph/text: Transcript failed: no network',
    'paragraph/text: See the docs.',
  ]);
  t.deepEqual(after.text(blockIds[1]).toDelta(), [
    { insert: 'See ' },
    { insert: 'the docs', attributes: { link: 'https://example.com/d' } },
    { insert: '.' },
  ]);
  t.is(
    JSON.stringify(after.blocks.get(second)!.toJSON()),
    JSON.stringify(before.blocks.get(second)!.toJSON())
  );
});

test('a result with a note and paragraphs is a folded bullet linking the note', t => {
  const original = note();
  const [first] = load(original).top;

  const { update, blockIds } = insertUnderBlock(original, docId, first, [
    {
      text: 'Transcript (English captions):',
      linkDocId: 'doc-42',
      children: ['[0:00] Hello and welcome.', '[0:31] Goodbye.'],
    },
  ]);
  const after = load(original, update);
  const [added] = blockIds;

  t.is(after.line(added), 'list/bulleted: Transcript (English captions): ');
  t.is(after.blocks.get(added)!.get('prop:collapsed'), true);
  t.deepEqual(after.text(added).toDelta(), [
    { insert: 'Transcript (English captions):' },
    {
      insert: ' ',
      attributes: { reference: { type: 'LinkedPage', pageId: 'doc-42' } },
    },
  ]);
  t.deepEqual(after.kids(added).map(after.line), [
    'paragraph/text: [0:00] Hello and welcome.',
    'paragraph/text: [0:31] Goodbye.',
  ]);
});

test('a second result goes after the first', t => {
  const original = note();
  const [first] = load(original).top;
  const one = insertUnderBlock(original, docId, first, [{ text: 'one' }]);
  const merged = Y.mergeUpdates([original, one.update]);
  const two = insertUnderBlock(merged, docId, first, [{ text: 'two' }]);
  const after = load(merged, two.update);
  t.deepEqual(after.kids(first).map(after.line), [
    'paragraph/text: one',
    'paragraph/text: two',
  ]);
});

test('a block that shows no children gets the lines right after it', t => {
  const original = note();
  const before = load(original);
  const [first, second] = before.top;
  // Make the first block one that can't nest, as a bookmark or an embed is.
  const doc = new Y.Doc();
  Y.applyUpdate(doc, original);
  doc
    .getMap<Y.Map<unknown>>('blocks')
    .get(first)!
    .set('sys:flavour', 'notesgraph:bookmark');
  const withBookmark = Y.encodeStateAsUpdate(doc);

  const { update, blockIds } = insertUnderBlock(withBookmark, docId, first, [
    { text: 'Transcript:', linkDocId: 'doc-42' },
  ]);
  const after = load(withBookmark, update);
  t.deepEqual(after.top, [first, blockIds[0], second]);
  t.deepEqual(after.kids(first), []);
});

test('a block that is not in the note is refused', t => {
  t.throws(() => insertUnderBlock(note(), docId, 'nope', [{ text: 'x' }]), {
    instanceOf: BlockNotFoundError,
  });
});

test('a code item is a code block with its language, beside lines', t => {
  const original = note();
  const [first] = load(original).top;
  const sgf = '(;GM[1]SZ[19]\nAB[dd]AW[pp])';

  const { update, blockIds } = insertUnderBlock(original, docId, first, [
    { text: 'Board from the photo:' },
    { text: '', code: { text: sgf, language: 'sgf' } },
  ]);
  const after = load(original, update);

  t.deepEqual(after.kids(first), blockIds);
  const code = after.blocks.get(blockIds[1])!;
  t.is(code.get('sys:flavour'), 'notesgraph:code');
  t.is(code.get('prop:language'), 'sgf');
  t.is(code.get('prop:wrap'), false);
  // The text keeps its line breaks: a code block is not one line.
  t.is(after.text(blockIds[1]).toString(), sgf);
});

test('a code item without a language is plain text', t => {
  const original = note();
  const [first] = load(original).top;

  const { update, blockIds } = insertUnderBlock(original, docId, first, [
    { text: '', code: { text: 'echo hi' } },
  ]);

  t.is(
    load(original, update).blocks.get(blockIds[0])!.get('prop:language'),
    null
  );
});
