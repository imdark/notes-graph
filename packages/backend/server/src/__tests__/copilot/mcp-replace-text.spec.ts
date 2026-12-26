import test from 'ava';
import * as Y from 'yjs';

import { DOC, mcpOverMemory } from './mcp-over-memory';

const LINE = 'Ship the big release on Friday now.';
const BODY = `Ship **the big** release on [Friday](https://example.com/fri) now.\n\nA cat and a cat.\n`;

async function setup() {
  const mcp = await mcpOverMemory(BODY);
  const blockId = mcp.blockIdOf(LINE);
  const replace = (args: Record<string, unknown>) =>
    mcp.call('replace_text', {
      docId: DOC,
      blockId,
      agent: 'test-agent',
      ...args,
    });
  return { mcp, blockId, replace };
}

test('replace_text inside bold text keeps it bold', async t => {
  const { mcp, blockId, replace } = await setup();
  const result = await replace({ find: 'the big', replace: 'the bigger' });

  t.falsy(result.isError, JSON.stringify(result.content));
  t.like(mcp.answer(result), {
    text: 'Ship the bigger release on Friday now.',
    changes: '1 changed',
    changed: [blockId],
  });
  t.deepEqual(
    mcp.deltaOf(blockId).find(op => op.insert === 'the bigger')?.attributes,
    { bold: true }
  );
});

test('replace_text on link text keeps the link', async t => {
  const { mcp, blockId, replace } = await setup();
  const result = await replace({ find: 'on Friday', replace: 'on Monday' });

  t.falsy(result.isError, JSON.stringify(result.content));
  const delta = mcp.deltaOf(blockId);
  t.deepEqual(delta.find(op => op.insert === 'Monday')?.attributes, {
    link: 'https://example.com/fri',
  });
  t.false(JSON.stringify(delta).includes('Friday'));
  t.regex(
    (await mcp.stored()).markdown,
    /\[Monday\]\(https:\/\/example.com\/fri\)/
  );
});

test('replace_text keeps a mention elsewhere in the block, and refuses to replace one', async t => {
  const { mcp, blockId, replace } = await setup();
  await mcp.edit(doc => {
    const block = doc.getMap<Y.Map<unknown>>('blocks').get(blockId)!;
    const text = block.get('prop:text') as Y.Text;
    text.insert(text.length, ' ', { mention: { member: 'u2' } });
  });

  const result = await replace({ find: 'now.', replace: 'soon.' });
  t.falsy(result.isError, JSON.stringify(result.content));
  t.true(
    mcp
      .deltaOf(blockId)
      .some(
        op => JSON.stringify(op.attributes) === '{"mention":{"member":"u2"}}'
      )
  );

  const pushes = mcp.pushes();
  const across = await replace({ find: 'soon. ', replace: 'later' });
  t.true(across.isError);
  t.regex(JSON.stringify(across.content), /mention/);
  t.is(mcp.pushes(), pushes);
});

test('replace_text fails on a miss and changes nothing', async t => {
  const { mcp, replace } = await setup();
  const pushes = mcp.pushes();
  const result = await replace({ find: 'Saturday', replace: 'Sunday' });
  t.true(result.isError);
  t.regex(JSON.stringify(result.content), /is not in block/);
  t.is(mcp.pushes(), pushes);
});

test('replace_text refuses a repeated find without occurrence, and takes one', async t => {
  const { mcp } = await setup();
  const blockId = mcp.blockIdOf('A cat and a cat.');
  const call = (args: Record<string, unknown>) =>
    mcp.call('replace_text', {
      docId: DOC,
      blockId,
      find: 'cat',
      replace: 'dog',
      ...args,
    });

  const ambiguous = await call({});
  t.true(ambiguous.isError);
  t.regex(JSON.stringify(ambiguous.content), /appears 2 times/);

  const second = await call({ occurrence: 2 });
  t.falsy(second.isError, JSON.stringify(second.content));
  t.is(mcp.answer(second).text, 'A cat and a dog.');

  t.true((await call({ occurrence: 3 })).isError);
});

test('replace_text stamps the note like update_block', async t => {
  const { mcp, replace } = await setup();
  await replace({ find: 'the big', replace: 'the small' });
  const markdown = (await mcp.stored()).markdown;
  t.regex(markdown, /Edited via MCP by test-agent — \d{4}-\d\d-\d\d \d\d:\d\d/);

  // A second edit refreshes that stamp rather than adding another.
  await replace({ find: 'the small', replace: 'the tiny' });
  const again = (await mcp.stored()).markdown;
  t.is(again.match(/Edited via MCP by test-agent/g)?.length, 1);
});

test('replace_text finds text after an emoji', async t => {
  const mcp = await mcpOverMemory('Smile 😀 and **hello** there.\n');
  const blockId = mcp.blockIdOf('Smile 😀 and hello there.');
  const result = await mcp.call('replace_text', {
    docId: DOC,
    blockId,
    find: 'hello',
    replace: 'goodbye',
  });
  t.falsy(result.isError, JSON.stringify(result.content));
  t.is(mcp.answer(result).text, 'Smile 😀 and goodbye there.');
  t.deepEqual(
    mcp.deltaOf(blockId).find(op => op.insert === 'goodbye')?.attributes,
    { bold: true }
  );
});
