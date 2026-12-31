import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

/** Which journal section file_task files a task under. */

const PROJECTS = [
  { id: 'p-personal', name: 'Personal' },
  { id: 'p-graph', name: 'notes graph' },
  { id: 'p-wf', name: 'workflow' },
];

async function fileTask(args: Record<string, unknown>) {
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
  const writer = {
    editDoc: async () => ({ blockId: 'filed', createdSection: false }),
  };
  const models = {
    doc: { findIdsByExactTitle: async () => ['journal'] },
    project: { list: async () => PROJECTS },
  };
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    writer as any,
    {} as any,
    {} as any,
    models as any
  );
  const server = await provider.for('user', 'ws', {});
  const tool = server.tools.find(item => item.name === 'file_task')!;
  const result: any = await tool.execute(args, {
    signal: new AbortController().signal,
  });
  const text = result.content[0].text;
  return result.isError ? { error: text } : JSON.parse(text);
}

test('a #repo tag that names a project decides the section', async t => {
  // As an agent filed them on 2026-12-31: tagged for the repo, but under the
  // project its own run was started from.
  const text = 'MCP: cap each tool result #personal #repo:notes-graph';
  t.is((await fileTask({ text, project: 'Personal' })).section, 'notes graph');
  t.is((await fileTask({ text })).section, 'notes graph');
  t.is(
    (await fileTask({ text: 'Cap it, in #repo:notes-graph.' })).section,
    'notes graph'
  );
  t.is(
    (
      await fileTask({
        text: 'Leaner capture #repo:workflow',
        project: 'notes graph',
      })
    ).section,
    'workflow'
  );
});

test('without a #repo tag that names a project, the project given decides', async t => {
  for (const text of [
    'Buy a lamp',
    'Fix the parser #repo:some-library',
    'See https://example.com/x#repo:workflow',
  ]) {
    t.is((await fileTask({ text, project: 'personal' })).section, 'Personal');
    t.is((await fileTask({ text })).section, 'Inbox');
  }
});

test('an unknown project is refused', async t => {
  t.deepEqual(await fileTask({ text: 'Fix it', project: 'Nonexistent' }), {
    error:
      'No project named "Nonexistent". Leave project out to file in Inbox.',
  });
});
