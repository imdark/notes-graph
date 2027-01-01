import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

type Job = {
  id: string;
  workspaceId: string;
  kind: string;
  docId: string | null;
  blockId: string | null;
  taskIds: string[];
  access: string | null;
  allowAllTools: boolean;
  createdTargets: string[];
};

const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-1',
  workspaceId: 'ws',
  kind: 'agent',
  docId: 'journal',
  blockId: 'task-block',
  taskIds: ['task-block'],
  access: null,
  allowAllTools: false,
  createdTargets: [],
  ...over,
});

const TITLES: Record<string, string[]> = {
  'Agent memory': ['memory-root'],
  'Agent lessons': ['lessons-root'],
  [new Date().toISOString().slice(0, 10)]: ['journal'],
};
const MARKDOWN: Record<string, string> = {
  'memory-root': '- [Cosmo](/workspace/ws/cosmo-note)',
  'lessons-root': '- [Trip planning](LinkedPage:trip-lessons)',
};

/**
 * The MCP server as agent run `run` sees it. The jobs persist across calls
 * to serverFor, as they do across a run's MCP requests.
 */
function store(jobs: Job[]) {
  const writes: string[] = [];
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        can: async () => true,
        doc: () => ({ can: async () => true }),
      }),
      doc: () => ({ can: async () => true }),
    }),
  };
  const reader = {
    getDocMarkdown: async (_ws: string, docId: string) => ({
      title: docId,
      markdown: MARKDOWN[docId] ?? 'Body.',
    }),
    getDocContent: async (_ws: string, docId: string) => ({ title: docId }),
  };
  const effect = { added: [], removed: [], changed: ['b1'] };
  const writer = {
    createDoc: async () => {
      writes.push('create_document');
      return { docId: 'made-note' };
    },
    updateDoc: async (_ws: string, docId: string) => {
      writes.push(`update_document ${docId}`);
      return { revision: 'r1', effect };
    },
    updateDocMeta: async (_ws: string, docId: string) => {
      writes.push(`update_document_meta ${docId}`);
    },
    trashDoc: async (_ws: string, docId: string) => {
      writes.push(`delete_document ${docId}`);
      return true;
    },
    updateTaskBlock: async (_ws: string, docId: string, blockId: string) => {
      writes.push(`update_task ${docId}#${blockId}`);
    },
    updateBlock: async (_ws: string, docId: string, blockId: string) => {
      writes.push(`update_block ${docId}#${blockId}`);
      return { effect };
    },
    replaceText: async (_ws: string, docId: string, { blockId }: any) => {
      writes.push(`replace_text ${docId}#${blockId}`);
      return { text: 'x', effect };
    },
    linkCode: async (_ws: string, docId: string, _urls: any, id?: string) => {
      writes.push(`link_code_mentions ${docId}#${id ?? ''}`);
      return { linked: new Map(), effect };
    },
    deleteBlocks: async (_ws: string, docId: string, ids: string[]) => {
      writes.push(`delete_blocks ${docId}#${ids.join()}`);
    },
    editDoc: async (_ws: string, docId: string) => {
      writes.push(`file_task ${docId}`);
      return { blockId: 'filed-block', createdSection: false };
    },
    insertUnderHeading: async (_ws: string, docId: string) => {
      writes.push(`append_to_section ${docId}`);
      return { blockIds: ['appended-block'] };
    },
  };
  const models = {
    registryJob: {
      get: async (workspaceId: string, id: string) =>
        jobs.find(j => j.id === id && j.workspaceId === workspaceId) ?? null,
      addCreatedTargets: async (id: string, targets: string[]) => {
        jobs.find(j => j.id === id)?.createdTargets.push(...targets);
      },
    },
    doc: {
      findIdsByExactTitle: async (_ws: string, title: string) =>
        TITLES[title] ?? [],
    },
    project: { list: async () => [] },
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    reader as any,
    writer as any,
    {} as any,
    {} as any,
    models as any
  );
  const serverFor = async (run?: string) => {
    process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
    const server = await provider.for('user', 'ws', { run });
    return (name: string, args: Record<string, unknown>) => {
      const tool = server.tools.find(item => item.name === name);
      if (!tool) throw new Error(`${name} is not offered`);
      return tool.execute(args, { signal: new AbortController().signal });
    };
  };
  return { serverFor, writes };
}

const text = (result: any): string => result.content[0].text;

const CODE_LINKS = [{ text: 'save', url: 'https://example.com/save.ts' }];

const block = (docId: string, blockId: string) => ({
  docId,
  blockId,
  text: 'New text',
});

test("a run's write to a note that isn't its own is refused, naming what it may change", async t => {
  const { serverFor, writes } = store([job()]);
  const call = await serverFor('job-1');
  const result = await call('update_document', {
    docId: 'someone-elses',
    content: 'Rewritten.',
  });
  t.true(result.isError);
  t.regex(text(result), /^update_document refused: .*note someone-elses/);
  t.regex(text(result), /its own task \(block task-block of note journal\)/);
  t.regex(text(result), /the notes and task blocks it created/);
  t.regex(text(result), /"Agent memory" and "Agent lessons"/);
  t.deepEqual(writes, []);
});

test('each in-place write tool is refused off target', async t => {
  const { serverFor, writes } = store([job()]);
  const call = await serverFor('job-1');
  const calls: [string, Record<string, unknown>][] = [
    ['update_task', { docId: 'other', blockId: 'b', status: 'done' }],
    ['update_block', block('other', 'b')],
    ['replace_text', { docId: 'other', blockId: 'b', find: 'a', replace: 'b' }],
    ['link_code_mentions', { docId: 'other', links: CODE_LINKS }],
    ['delete_blocks', { docId: 'other', blockIds: ['b'] }],
    ['update_document_meta', { docId: 'other', title: 'New title' }],
    ['delete_document', { docId: 'other' }],
  ];
  for (const [name, args] of calls) {
    const result = await call(name, args);
    t.true(result.isError, name);
    t.true(text(result).startsWith(`${name} refused:`), text(result));
  }
  t.deepEqual(writes, []);
});

test('a run on a task block may change that block and its other tasks, not the page around them', async t => {
  const { serverFor, writes } = store([
    job({ taskIds: ['task-block', 'second-task'] }),
  ]);
  const call = await serverFor('job-1');
  for (const blockId of ['task-block', 'second-task']) {
    const result = await call('update_task', {
      docId: 'journal',
      blockId,
      status: 'committed',
    });
    t.falsy(result.isError, text(result));
  }
  t.true((await call('update_block', block('journal', 'other-line'))).isError);
  t.true(
    (await call('update_document', { docId: 'journal', content: 'All.' }))
      .isError
  );
  t.deepEqual(writes, [
    'update_task journal#task-block',
    'update_task journal#second-task',
  ]);
});

test("a run on a task block may link that block's code, not the whole page's", async t => {
  const { serverFor, writes } = store([job()]);
  const call = await serverFor('job-1');
  const link = async (blockId?: string) =>
    !(
      await call('link_code_mentions', {
        docId: 'journal',
        links: CODE_LINKS,
        ...(blockId && { blockId }),
      })
    ).isError;
  t.true(await link('task-block'));
  t.false(await link('other-line'));
  t.false(await link());
  t.deepEqual(writes, ['link_code_mentions journal#task-block']);
});

test('a run may delete blocks of its own note or its own making, not its task', async t => {
  const { serverFor, writes } = store([
    job({ createdTargets: ['journal#made-line'] }),
    job({ id: 'job-2', docId: 'brief', blockId: null }),
  ]);
  const remove = async (run: string, docId: string, ...blockIds: string[]) =>
    !(await (await serverFor(run))('delete_blocks', { docId, blockIds }))
      .isError;
  t.true(await remove('job-1', 'journal', 'made-line'));
  t.false(await remove('job-1', 'journal', 'task-block'));
  // One block that isn't its own, and none of them go.
  t.false(await remove('job-1', 'journal', 'made-line', 'other-line'));
  t.true(await remove('job-2', 'brief', 'any'));
  t.deepEqual(writes, [
    'delete_blocks journal#made-line',
    'delete_blocks brief#any',
  ]);
});

test('a run on a whole note may rewrite and rename it, not delete it', async t => {
  const { serverFor, writes } = store([job({ docId: 'brief', blockId: null })]);
  const call = await serverFor('job-1');
  t.falsy(
    (await call('update_document', { docId: 'brief', content: 'B.' })).isError
  );
  t.falsy((await call('update_block', block('brief', 'any'))).isError);
  t.falsy(
    (await call('update_document_meta', { docId: 'brief', title: 'T' })).isError
  );
  t.true((await call('delete_document', { docId: 'brief' })).isError);
  t.deepEqual(writes, [
    'update_document brief',
    'update_block brief#any',
    'update_document_meta brief',
  ]);
});

test('a note the run created stays its to change and delete, in later requests too', async t => {
  const jobs = [job()];
  const { serverFor, writes } = store(jobs);
  const first = await serverFor('job-1');
  t.true(
    (await first('update_document', { docId: 'made-note', content: 'x' }))
      .isError
  );
  await first('create_document', { title: 'Research', content: 'Notes.' });
  t.deepEqual(jobs[0].createdTargets, ['made-note']);

  // The same request, and a new one (a new server, the job read again).
  t.falsy(
    (await first('update_document', { docId: 'made-note', content: 'y' }))
      .isError
  );
  const later = await serverFor('job-1');
  t.falsy((await later('update_block', block('made-note', 'b'))).isError);
  t.falsy((await later('delete_document', { docId: 'made-note' })).isError);
  t.deepEqual(writes, [
    'create_document',
    'update_document made-note',
    'update_block made-note#b',
    'delete_document made-note',
  ]);
});

test('a task the run filed with file_task or append_to_section may be moved on with update_task', async t => {
  const jobs = [job()];
  const { serverFor } = store(jobs);
  const call = await serverFor('job-1');
  t.falsy((await call('file_task', { text: 'Follow-up' })).isError);
  t.falsy(
    (
      await call('append_to_section', {
        docId: 'list-note',
        heading: 'Todo',
        lines: ['Another'],
      })
    ).isError
  );
  t.deepEqual(jobs[0].createdTargets, [
    'journal#filed-block',
    'list-note#appended-block',
  ]);

  const later = await serverFor('job-1');
  for (const [docId, blockId] of [
    ['journal', 'filed-block'],
    ['list-note', 'appended-block'],
  ]) {
    const result = await later('update_task', {
      docId,
      blockId,
      status: 'in-progress',
    });
    t.falsy(result.isError, text(result));
  }
  // Filing a block doesn't open the rest of the page.
  t.true((await later('update_block', block('list-note', 'other'))).isError);
});

test('the memory and lesson notes, and those linked under them, can be edited but not deleted', async t => {
  const { serverFor, writes } = store([job()]);
  const call = await serverFor('job-1');
  for (const docId of [
    'memory-root',
    'cosmo-note',
    'lessons-root',
    'trip-lessons',
  ]) {
    const result = await call('update_document', { docId, content: 'Fact.' });
    t.falsy(result.isError, docId);
  }
  t.true((await call('delete_document', { docId: 'cosmo-note' })).isError);
  t.is(writes.length, 4);
});

test('full access, "Allow all" and callers that are no run skip the check', async t => {
  const { serverFor, writes } = store([
    job({ id: 'full', access: 'full' }),
    job({ id: 'allow-all', allowAllTools: true }),
    job({ id: 'elsewhere', workspaceId: 'other-ws' }),
  ]);
  for (const run of ['full', 'allow-all', 'elsewhere', undefined]) {
    const call = await serverFor(run);
    const result = await call('update_document', {
      docId: 'someone-elses',
      content: 'x',
    });
    t.falsy(result.isError, String(run));
  }
  t.is(writes.length, 4);
});

// A run at `read` is offered no write tool at all: mcp-tool-tiers.spec.ts.
test('every level below full that may write is checked', async t => {
  for (const access of [null, 'write', 'manage']) {
    const { serverFor } = store([job({ access })]);
    const call = await serverFor('job-1');
    const result = await call('update_block', block('other', 'b'));
    t.true(result.isError, String(access));
  }
});
