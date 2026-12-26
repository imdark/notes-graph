import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

type Blob = {
  mime: string;
  size: number;
  status: string;
  deletedAt: Date | null;
};

/**
 * The attach_file tool of the MCP provider with write tools on, over an
 * in-memory doc store and blob table.
 */
async function attachTool(
  docs: Record<string, string>,
  blobs: Record<string, Blob>
) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const writes: { op: string; docId: string; body: unknown }[] = [];
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        doc: (docId: string) => ({ can: async () => docId in docs }),
      }),
    }),
  };
  const reader = {
    getDocMarkdown: async (_ws: string, docId: string) =>
      docId in docs ? { title: 'T', markdown: docs[docId] } : null,
  };
  const writer = {
    createDoc: async (_ws: string, _title: string, markdown: string) => {
      writes.push({ op: 'create', docId: 'new-doc', body: markdown });
      return { docId: 'new-doc' };
    },
    updateDoc: async (_ws: string, docId: string, markdown: string) => {
      writes.push({ op: 'update', docId, body: markdown });
    },
    appendAttachment: async (_ws: string, docId: string, file: unknown) => {
      writes.push({ op: 'attach', docId, body: file });
    },
  };
  const models = {
    blob: {
      get: async (_ws: string, key: string) => blobs[key] ?? null,
    },
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    writer as any,
    {} as any,
    {} as any,
    models as any
  );
  const server = await provider.for('user', 'ws');
  const tool = server.tools.find(item => item.name === 'attach_file');
  if (!tool) throw new Error('attach_file is not offered');
  const call = (args: Record<string, unknown>) =>
    tool.execute(args, { signal: new AbortController().signal });
  return { call, writes };
}

const video: Blob = {
  mime: 'video/mp4',
  size: 38458428,
  status: 'completed',
  deletedAt: null,
};

test('attach_file appends a stored video as a playable attachment', async t => {
  const { call, writes } = await attachTool(
    { d1: 'Intro.' },
    { 'run.mp4': video }
  );
  const result = await call({
    key: 'run.mp4',
    docId: 'd1',
    caption: 'Side camera\n',
    agent: 'bot',
  });
  t.falsy(result.isError);
  t.deepEqual(
    writes.map(w => w.op),
    ['update', 'attach']
  );
  t.deepEqual(writes[1].body, {
    sourceId: 'run.mp4',
    name: 'run.mp4',
    size: 38458428,
    type: 'video/mp4',
    embed: true,
    caption: 'Side camera',
  });
  const answer = JSON.parse((result.content[0] as { text: string }).text);
  t.is(answer.docId, 'd1');
  t.is(answer.type, 'video/mp4');
});

test('attach_file shows other files as a card unless embed is asked for', async t => {
  const pdf: Blob = { ...video, mime: 'application/pdf', size: 10 };
  const { call, writes } = await attachTool({ d1: 'x' }, { k: pdf });
  t.falsy((await call({ key: 'k', docId: 'd1', name: 'Plan.pdf' })).isError);
  t.falsy((await call({ key: 'k', docId: 'd1', embed: true })).isError);
  const attached = writes
    .filter(w => w.op === 'attach')
    .map(w => w.body as { embed: boolean; name: string });
  t.deepEqual(
    attached.map(a => [a.name, a.embed]),
    [
      ['Plan.pdf', false],
      ['k', true],
    ]
  );
});

test('attach_file shows a glTF model in the 3D viewer unless embed is turned off', async t => {
  // Stored bytes of a .glb are typed by sniffing, which doesn't know glTF.
  const glb: Blob = { ...video, mime: 'application/octet-stream', size: 1664 };
  const typed: Blob = { ...glb, mime: 'model/gltf-binary' };
  const stl: Blob = { ...glb, mime: 'model/stl' };
  const { call, writes } = await attachTool(
    { d1: 'x' },
    { glb, typed, stl, 'scene.gltf': { ...glb, mime: 'application/json' } }
  );
  for (const args of [
    { key: 'glb', name: 'Box.glb' },
    { key: 'scene.gltf' },
    { key: 'typed' },
    { key: 'glb', name: 'BOX.GLB', embed: false },
    { key: 'glb' },
    { key: 'stl', name: 'part.stl' },
  ]) {
    t.falsy((await call({ ...args, docId: 'd1' })).isError);
  }
  const attached = writes
    .filter(w => w.op === 'attach')
    .map(w => w.body as { embed: boolean; name: string });
  t.deepEqual(
    attached.map(a => [a.name, a.embed]),
    [
      ['Box.glb', true],
      ['scene.gltf', true],
      ['typed', true],
      ['BOX.GLB', false],
      ['glb', false],
      ['part.stl', false],
    ]
  );
});

test('attach_file makes a new doc when no docId is given', async t => {
  const { call, writes } = await attachTool({}, { 'run.mp4': video });
  t.true((await call({ key: 'run.mp4' })).isError);
  const result = await call({ key: 'run.mp4', title: 'Run video' });
  t.falsy(result.isError);
  t.is(
    JSON.parse((result.content[0] as { text: string }).text).docId,
    'new-doc'
  );
  t.deepEqual(
    writes.map(w => w.op),
    ['create', 'attach']
  );
});

test('attach_file refuses a key that is not a stored, live file', async t => {
  const { call, writes } = await attachTool(
    { d1: 'x' },
    {
      pending: { ...video, status: 'pending' },
      gone: { ...video, deletedAt: new Date() },
    }
  );
  for (const key of ['missing', 'pending', 'gone']) {
    const result = await call({ key, docId: 'd1' });
    t.true(result.isError, key);
  }
  t.deepEqual(writes, []);
});

test('attach_file refuses a doc it cannot write', async t => {
  const { call, writes } = await attachTool({}, { 'run.mp4': video });
  const result = await call({ key: 'run.mp4', docId: 'nope' });
  t.true(result.isError);
  t.deepEqual(writes, []);
});
