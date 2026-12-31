import test from 'ava';

import { DOC, mcpOverMemory } from './mcp-over-memory';

const BODY = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n';

test('update_document reports the block it changed', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  const second = mcp.blockIdOf('Second paragraph.');

  const result = await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown.replace('Second paragraph.', 'Second, edited.'),
    baseRevision: read.revision,
    agent: 'test-agent',
  });

  t.falsy(result.isError, JSON.stringify(result.content));
  const answer = mcp.answer(result);
  t.is(answer.changes, '1 changed');
  t.deepEqual(answer.changed, [second]);
  t.is(answer.added, undefined);
  t.is(answer.removed, undefined);
});

test('update_document reports blocks added and removed by id', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  const third = mcp.blockIdOf('Third paragraph.');

  const result = await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown
      .replace('Third paragraph.', '')
      .replace('First paragraph.', 'First paragraph.\n\nA new one.'),
    baseRevision: read.revision,
    agent: 'test-agent',
  });

  t.falsy(result.isError, JSON.stringify(result.content));
  const answer = mcp.answer(result);
  t.deepEqual(answer.removed, [third]);
  t.deepEqual(answer.added, [mcp.blockIdOf('A new one.')]);
  t.is(answer.changes, '1 added, 1 removed');
});

test('update_document with what the note holds says no change and writes nothing', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  const pushes = mcp.pushes();

  const result = await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown,
    baseRevision: read.revision,
    agent: 'test-agent',
  });

  t.falsy(result.isError, JSON.stringify(result.content));
  const answer = mcp.answer(result);
  t.is(answer.changes, 'no change');
  t.regex(answer.message, /No change/);
  t.is(mcp.pushes(), pushes, 'nothing was written, not even the stamp');
  t.is(answer.revision, read.revision);
});

test('an edit after an earlier stamp still counts only the edit', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown.replace('First paragraph.', 'First, edited.'),
    baseRevision: read.revision,
    agent: 'test-agent',
  });

  // The note now ends with the stamp; the agent echoes it back.
  const again = await mcp.readDocument();
  t.regex(again.markdown, /Edited via MCP by test-agent/);
  const result = await mcp.call('update_document', {
    docId: DOC,
    content: again.markdown.replace('Third paragraph.', 'Third, edited.'),
    baseRevision: again.revision,
    agent: 'test-agent',
  });
  const answer = mcp.answer(result);
  t.is(answer.changes, '1 changed');
  t.deepEqual(answer.changed, [mcp.blockIdOf('Third, edited.')]);
});

test('update_block reports the block it changed, then no change', async t => {
  const mcp = await mcpOverMemory(BODY);
  const blockId = mcp.blockIdOf('First paragraph.');

  const first = await mcp.call('update_block', {
    docId: DOC,
    blockId,
    text: 'First, edited.',
    agent: 'test-agent',
  });
  t.falsy(first.isError, JSON.stringify(first.content));
  t.like(mcp.answer(first), { changes: '1 changed', changed: [blockId] });

  const pushes = mcp.pushes();
  const second = await mcp.call('update_block', {
    docId: DOC,
    blockId,
    text: 'First, edited.',
    agent: 'test-agent',
  });
  t.falsy(second.isError, JSON.stringify(second.content));
  t.is(mcp.answer(second).changes, 'no change');
  t.is(mcp.pushes(), pushes);
});

test('update_document says the write landed and the note needs no second read', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  const edited = read.markdown.replace('First paragraph.', 'First, edited.');

  const landed = mcp.answer(
    await mcp.call('update_document', {
      docId: DOC,
      content: edited,
      baseRevision: read.revision,
      agent: 'test-agent',
    })
  );
  t.regex(landed.message, /This write landed, don't send it again/);
  t.regex(landed.message, /Don't read_document the whole note again/);

  // What the reply promises: the next update works from its revision alone.
  const next = await mcp.call('update_document', {
    docId: DOC,
    content: edited.replace('Third paragraph.', 'Third, edited.'),
    baseRevision: landed.revision,
    agent: 'test-agent',
  });
  t.falsy(next.isError, JSON.stringify(next.content));
  t.is(mcp.answer(next).changes, '1 changed');
});

test('update_document without baseRevision does not talk the agent out of a second read', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  const { message, warning } = mcp.answer(
    await mcp.call('update_document', {
      docId: DOC,
      content: read.markdown.replace('First paragraph.', 'First, edited.'),
      agent: 'test-agent',
    })
  );
  t.regex(message, /This write landed, don't send it again/);
  t.notRegex(message, /read_document/);
  t.regex(warning, /may have been deleted/);
});

test('update_block says the write landed, or that there was nothing to write', async t => {
  const mcp = await mcpOverMemory(BODY);
  const edit = {
    docId: DOC,
    blockId: mcp.blockIdOf('First paragraph.'),
    text: 'First, edited.',
    agent: 'test-agent',
  };
  const landed = mcp.answer(await mcp.call('update_block', edit));
  t.regex(landed.message, /This write landed, don't send it again/);
  const again = mcp.answer(await mcp.call('update_block', edit));
  t.regex(again.message, /^No change: .*nothing was written/);
  t.notRegex(again.message, /landed/);
});

test('update_block on a block the note does not have fails', async t => {
  const mcp = await mcpOverMemory(BODY);
  const result = await mcp.call('update_block', {
    docId: DOC,
    blockId: 'no-such-block',
    text: 'Anything',
    agent: 'test-agent',
  });
  t.true(result.isError);
  t.regex(JSON.stringify(result.content), /no-such-block not found/);
});
