import test from 'ava';
import * as Y from 'yjs';

import { DOC, mcpOverMemory } from './mcp-over-memory';

const COMMIT = '579a6969d1c0b7e4f2a83c5d6e7f8091a2b3c4d5';
const WRITER = `https://github.com/o/r/blob/${COMMIT}/src/writer.ts#L504-L534`;
const FILE = `https://github.com/o/r/blob/${COMMIT}/src/text-edit.ts`;
const OWN = 'https://example.com/own';

const SAVE = 'Calls replaceText and replaceText twice, not replaceText here.';
const LINKED = 'Already linked: text-edit.ts.';
const BODY = `Calls \`replaceText\` and **\`replaceText\`** twice, not replaceText here.

Already linked: [\`text-edit.ts\`](${OWN}).

- Nested item
  - In \`text-edit.ts\`

\`\`\`ts
replaceText
\`\`\`

| Where | What |
| --- | --- |
| \`text-edit.ts\` | the edit |
`;

async function setup() {
  const mcp = await mcpOverMemory(BODY);
  const link = (args: Record<string, unknown>) =>
    mcp.call('link_code_mentions', {
      docId: DOC,
      agent: 'test-agent',
      ...args,
    });
  /** Every link in the note's blocks, as `text -> url`. */
  const links = () => {
    const found: string[] = [];
    mcp
      .ydoc()
      .getMap<Y.Map<unknown>>('blocks')
      .forEach(block => {
        block.forEach(value => {
          if (!(value instanceof Y.Text)) return;
          for (const { insert, attributes } of value.toDelta()) {
            if (attributes?.link) found.push(`${insert} -> ${attributes.link}`);
          }
        });
      });
    return found.sort();
  };
  return { mcp, link, links };
}

test('link_code_mentions links every code span of a text and keeps its formatting', async t => {
  const { mcp, link, links } = await setup();
  const blockId = mcp.blockIdOf(SAVE);
  const result = await link({ links: [{ text: 'replaceText', url: WRITER }] });

  t.falsy(result.isError, JSON.stringify(result.content));
  t.like(mcp.answer(result), {
    success: true,
    linked: { replaceText: 2 },
    notFound: [],
    changes: '1 changed',
    changed: [blockId],
  });
  t.deepEqual(
    mcp.deltaOf(blockId).filter(op => op.attributes),
    [
      { insert: 'replaceText', attributes: { code: true, link: WRITER } },
      {
        insert: 'replaceText',
        attributes: { bold: true, code: true, link: WRITER },
      },
    ]
  );
  // The code block and the plain word are as they were.
  t.is(links().filter(at => at.startsWith('replaceText')).length, 2);
  const { markdown } = await mcp.stored();
  t.true(markdown.includes(`Calls [\`replaceText\`](${WRITER}) and`));
});

test('link_code_mentions reaches nested items and table cells, not code that is a link', async t => {
  const { mcp, link, links } = await setup();
  const result = await link({ links: [{ text: 'text-edit.ts', url: FILE }] });

  t.deepEqual(mcp.answer(result).linked, { 'text-edit.ts': 2 });
  t.deepEqual(links(), [
    `text-edit.ts -> ${OWN}`,
    `text-edit.ts -> ${FILE}`,
    `text-edit.ts -> ${FILE}`,
  ]);
});

test('link_code_mentions sent again, or for code the note lacks, writes nothing', async t => {
  const { mcp, link } = await setup();
  const args = { links: [{ text: 'replaceText', url: WRITER }] };
  await link(args);
  const pushes = mcp.pushes();

  const again = mcp.answer(await link(args));
  t.like(again, { linked: {}, changes: 'no change' });
  t.deepEqual(again.notFound, ['replaceText']);
  // Part of a span is not the span.
  const part = mcp.answer(
    await link({ links: [{ text: 'text-edit', url: FILE }] })
  );
  t.deepEqual(part.notFound, ['text-edit']);
  t.is(mcp.pushes(), pushes);
});

test('link_code_mentions with a blockId leaves the other blocks alone', async t => {
  const { mcp, link, links } = await setup();
  const blockId = mcp.blockIdOf('In text-edit.ts');
  const result = await link({
    blockId,
    links: [
      { text: 'text-edit.ts', url: FILE },
      { text: 'replaceText', url: WRITER },
    ],
  });
  t.like(mcp.answer(result), {
    linked: { 'text-edit.ts': 1 },
    notFound: ['replaceText'],
    changed: [blockId],
  });
  t.deepEqual(links(), [`text-edit.ts -> ${OWN}`, `text-edit.ts -> ${FILE}`]);

  const missing = await link({
    blockId: 'gone',
    links: [{ text: 'replaceText', url: WRITER }],
  });
  t.true(missing.isError);
});

test('link_code_mentions leaves a code span that holds a mention', async t => {
  const { mcp, link } = await setup();
  const blockId = mcp.blockIdOf(LINKED);
  await mcp.edit(doc => {
    const block = doc.getMap<Y.Map<unknown>>('blocks').get(blockId)!;
    const text = block.get('prop:text') as Y.Text;
    text.insert(0, 'u', { code: true, mention: { member: 'u2' } });
  });
  const result = await link({ links: [{ text: 'u', url: FILE }] });
  t.deepEqual(mcp.answer(result).notFound, ['u']);
});

test('link_code_mentions stamps the note once', async t => {
  const { mcp, link } = await setup();
  await link({ links: [{ text: 'replaceText', url: WRITER }] });
  await link({ links: [{ text: 'text-edit.ts', url: FILE }] });
  const { markdown } = await mcp.stored();
  t.is(markdown.match(/Edited via MCP by test-agent/g)?.length, 1);
});

test('link_code_mentions takes only web addresses, and no secrets in them', async t => {
  const { mcp, link } = await setup();
  const pushes = mcp.pushes();
  for (const url of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'src/writer.ts',
    `https://example.com/?key=ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`,
  ]) {
    const result = await link({ links: [{ text: 'replaceText', url }] });
    t.true(result.isError, url);
  }
  t.is(mcp.pushes(), pushes);
});
