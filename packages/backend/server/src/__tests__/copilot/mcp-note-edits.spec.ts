import test from 'ava';

import { BadRequest, NotFound } from '../../base';
import {
  WorkspaceMcpProvider,
  type WorkspaceMcpToolResult,
} from '../../plugins/copilot/mcp/provider';
import { NoteEditService } from '../../plugins/note-edits/service';

/** propose_note_edits and note_edit_status against a stub service. */

const text = (result: WorkspaceMcpToolResult) =>
  result.content[0].type === 'text' ? result.content[0].text : '';

const BATCH = {
  id: 'b1',
  title: 'Tag recipes',
  status: 'applied',
  edits: [
    {
      id: 'e1',
      change: { kind: 'title', docId: 'd1', title: 'Soup' },
      status: 'failed',
      reason: 'the title has changed since',
    },
  ],
};

async function setup(noteEdits: object | null, run?: string) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const provider = new WorkspaceMcpProvider(
    {
      user: () => ({ workspace: () => ({ assert: async () => {} }) }),
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {
      registryJob: {
        get: async (_ws: string, id: string) =>
          id === 'run-1' ? { id, kind: 'agent', access: 'edit' } : null,
      },
    } as any,
    undefined,
    {
      get: (token: unknown) => {
        if (token === NoteEditService && noteEdits) return noteEdits;
        throw new Error('not found');
      },
    } as any
  );
  const server = await provider.for('u1', 'ws', { run });
  return (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return tool.execute(args, { signal: new AbortController().signal });
  };
}

test("propose_note_edits stores the proposal as the user's, with its run", async t => {
  const proposed: unknown[][] = [];
  const service = {
    propose: async (...args: unknown[]) => {
      proposed.push(args);
      return {
        batch: { ...BATCH, status: 'proposed' },
        skipped: [{ index: 1, reason: 'there is no such note' }],
      };
    },
  };
  const edits = [
    { kind: 'title', docId: 'd1', title: 'Soup' },
    { kind: 'trash', docId: 'gone' },
  ];
  const call = await setup(service, 'run-1');
  const result = await call('propose_note_edits', {
    title: 'Tag recipes',
    key: 'recipes',
    edits,
    agent: 'test-agent',
  });

  t.falsy(result.isError, text(result));
  t.deepEqual(proposed, [
    [
      'ws',
      'u1',
      { title: 'Tag recipes', key: 'recipes', edits },
      { agent: 'test-agent', runId: 'run-1' },
    ],
  ]);
  t.deepEqual(JSON.parse(text(result)), {
    batch: { id: 'b1', title: 'Tag recipes', status: 'proposed', edits: 1 },
    skipped: [{ index: 1, reason: 'there is no such note' }],
  });

  // A run id that is no run of this workspace is not recorded.
  await (
    await setup(service, 'elsewhere')
  )('propose_note_edits', { title: 'x', edits });
  t.deepEqual(proposed[1][3], { agent: undefined, runId: undefined });
});

test('note_edit_status gives each edit with what became of it', async t => {
  const call = await setup({
    get: async (_ws: string, _user: string, id: string) => {
      if (id !== 'b1') throw new NotFound('There is no such proposal.');
      return BATCH;
    },
  });
  const result = await call('note_edit_status', { batchId: 'b1' });
  t.deepEqual(JSON.parse(text(result)), {
    id: 'b1',
    title: 'Tag recipes',
    status: 'applied',
    edits: [
      {
        kind: 'title',
        docId: 'd1',
        title: 'Soup',
        status: 'failed',
        reason: 'the title has changed since',
      },
    ],
  });

  const missing = await call('note_edit_status', { batchId: 'b2' });
  t.true(missing.isError);
  t.regex(text(missing), /no such proposal/);
});

test('a refused proposal, or a server without the feature, is a tool error', async t => {
  const refuse = await setup({
    propose: async () => {
      throw new BadRequest('That holds a password.');
    },
  });
  const args = { title: 'x', edits: [{ kind: 'trash', docId: 'd' }] };
  const refused = await refuse('propose_note_edits', args);
  t.true(refused.isError);
  t.regex(text(refused), /password/);

  const absent = await (await setup(null))('propose_note_edits', args);
  t.true(absent.isError);
  t.regex(text(absent), /not available/);
});
