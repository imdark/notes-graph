import * as Y from 'yjs';

import { DocWriter } from '../../core/doc/writer';
import { parseDocToMarkdownFromDocSnapshot } from '../../core/utils/blocksuite';
import { createDocWithMarkdown } from '../../native';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

export const WS = 'ws';
export const DOC = 'stale-doc';

/**
 * The MCP tools over a real DocWriter and markdown reader, with docs kept in
 * memory as the merged binary the doc storage would hold. `models` stands in
 * for the provider's models (comments, for one), `run` for the agent run
 * calling the tools.
 */
export async function mcpOverMemory(
  markdown: string,
  models: object = {},
  run?: string
) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const docs = new Map<string, Uint8Array>();
  docs.set(DOC, createDocWithMarkdown('Plan', markdown, DOC));
  let pushes = 0;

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
      if (docId === DOC) pushes++;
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
        doc: (docId: string) => ({
          can: async () => docs.has(docId),
          assert: async () => {},
        }),
      }),
    }),
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    writer,
    {} as any,
    {} as any,
    models as any
  );
  const server = await provider.for('user', WS, { run });
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return await tool.execute(args, { signal: new AbortController().signal });
  };

  /** A tool's answer, parsed from its JSON text. */
  const answer = (result: Awaited<ReturnType<typeof call>>) =>
    JSON.parse((result.content[0] as { text: string }).text);

  /**
   * read_document's markdown (the text between its untrusted envelope's
   * tags), and the revision it reports (if any).
   */
  const readDocument = async () => {
    const result = await call('read_document', { docId: DOC });
    const texts = result.content.map(item => ('text' in item ? item.text : ''));
    const revision = texts
      .slice(3)
      .map(text => /revision:\s*(\S+)/.exec(text)?.[1])
      .find(Boolean);
    return { markdown: texts[1], revision };
  };

  /** The doc's markdown as stored now. */
  const stored = async () => (await reader.getDocMarkdown(WS, DOC, false))!;

  /** The doc as stored now. */
  const ydoc = () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, docs.get(DOC)!);
    return doc;
  };

  /** Changes the stored doc as another Yjs client would, synced as an update. */
  const edit = async (change: (doc: Y.Doc) => void) => {
    const doc = ydoc();
    const before = Y.encodeStateVector(doc);
    doc.transact(() => change(doc));
    await storage.pushDocUpdates(WS, DOC, [Y.encodeStateAsUpdate(doc, before)]);
  };

  /**
   * A person types a new paragraph at the end of the note in their editor:
   * a block from another Yjs client, synced to the server as an update.
   */
  const personAddsParagraph = async (text: string) =>
    await edit(doc => {
      const blocks = doc.getMap<Y.Map<unknown>>('blocks');
      let note: Y.Map<unknown> | undefined;
      blocks.forEach(block => {
        if (block.get('sys:flavour') === 'notesgraph:note') note = block;
      });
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

  /** The block whose text is `text`, as stored now. */
  const blockOf = (text: string, doc = ydoc()) => {
    let found: [string, Y.Map<unknown>] | undefined;
    doc.getMap<Y.Map<unknown>>('blocks').forEach((block, key) => {
      if (block.get('prop:text')?.toString() === text) found = [key, block];
    });
    return found;
  };

  /** The id of the paragraph block whose text is `text`. */
  const blockIdOf = (text: string) => blockOf(text)![0];

  /** The stored text delta of block `blockId`. */
  const deltaOf = (blockId: string) =>
    (
      ydoc()
        .getMap<Y.Map<unknown>>('blocks')
        .get(blockId)!
        .get('prop:text') as Y.Text
    ).toDelta() as {
      insert: string | object;
      attributes?: Record<string, unknown>;
    }[];

  return {
    provider,
    call,
    answer,
    readDocument,
    stored,
    ydoc,
    edit,
    personAddsParagraph,
    blockOf,
    blockIdOf,
    deltaOf,
    pushes: () => pushes,
  };
}
