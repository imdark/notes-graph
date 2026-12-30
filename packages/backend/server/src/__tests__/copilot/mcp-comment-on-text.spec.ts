import test from 'ava';
import * as Y from 'yjs';

import { commentText } from '../../plugins/copilot/mcp/comments';
import { DOC, mcpOverMemory } from './mcp-over-memory';

const BODY =
  'The plan is **due Friday** for the team.\n\nAsk the team about it.\n';

/** The MCP tools over an in-memory note, with comments kept in a list. */
async function setup() {
  const created: any[] = [];
  const deleted: string[] = [];
  let beforeCreate: (() => Promise<void>) | undefined;
  const models = {
    comment: {
      create: async (input: any) => {
        await beforeCreate?.();
        const comment = { id: `c${created.length + 1}`, ...input };
        created.push(comment);
        return comment;
      },
      delete: async (id: string) => deleted.push(id),
    },
  };
  const mcp = await mcpOverMemory(BODY, models);
  const comment = (args: Record<string, unknown>) =>
    mcp.call('comment_on_text', {
      docId: DOC,
      text: 'Is Friday still right?',
      severity: 'medium',
      agent: 'test-agent',
      ...args,
    });
  return {
    mcp,
    comment,
    created,
    deleted,
    onCreate: (hook: () => Promise<void>) => (beforeCreate = hook),
  };
}

/** The text in block `blockId` carrying comment `id`'s anchor. */
function anchored(
  delta: { insert: string | object; attributes?: Record<string, unknown> }[],
  id: string
) {
  return delta
    .filter(op => op.attributes?.[`comment-${id}`] === true)
    .map(op => op.insert)
    .join('');
}

test('comment_on_text starts a thread anchored on the quote', async t => {
  const { mcp, comment, created } = await setup();
  const blockId = mcp.blockIdOf('The plan is due Friday for the team.');

  const result = await comment({ quote: 'is due Friday' });

  t.falsy(result.isError, JSON.stringify(result.content));
  t.like(mcp.answer(result), { commentId: 'c1', blockId });
  t.is(created.length, 1);
  t.like(created[0], { docId: DOC, userId: 'user' });
  t.is(created[0].content.preview, 'is due Friday');
  t.is(
    commentText(created[0].content),
    '🤖 Medium: Is Friday still right?\n— test-agent, via MCP'
  );
  t.deepEqual(created[0].content.agent, {
    name: 'test-agent',
    severity: 'medium',
  });

  const delta = mcp.deltaOf(blockId);
  t.is(anchored(delta, 'c1'), 'is due Friday');
  // The bold part stays bold under the anchor.
  t.deepEqual(delta.find(op => op.insert === 'due Friday')?.attributes, {
    bold: true,
    'comment-c1': true,
  });
});

test('comment_on_text refuses a quote found twice without an occurrence', async t => {
  const { mcp, comment, created } = await setup();
  const pushes = mcp.pushes();
  const result = await comment({ quote: 'the team' });
  t.true(result.isError);
  t.regex(JSON.stringify(result.content), /appears 2 times/);
  t.is(created.length, 0);
  t.is(mcp.pushes(), pushes);
});

test('comment_on_text counts occurrences from the top of the note', async t => {
  const { mcp, comment } = await setup();
  const result = await comment({ quote: 'the team', occurrence: 2 });
  t.falsy(result.isError, JSON.stringify(result.content));
  const blockId = mcp.blockIdOf('Ask the team about it.');
  t.is(mcp.answer(result).blockId, blockId);
  t.is(anchored(mcp.deltaOf(blockId), 'c1'), 'the team');
});

test('comment_on_text fails on a quote the note does not have', async t => {
  const { comment, created } = await setup();
  const result = await comment({ quote: 'due Monday' });
  t.true(result.isError);
  t.regex(JSON.stringify(result.content), /is not in note/);
  t.is(created.length, 0);
});

test('comment_on_text takes the comment back when the quote went before it was anchored', async t => {
  const { mcp, comment, deleted, onCreate } = await setup();
  const blockId = mcp.blockIdOf('The plan is due Friday for the team.');
  onCreate(() =>
    mcp.edit(doc => {
      const text = doc
        .getMap<Y.Map<unknown>>('blocks')
        .get(blockId)!
        .get('prop:text') as Y.Text;
      text.delete(0, text.length);
      text.insert(0, 'Rewritten by a person.');
    })
  );

  const result = await comment({ quote: 'is due Friday' });
  t.true(result.isError);
  t.deepEqual(deleted, ['c1']);
});
