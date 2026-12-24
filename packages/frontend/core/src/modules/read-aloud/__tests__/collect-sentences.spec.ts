import { NoteDisplayMode } from '@blocksuite/notesgraph/model';
import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { beforeEach, describe, expect, test } from 'vitest';

import { collectSentences } from '../utils/collect-sentences';

const extensions = getStoreManager().config.init().value.get('store');

let store: Store;
let pageId: string;
let noteId: string;

beforeEach(() => {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  store = workspace.createDoc('doc').getStore({ extensions });
  store.load();
  pageId = store.addBlock('notesgraph:page', { title: new Text('') });
  noteId = store.addBlock('notesgraph:note', {}, pageId);
});

const add = (
  flavour: string,
  text: string | ConstructorParameters<typeof Text>[0],
  props: object = {},
  parent = noteId
) =>
  store.addBlock(
    `notesgraph:${flavour}`,
    { text: new Text(text), ...props },
    parent
  );

const collect = (title = '') =>
  collectSentences(store, {
    title,
    titleOf: id => (id === 'linked' ? 'Vol. 2 Plans' : undefined),
  });
const said = (title?: string) => collect(title).map(({ text }) => text);

describe('collectSentences', () => {
  test('reads the title, then each block in page order', () => {
    add('paragraph', 'Shopping', { type: 'h1' });
    const parent = add('list', 'Fruit. Fresh ones.', { type: 'todo' });
    add('list', 'Apples', { type: 'bulleted' }, parent);
    add('paragraph', 'Done.');

    expect(said('My week')).toEqual([
      'My week',
      'Shopping',
      'Fruit.',
      'Fresh ones.',
      'Apples',
      'Done.',
    ]);
  });

  test('says which part of which block each sentence is', () => {
    const id = add('paragraph', 'One. Two.');

    expect(collect('Title')).toEqual([
      { blockId: null, start: 0, end: 5, source: 'Title', text: 'Title' },
      { blockId: id, start: 0, end: 4, source: 'One.', text: 'One.' },
      { blockId: id, start: 5, end: 9, source: 'Two.', text: 'Two.' },
    ]);
  });

  test('skips code blocks and web addresses', () => {
    add('paragraph', 'Before');
    add('code', 'const a = 1;');
    add('paragraph', [
      { insert: 'See ' },
      {
        insert: 'example.com/a',
        attributes: { link: 'https://example.com/a' },
      },
      { insert: ' or ' },
      { insert: 'the guide', attributes: { link: 'https://example.com/b' } },
      { insert: '.' },
    ] as never);
    add('paragraph', 'https://example.com/only');

    expect(said()).toEqual(['Before', 'See or the guide.']);
  });

  test('says a linked note by its title, in the range of its chip', () => {
    add('paragraph', [
      { insert: 'Read ' },
      {
        insert: ' ',
        attributes: { reference: { type: 'LinkedPage', pageId: 'linked' } },
      },
      { insert: ' first. Then go.' },
    ] as never);

    expect(collect()).toMatchObject([
      {
        start: 0,
        end: 13,
        source: 'Read   first.',
        text: 'Read Vol. 2 Plans first.',
      },
      { start: 14, end: 22, text: 'Then go.' },
    ]);
  });

  test('leaves out a task state, its tags and formulas', () => {
    add('list', [
      { insert: ' ', attributes: { orgStatus: 'TODO' } },
      { insert: ' Call home ' },
      { insert: '#personal', attributes: { orgTag: true } },
      { insert: ' ', attributes: { latex: 'x^2' } },
    ] as never);

    expect(said()).toEqual(['Call home']);
  });

  test('leaves out what is folded away', () => {
    const list = add('list', 'Folded list', { collapsed: true });
    add('list', 'Hidden item', {}, list);
    add('paragraph', 'Folded heading', { type: 'h2', collapsed: true });
    add('paragraph', 'Hidden text');
    add('paragraph', 'Next heading', { type: 'h2' });
    add('paragraph', 'Shown text');

    expect(said()).toEqual([
      'Folded list',
      'Folded heading',
      'Next heading',
      'Shown text',
    ]);
  });

  test('leaves out notes that are only on the canvas', () => {
    add('paragraph', 'On the page');
    const canvas = store.addBlock(
      'notesgraph:note',
      { displayMode: NoteDisplayMode.EdgelessOnly },
      pageId
    );
    add('paragraph', 'On the canvas', {}, canvas);

    expect(said()).toEqual(['On the page']);
  });

  test('nothing for an empty note', () => {
    add('paragraph', '');
    expect(collect()).toEqual([]);
  });
});
