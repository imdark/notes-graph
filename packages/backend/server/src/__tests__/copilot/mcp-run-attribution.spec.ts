import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

type Job = {
  id: string;
  workspaceId: string;
  kind: string;
  docId: string | null;
  blockId: string | null;
  access?: string;
};

// At full access, so the write-target check (mcp-write-targets.spec.ts)
// lets these runs edit 'd1'.
const JOBS: Job[] = [
  {
    id: 'job-1',
    workspaceId: 'ws',
    kind: 'agent',
    docId: 'journal',
    blockId: 'task-block',
    access: 'full',
  },
  {
    id: 'job-2',
    workspaceId: 'ws',
    kind: 'agent',
    docId: null,
    blockId: null,
    access: 'full',
  },
  {
    id: 'job-other',
    workspaceId: 'other-ws',
    kind: 'agent',
    docId: 'journal',
    blockId: 'task-block',
  },
];

/** The MCP server as an agent run sees it, over an in-memory doc store. */
async function serverFor(run?: string) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const writes: { docId: string; body: string; agent?: string | null }[] = [];
  const blockWrites: {
    blockId: string;
    agent?: string;
    links?: { label: string; url: string }[];
  }[] = [];
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        doc: () => ({ can: async () => true }),
      }),
    }),
  };
  const reader = {
    getDocMarkdown: async () => ({ title: 'T', markdown: 'Intro.' }),
  };
  const effect = { added: [], removed: [], changed: ['b1'] };
  const writer = {
    updateDoc: async (_ws: string, docId: string, markdown: string) => {
      writes.push({ docId, body: markdown });
      return { success: true, revision: 'r1', effect };
    },
    updateBlock: async (
      _ws: string,
      _docId: string,
      blockId: string,
      _text: string,
      agent?: string,
      _editor?: string,
      links?: { label: string; url: string }[]
    ) => {
      blockWrites.push({ blockId, agent, links });
      return { success: true, effect };
    },
  };
  const models = {
    registryJob: {
      get: async (workspaceId: string, id: string) =>
        JOBS.find(job => job.id === id && job.workspaceId === workspaceId) ??
        null,
    },
  };
  const url = {
    link: (path: string) => `https://app.test${path}`,
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    writer as any,
    {} as any,
    {} as any,
    models as any,
    undefined,
    undefined,
    url as any
  );
  const server = await provider.for('user', 'ws', { run });
  const call = (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return tool.execute(args, { signal: new AbortController().signal });
  };
  return { call, writes, blockWrites };
}

const RUN_LINK = '[agent run](https://app.test/workspace/ws/agents?job=job-1)';
const SOURCE_LINK =
  '[started from](https://app.test/workspace/ws/journal?mode=page&blockIds=task-block)';

test('a run edit links the stamp to its run and to the block it started from', async t => {
  const { call, writes } = await serverFor('job-1');
  const result = await call('update_document', {
    docId: 'd1',
    content: 'Body.',
    agent: 'bot',
  });
  t.falsy(result.isError);
  const stamp = writes[0].body.split('\n').at(-1) ?? '';
  t.regex(stamp, /^> Edited via MCP by bot — \d{4}-\d\d-\d\d \d\d:\d\d · /);
  t.true(stamp.endsWith(` · ${RUN_LINK} · ${SOURCE_LINK}`), stamp);
});

test('the run link refreshes in place rather than stacking', async t => {
  const { call, writes } = await serverFor('job-1');
  await call('update_document', {
    docId: 'd1',
    content: `Body.\n\n> Edited via MCP by bot — 2026-01-01 00:00 · ${RUN_LINK}`,
    agent: 'bot',
  });
  t.is(writes[0].body.match(/Edited via MCP/g)?.length, 1);
});

test('a run started on no block links only the run', async t => {
  const { call, writes } = await serverFor('job-2');
  await call('update_document', {
    docId: 'd1',
    content: 'Body.',
    agent: 'bot',
  });
  t.true(
    writes[0].body.endsWith(
      ' · [agent run](https://app.test/workspace/ws/agents?job=job-2)'
    )
  );
});

test('no run, or a run of another workspace, leaves the stamp bare', async t => {
  for (const run of [undefined, 'job-other', 'no-such-job']) {
    const { call, writes } = await serverFor(run);
    await call('update_document', {
      docId: 'd1',
      content: 'Body.',
      agent: 'bot',
    });
    t.regex(
      writes[0].body,
      /\n\n> Edited via MCP by bot — \d{4}-\d\d-\d\d \d\d:\d\d$/,
      String(run)
    );
  }
});

test('update_block hands the run links to the native stamp', async t => {
  const { call, blockWrites } = await serverFor('job-1');
  await call('update_block', {
    docId: 'd1',
    blockId: 'b1',
    text: 'New text',
    agent: 'bot',
  });
  t.deepEqual(blockWrites[0].links, [
    {
      label: 'agent run',
      url: 'https://app.test/workspace/ws/agents?job=job-1',
    },
    {
      label: 'started from',
      url: 'https://app.test/workspace/ws/journal?mode=page&blockIds=task-block',
    },
  ]);
});
