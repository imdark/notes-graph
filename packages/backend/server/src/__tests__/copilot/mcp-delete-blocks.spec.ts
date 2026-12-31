import test from 'ava';
import * as Y from 'yjs';

import { deleteBlocks } from '../../core/doc/text-edit';
import { DOC, mcpOverMemory } from './mcp-over-memory';

const BODY = `Keep **this**.

Stray line.

| A | B |
| --- | --- |
| 1 | 2 |

Stray line too.

- parent
  - child

Last.
`;

async function setup() {
  const mcp = await mcpOverMemory(BODY);
  const remove = (...blockIds: string[]) =>
    mcp.call('delete_blocks', { docId: DOC, blockIds, agent: 'test-agent' });
  /** Every block but the stamp, as stored. */
  const blocks = () =>
    Object.fromEntries(
      Object.entries(
        mcp.ydoc().getMap<Y.Map<unknown>>('blocks').toJSON() as Record<
          string,
          Record<string, unknown>
        >
      ).filter(
        ([, block]) => !String(block['prop:text']).startsWith('Edited via MCP')
      )
    );
  return { mcp, remove, blocks };
}

test('delete_blocks takes out the blocks named and leaves the rest as it was', async t => {
  const { mcp, remove, blocks } = await setup();
  const ids = [mcp.blockIdOf('Stray line.'), mcp.blockIdOf('Stray line too.')];
  const before = blocks();
  const result = await remove(...ids);

  t.falsy(result.isError, JSON.stringify(result.content));
  t.deepEqual(mcp.answer(result), { success: true, docId: DOC, removed: ids });

  const after = blocks();
  for (const id of ids) delete before[id];
  t.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const [id, block] of Object.entries(after)) {
    const { 'sys:children': now, ...content } = block;
    const { 'sys:children': was, ...old } = before[id];
    t.deepEqual(content, old);
    if (block['sys:flavour'] === 'notesgraph:note') {
      // The stamp is the one block added.
      t.deepEqual(
        (now as string[]).slice(0, -1),
        (was as string[]).filter(child => !ids.includes(child))
      );
    } else {
      t.deepEqual(now, was);
    }
  }
  const { markdown } = await mcp.stored();
  t.false(markdown.includes('Stray'));
  t.true(markdown.includes('Keep **this**.'));
  t.regex(markdown, /Edited via MCP by test-agent — /);
});

test('delete_blocks refuses a block with nested blocks until they are listed', async t => {
  const { mcp, remove } = await setup();
  const [parent, child] = [mcp.blockIdOf('parent'), mcp.blockIdOf('child')];
  const pushes = mcp.pushes();
  const refused = await remove(parent);
  t.true(refused.isError);
  t.true(JSON.stringify(refused.content).includes(child));
  t.is(mcp.pushes(), pushes);

  t.falsy((await remove(parent, child)).isError);
  t.is(mcp.blockOf('parent'), undefined);
  t.is(mcp.blockOf('child'), undefined);
});

test('delete_blocks deletes nothing when one block is unknown or holds the page', async t => {
  const { mcp, remove, blocks } = await setup();
  const line = mcp.blockIdOf('Last.');
  const pushes = mcp.pushes();
  const missing = await remove(line, 'nope');
  t.true(missing.isError);
  t.regex(JSON.stringify(missing.content), /nope not found/);

  for (const [id, block] of Object.entries(blocks())) {
    if (!/:(page|note|surface)$/.test(String(block['sys:flavour']))) continue;
    const all = Object.keys(blocks()).filter(other => other !== id);
    t.true((await remove(id, ...all)).isError, String(block['sys:flavour']));
  }
  t.is(mcp.pushes(), pushes);
  t.truthy(mcp.blockOf('Last.'));
});

test('what someone types while blocks are deleted stays', async t => {
  const { mcp } = await setup();
  const id = mcp.blockIdOf('Stray line.');
  const read = Y.encodeStateAsUpdate(mcp.ydoc());
  await mcp.personAddsParagraph('Typed meanwhile');
  const { update } = deleteBlocks(read, [id, id], { now: '2026-12-30T10:00' });
  await mcp.edit(doc => Y.applyUpdate(doc, update));

  const { markdown } = await mcp.stored();
  t.true(markdown.includes('Typed meanwhile'));
  t.false(markdown.includes('Stray line.'));
});

test('a note can lose its last block', async t => {
  const mcp = await mcpOverMemory('Only line.\n');
  const remove = (id: string) =>
    mcp.call('delete_blocks', { docId: DOC, blockIds: [id], agent: 'a' });
  t.falsy((await remove(mcp.blockIdOf('Only line.'))).isError);
  t.regex((await mcp.stored()).markdown, /Edited via MCP by a/);
});
