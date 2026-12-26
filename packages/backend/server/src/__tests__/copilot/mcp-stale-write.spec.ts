import test from 'ava';

import { DOC, mcpOverMemory } from './mcp-over-memory';

const BODY = 'First paragraph.\n\nSecond paragraph.\n';
const PERSON = 'A line the person typed after the agent read the note.';

test('a paragraph a person adds after read_document survives update_document', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();
  t.true(read.markdown.includes('Second paragraph.'));

  await mcp.personAddsParagraph(PERSON);
  t.true((await mcp.stored()).markdown.includes(PERSON));

  // The agent writes back what it read, with its own edit elsewhere.
  const result = await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown.replace('First paragraph.', 'First, edited.'),
    baseRevision: read.revision,
    agent: 'test-agent',
  });

  const after = (await mcp.stored()).markdown;
  t.true(after.includes(PERSON), `the person's paragraph is gone:\n${after}`);
  t.true(result.isError, 'a write based on a stale read is refused');
  t.regex(JSON.stringify(result.content), /read it again/);
});

test('after reading again, the agent edit lands and the person paragraph stays', async t => {
  const mcp = await mcpOverMemory(BODY);
  const first = await mcp.readDocument();
  await mcp.personAddsParagraph(PERSON);

  const again = await mcp.readDocument();
  t.truthy(again.revision);
  t.not(again.revision, first.revision);
  t.true(again.markdown.includes(PERSON));

  const result = await mcp.call('update_document', {
    docId: DOC,
    content: again.markdown.replace('First paragraph.', 'First, edited.'),
    baseRevision: again.revision,
    agent: 'test-agent',
  });
  t.falsy(result.isError, JSON.stringify(result.content));
  const after = (await mcp.stored()).markdown;
  t.true(after.includes('First, edited.'));
  t.true(after.includes(PERSON));

  // The revision it answers with is the doc as written, so the agent can
  // write again without another read.
  const written = JSON.parse((result.content[0] as { text: string }).text);
  t.is(written.revision, (await mcp.readDocument()).revision);
  const second = await mcp.call('update_document', {
    docId: DOC,
    content: (await mcp.stored()).markdown.replace('Second', 'Second, edited'),
    baseRevision: written.revision,
    agent: 'test-agent',
  });
  t.falsy(second.isError, JSON.stringify(second.content));
});

test('update_document without baseRevision still writes, with a warning', async t => {
  const mcp = await mcpOverMemory(BODY);
  const read = await mcp.readDocument();

  const result = await mcp.call('update_document', {
    docId: DOC,
    content: read.markdown.replace('First paragraph.', 'First, edited.'),
    agent: 'test-agent',
  });

  t.falsy(result.isError, JSON.stringify(result.content));
  t.true((await mcp.stored()).markdown.includes('First, edited.'));
  const answer = JSON.parse((result.content[0] as { text: string }).text);
  t.regex(answer.warning, /baseRevision/);
});

test('read_section reports the same revision as read_document', async t => {
  const mcp = await mcpOverMemory(`# Plan\n\n${BODY}`);
  const read = await mcp.readDocument();
  const outline = await mcp.call('doc_outline', { docId: DOC });
  const { headings } = JSON.parse(
    (outline.content[0] as { text: string }).text
  );
  const section = await mcp.call('read_section', {
    docId: DOC,
    blockId: headings[0].blockId,
  });
  t.is(section.content.length, 2);
  t.regex(
    (section.content[1] as { text: string }).text,
    new RegExp(`revision: ${read.revision}`)
  );
});

// update_block replaces one block's text, so it has nothing to lose.
test('update_block keeps a paragraph a person added after the read', async t => {
  const mcp = await mcpOverMemory(BODY);
  await mcp.readDocument();
  const blockId = mcp.blockIdOf('First paragraph.');
  await mcp.personAddsParagraph(PERSON);

  const result = await mcp.call('update_block', {
    docId: DOC,
    blockId,
    text: 'First, edited.',
    agent: 'test-agent',
  });

  t.falsy(result.isError, JSON.stringify(result.content));
  const after = (await mcp.stored()).markdown;
  t.true(after.includes('First, edited.'));
  t.true(after.includes(PERSON));
});
