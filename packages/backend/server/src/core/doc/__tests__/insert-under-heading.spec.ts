import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown } from '../../../native';
import {
  insertTodosUnderHeading,
  insertUnderHeading,
} from '../blocksuite-headless';

const docId = 'journal';

/** The note's children, in order, as "flavour/type: text" with the block id. */
function outline(binary: Uint8Array, ...updates: Uint8Array[]) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  for (const update of updates) Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  const ids = (note!.get('sys:children') as Y.Array<string>).toArray();
  return ids.map(id => {
    const block = blocks.get(id)!;
    const flavour = String(block.get('sys:flavour')).replace('notesgraph:', '');
    const text = block.get('prop:text');
    return {
      id,
      line: `${flavour}/${block.get('prop:type')}: ${text instanceof Y.Text ? text.toString() : ''}`,
      delta: text instanceof Y.Text ? text.toDelta() : null,
      json: JSON.stringify(block.toJSON()),
    };
  });
}

const journal = () =>
  createDocWithMarkdown(
    '2026-11-26',
    '## notes-graph\n\n- [ ] \n\n## workflow\n\n- [ ] \n\n## Inbox\n\nSomething I wrote.',
    docId
  );

test('fills the empty todo under the heading, matching its name loosely', t => {
  const original = journal();
  const before = outline(original);

  const delta = insertUnderHeading(original, docId, 'notes graph', [
    'PERSONAL-1 Do the thing',
  ]);
  const after = outline(original, delta);

  t.deepEqual(
    after.map(b => b.line),
    [
      'paragraph/h2: notes-graph',
      'list/todo: PERSONAL-1 Do the thing',
      'paragraph/h2: workflow',
      'list/todo: ',
      'paragraph/h2: Inbox',
      'paragraph/text: Something I wrote.',
    ]
  );
  // Same blocks, same ids: only the filled todo's text changed.
  t.deepEqual(
    after.map(b => b.id),
    before.map(b => b.id)
  );
  for (const [i, block] of before.entries()) {
    if (i !== 1) t.is(after[i].json, block.json, `block ${i} untouched`);
  }
});

test('adds after the section’s items, before a subheading', t => {
  const original = createDocWithMarkdown(
    '2026-11-26',
    '## notes-graph\n\n- [ ] First\n\n### todos:\n\n- [ ] Later\n\n## Inbox',
    docId
  );
  const before = outline(original);

  const delta = insertUnderHeading(original, docId, 'notes-graph', [
    'Second',
    'Third',
  ]);
  const after = outline(original, delta);

  t.deepEqual(
    after.map(b => b.line),
    [
      'paragraph/h2: notes-graph',
      'list/todo: First',
      'list/todo: Second',
      'list/todo: Third',
      'paragraph/h3: todos:',
      'list/todo: Later',
      'paragraph/h2: Inbox',
    ]
  );
  for (const block of before) {
    t.is(
      after.find(b => b.id === block.id)?.json,
      block.json,
      `${block.line} untouched`
    );
  }
});

test('adds a missing heading before Inbox', t => {
  const original = journal();

  const delta = insertUnderHeading(original, docId, 'docs', ['A task']);

  t.deepEqual(
    outline(original, delta).map(b => b.line),
    [
      'paragraph/h2: notes-graph',
      'list/todo: ',
      'paragraph/h2: workflow',
      'list/todo: ',
      'paragraph/h2: docs',
      'list/todo: A task',
      'paragraph/h2: Inbox',
      'paragraph/text: Something I wrote.',
    ]
  );
});

test('adds a missing heading at the end when there is no Inbox', t => {
  const original = createDocWithMarkdown('2026-11-26', 'Just a line.', docId);

  const delta = insertUnderHeading(original, docId, 'workflow', ['A task']);

  t.deepEqual(
    outline(original, delta).map(b => b.line),
    [
      'paragraph/text: Just a line.',
      'paragraph/h2: workflow',
      'list/todo: A task',
    ]
  );
});

test('tells apart headings written in other scripts', t => {
  // Both used to reduce to the same empty name, so this went under 中文.
  const original = createDocWithMarkdown(
    '2026-11-26',
    '## 中文\n\n- [ ] \n\n## Inbox',
    docId
  );

  const delta = insertUnderHeading(original, docId, 'Привет', ['A task']);

  t.deepEqual(
    outline(original, delta).map(b => b.line),
    [
      'paragraph/h2: 中文',
      'list/todo: ',
      'paragraph/h2: Привет',
      'list/todo: A task',
      'paragraph/h2: Inbox',
    ]
  );
});

test('matches a heading in another script loosely, and an emoji one whole', t => {
  const original = createDocWithMarkdown(
    '2026-11-26',
    '## 🚀\n\n- [ ] \n\n## Привет мир\n\n- [ ] ',
    docId
  );

  const cyrillic = insertUnderHeading(original, docId, 'привет-мир', ['A']);
  t.deepEqual(
    outline(original, cyrillic).map(b => b.line),
    ['paragraph/h2: 🚀', 'list/todo: ', 'paragraph/h2: Привет мир', 'list/todo: A']
  );

  const emoji = insertUnderHeading(original, docId, '🎉', ['B']);
  t.deepEqual(
    outline(original, emoji).map(b => b.line),
    [
      'paragraph/h2: 🚀',
      'list/todo: ',
      'paragraph/h2: Привет мир',
      'list/todo: ',
      'paragraph/h2: 🎉',
      'list/todo: B',
    ]
  );
});

test('a markdown link becomes linked text', t => {
  const original = journal();

  const delta = insertUnderHeading(original, docId, 'workflow', [
    '[PERSONAL-2](https://example.com/p/2) Fix it #repo:workflow',
  ]);
  const item = outline(original, delta)[3];

  t.is(item.line, 'list/todo: PERSONAL-2 Fix it #repo:workflow');
  t.deepEqual(item.delta, [
    { insert: 'PERSONAL-2', attributes: { link: 'https://example.com/p/2' } },
    { insert: ' Fix it #repo:workflow' },
  ]);
});

/**
 * A journal day as the app's scaffoldJournalSections lays one out: each h2
 * holds its to-dos as children, the last one empty, and the section's
 * "todos:" Task List follows the heading in the note.
 */
function scaffoldedJournal(sections: { name: string; todos: string[] }[]) {
  const doc = new Y.Doc();
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let next = 0;
  const add = (props: Record<string, unknown>, children: string[] = []) => {
    const id = `b${next++}`;
    const block = new Y.Map<unknown>();
    const kids = new Y.Array<string>();
    kids.push(children);
    block.set('sys:id', id);
    block.set('sys:children', kids);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'prop:text' || key === 'prop:title') {
        const text = new Y.Text();
        text.insert(0, String(value));
        block.set(key, text);
      } else {
        block.set(key, value);
      }
    }
    blocks.set(id, block);
    return id;
  };
  const noteChildren = sections.flatMap(section => [
    add(
      {
        'sys:flavour': 'notesgraph:paragraph',
        'prop:type': 'h2',
        'prop:text': section.name,
      },
      [...section.todos, ''].map(text =>
        add({
          'sys:flavour': 'notesgraph:list',
          'prop:type': 'todo',
          'prop:text': text,
          'prop:checked': false,
        })
      )
    ),
    add({ 'sys:flavour': 'notesgraph:database', 'prop:title': 'todos:' }),
  ]);
  add({ 'sys:flavour': 'notesgraph:note' }, noteChildren);
  return Y.encodeStateAsUpdate(doc);
}

/** The note's blocks as indented "flavour/type: text" lines, children under their parent. */
function tree(binary: Uint8Array, ...updates: Uint8Array[]) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  for (const update of updates) Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  const lines: string[] = [];
  const walk = (block: Y.Map<unknown>, depth: number) => {
    for (const id of (block.get('sys:children') as Y.Array<string>).toArray()) {
      const child = blocks.get(id)!;
      const flavour = String(child.get('sys:flavour')).replace(
        'notesgraph:',
        ''
      );
      const text = child.get('prop:text') ?? child.get('prop:title');
      lines.push(
        `${'  '.repeat(depth)}${flavour}: ${text instanceof Y.Text ? text.toString() : ''}`
      );
      walk(child, depth + 1);
    }
  };
  walk(note!, 0);
  return lines;
}

test('in a journal day, adds under the heading above the todos: list, keeping the empty to-do last', t => {
  const original = scaffoldedJournal([
    { name: 'notes graph', todos: [] },
    { name: 'workflow', todos: ['PERSONAL-1 Earlier'] },
    { name: 'Inbox', todos: [] },
  ]);

  const delta = insertUnderHeading(original, docId, 'workflow', [
    'PERSONAL-2 Next',
    'PERSONAL-3 After',
  ]);

  t.deepEqual(tree(original, delta), [
    'paragraph: notes graph',
    '  list: ',
    'database: todos:',
    'paragraph: workflow',
    '  list: PERSONAL-1 Earlier',
    '  list: PERSONAL-2 Next',
    '  list: PERSONAL-3 After',
    '  list: ',
    'database: todos:',
    'paragraph: Inbox',
    '  list: ',
    'database: todos:',
  ]);
});

test('in a journal day whose heading has no to-dos, adds under it above the todos: list', t => {
  const original = scaffoldedJournal([{ name: 'workflow', todos: [] }]);
  // The heading lost its empty to-do: only the Task List follows it.
  const doc = new Y.Doc();
  Y.applyUpdate(doc, original);
  const heading = doc.getMap<Y.Map<unknown>>('blocks').get('b1')!;
  (heading.get('sys:children') as Y.Array<string>).delete(0, 1);
  const bare = Y.encodeStateAsUpdate(doc);

  const delta = insertUnderHeading(bare, docId, 'workflow', ['PERSONAL-4']);

  t.deepEqual(tree(bare, delta), [
    'paragraph: workflow',
    '  list: PERSONAL-4',
    'database: todos:',
  ]);
});

/** The text of each of `ids`, read from the doc after `update`. */
function textsOf(binary: Uint8Array, update: Uint8Array, ids: string[]) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  return ids.map(id => String(blocks.get(id)?.get('prop:text') ?? ''));
}

test('names the to-do each line went into, in a journal day', t => {
  const original = scaffoldedJournal([
    { name: 'workflow', todos: ['PERSONAL-1 Earlier'] },
  ]);

  const { update, blockIds } = insertTodosUnderHeading(
    original,
    docId,
    'workflow',
    ['PERSONAL-2 Next', 'PERSONAL-3 After']
  );

  t.deepEqual(textsOf(original, update, blockIds), [
    'PERSONAL-2 Next',
    'PERSONAL-3 After',
  ]);
});

test('names the empty to-do a line filled on a flat page, then the added ones', t => {
  const original = journal();
  const emptyTodo = outline(original)[1].id;

  const { update, blockIds } = insertTodosUnderHeading(
    original,
    docId,
    'notes-graph',
    ['PERSONAL-1 First', 'PERSONAL-2 Second']
  );

  t.is(blockIds[0], emptyTodo);
  t.deepEqual(textsOf(original, update, blockIds), [
    'PERSONAL-1 First',
    'PERSONAL-2 Second',
  ]);
});

test('names the to-dos under a heading it had to add, not the heading', t => {
  const original = journal();

  const { update, blockIds } = insertTodosUnderHeading(
    original,
    docId,
    'docs',
    ['A task']
  );

  t.deepEqual(textsOf(original, update, blockIds), ['A task']);
});

test('nothing to add changes nothing', t => {
  const original = journal();

  const delta = insertUnderHeading(original, docId, 'workflow', []);

  t.deepEqual(
    outline(original, delta).map(b => b.json),
    outline(original).map(b => b.json)
  );
});
