import test from 'ava';
import * as Y from 'yjs';

import { DocWriter } from '../../core/doc/writer';
import { parseDocToMarkdownFromDocSnapshot } from '../../core/utils/blocksuite';
import { createDocWithMarkdown } from '../../native';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

const WS = 'ws';
const DOC = 'stale-doc';

/**
 * The MCP tools over a real DocWriter and markdown reader, with docs kept in
 * memory as the merged binary the doc storage would hold.
 */
async function mcpOverMemory(markdown: string) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const docs = new Map<string, Uint8Array>();
  docs.set(DOC, createDocWithMarkdown('Plan', markdown, DOC));

  const storage = {
    getDoc: async (spaceId: string, docId: string) => {
      const bin = docs.get(docId);
      if (!bin) return null;
      return { spaceId, docId, bin: Buffer.from(bin), timestamp: Date.now() };
    },
    pushDocUpdates: async (
      _spaceId: string,
      docId: string,
      updates: Uint8Array[]
    ) => {
      const before = docs.get(docId);
      docs.set(docId, Y.mergeUpdates(before ? [before, ...updates] : updates));
      return Date.now();
    },
    isEmptyBin: (bin: Uint8Array) =>
      bin.length === 0 ||
      (bin.length === 1 && bin[0] === 0) ||
      (bin.length === 2 && bin[0] === 0 && bin[1] === 0),
  };
  const writer = new DocWriter(storage as any, { emit: () => {} } as any);
  const reader = {
    getDoc: storage.getDoc,
    getDocMarkdown: async (spaceId: string, docId: string, ai: boolean) => {
      const doc = await storage.getDoc(spaceId, docId);
      return doc
        ? parseDocToMarkdownFromDocSnapshot(spaceId, docId, doc.bin, ai)
        : null;
    },
  };
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        doc: (docId: string) => ({ can: async () => docs.has(docId) }),
      }),
    }),
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    writer,
    {} as any,
    {} as any,
    {} as any
  );
  const server = await provider.for('user', WS);
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return await tool.execute(args, { signal: new AbortController().signal });
  };

  /** read_document's markdown, and the revision it reports (if any). */
  const readDocument = async () => {
    const result = await call('read_document', { docId: DOC });
    const texts = result.content.map(item => ('text' in item ? item.text : ''));
    const revision = texts
      .slice(1)
      .map(text => /revision:\s*(\S+)/.exec(text)?.[1])
      .find(Boolean);
    return { markdown: texts[0], revision };
  };

  /** The doc's markdown as stored now. */
  const stored = async () => (await reader.getDocMarkdown(WS, DOC, false))!;

  /**
   * A person types a new paragraph at the end of the note in their editor:
   * a block from another Yjs client, synced to the server as an update.
   */
  const personAddsParagraph = async (text: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, docs.get(DOC)!);
    const before = Y.encodeStateVector(doc);
    const blocks = doc.getMap<Y.Map<unknown>>('blocks');
    let note: Y.Map<unknown> | undefined;
    blocks.forEach(block => {
      if (block.get('sys:flavour') === 'notesgraph:note') note = block;
    });
    doc.transact(() => {
      const block = new Y.Map<unknown>();
      block.set('sys:id', 'typed-by-person');
      block.set('sys:flavour', 'notesgraph:paragraph');
      block.set('sys:version', 1);
      block.set('sys:children', new Y.Array<string>());
      block.set('prop:type', 'text');
      block.set('prop:text', new Y.Text(text));
      block.set('prop:collapsed', false);
      blocks.set('typed-by-person', block);
      (note!.get('sys:children') as Y.Array<string>).push(['typed-by-person']);
    });
    await storage.pushDocUpdates(WS, DOC, [Y.encodeStateAsUpdate(doc, before)]);
  };

  /** The id of the paragraph block whose text is `text`. */
  const blockIdOf = (text: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, docs.get(DOC)!);
    let id: string | undefined;
    doc.getMap<Y.Map<unknown>>('blocks').forEach((block, key) => {
      if (block.get('prop:text')?.toString() === text) id = key;
    });
    return id!;
  };

  return { call, readDocument, stored, personAddsParagraph, blockIdOf };
}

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
