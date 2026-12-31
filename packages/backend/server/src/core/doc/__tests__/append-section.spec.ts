import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown, parseYDocToMarkdown } from '../../../native';
import { appendSection } from '../blocksuite-headless';

const docId = 'note';
const run = (id: string) => ({
  label: 'Reviewer run',
  url: `https://ng.example/workspace/ws/agents?job=${id}`,
});

const note = () =>
  createDocWithMarkdown(
    'Boats research (2026-12-28)',
    '## Findings\n\nBoats float.\n\n| a | b |\n| - | - |\n| 1 | 2 |',
    docId
  );
const body = (markdown: string) => createDocWithMarkdown('', markdown, docId);

function load(...updates: Uint8Array[]) {
  const doc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(doc, update);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  return { blocks, binary: Buffer.from(Y.encodeStateAsUpdate(doc)) };
}

const markdownOf = (...updates: Uint8Array[]) =>
  parseYDocToMarkdown(load(...updates).binary, docId, false).markdown;

test('the section goes last, formatted, and the rest of the note is untouched', t => {
  const original = note();
  const before = load(original).blocks;
  const update = appendSection(
    original,
    docId,
    'Review: sources',
    run('j1'),
    body(
      '# Top\n\n- **Dead link**: [page](https://example.com/x)\n  - nested `code`\n\n| c | d |\n| - | - |\n| 3 | 4 |'
    )
  )!;
  const after = load(original, update).blocks;

  for (const [id, block] of before.entries()) {
    if (block.get('sys:flavour') === 'notesgraph:note') continue;
    t.deepEqual(after.get(id)!.toJSON(), block.toJSON());
  }
  const markdown = markdownOf(original, update);
  t.true(markdown.startsWith(markdownOf(original).trimEnd()));
  const section = markdown.slice(markdown.indexOf('## Review: sources'));
  t.true(section.includes(`[Reviewer run](${run('j1').url})`), section);
  t.true(section.includes('### Top'), section);
  t.true(
    section.includes('**Dead link**: [page](https://example.com/x)'),
    section
  );
  t.regex(section, /\n +[*-] nested `code`/);
  t.regex(section, /\|\s*3\s*\|\s*4\s*\|/);
});

test('sections added at the same time are all kept, each under its heading', t => {
  const original = note();
  const updates = ['one', 'two', 'three'].map(
    name =>
      appendSection(
        original,
        docId,
        `Review: ${name}`,
        run(name),
        body(`Finding ${name}`)
      )!
  );
  const markdown = markdownOf(original, ...updates);
  for (const name of ['one', 'two', 'three']) {
    const at = markdown.indexOf(`## Review: ${name}`);
    t.true(at > 0, name);
    const next = markdown.indexOf('## Review:', at + 1);
    const section = markdown.slice(at, next === -1 ? undefined : next);
    t.true(section.includes(`Finding ${name}`), section);
  }
});

test('a section whose source the note already links is not added again', t => {
  const original = note();
  const add = (binary: Uint8Array, id: string) =>
    appendSection(binary, docId, 'Review: sources', run(id), body('Finding'));
  const once = load(original, add(original, 'j1')!).binary;
  t.is(add(once, 'j1'), null);
  t.not(add(once, 'j2'), null);
});
