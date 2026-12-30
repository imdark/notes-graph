import test from 'ava';

import { replyContent } from '../../plugins/copilot/mcp/comments';
import { DOC, mcpOverMemory, WS } from './mcp-over-memory';

const LINE = 'The plan is due Friday for the team.';

const JOBS = [
  { id: 'run-1', continues: null },
  { id: 'run-2', continues: 'run-1' },
  { id: 'run-moved', continues: null, movedFrom: 'run-2' },
  { id: 'run-other', continues: null },
];

/** The MCP tools over an in-memory note and its comment threads. */
async function setup(run?: string) {
  const comments = new Map<string, any>();
  const replies: any[] = [];
  const repliesTo = (id: string) => replies.filter(r => r.commentId === id);
  const models = {
    comment: {
      create: async (input: any) => {
        const comment = {
          id: `c${comments.size + 1}`,
          resolved: false,
          createdAt: new Date('2026-12-30T08:00:00Z'),
          ...input,
        };
        comments.set(comment.id, comment);
        return comment;
      },
      get: async (id: string) => comments.get(id) ?? null,
      list: async () =>
        [...comments.values()].map(c => ({ ...c, replies: repliesTo(c.id) })),
      listReplies: async (_ws: string, _doc: string, id: string) =>
        repliesTo(id),
      createReply: async (input: any) => replies.push(input),
      resolve: async ({ id, resolved }: any) => {
        comments.get(id).resolved = resolved;
      },
      delete: async (id: string) => comments.delete(id),
    },
    user: { getPublicUsersMap: async () => new Map() },
    registryJob: {
      get: async (ws: string, id: string) =>
        ws === WS ? (JOBS.find(job => job.id === id) ?? null) : null,
    },
  };
  const mcp = await mcpOverMemory(`${LINE}\n`, models, run);
  const suggest = async (agent = 'bot') => {
    const result = await mcp.call('comment_on_text', {
      docId: DOC,
      quote: 'due Friday',
      text: 'The kickoff note says Monday.',
      severity: 'high',
      agent,
    });
    return mcp.answer(result).commentId as string;
  };
  /** The user replies in the app, which saves no agent mark. */
  const personReplies = (commentId: string) =>
    replies.push({ commentId, content: replyContent('Agreed, change it.') });
  const anchors = () =>
    mcp
      .deltaOf(mcp.blockIdOf(LINE))
      .flatMap(op => Object.keys(op.attributes ?? {}));
  return { mcp, comments, replies, suggest, personReplies, anchors };
}

test('comment_on_text needs a severity', async t => {
  const { mcp, comments } = await setup();
  const result = await mcp
    .call('comment_on_text', { docId: DOC, quote: 'due Friday', text: 'x' })
    .catch(() => ({ isError: true }));
  t.true(result.isError);
  t.is(comments.size, 0);
});

test('a suggestion reads as awaiting a verdict until a person replies', async t => {
  const { mcp, suggest, personReplies } = await setup();
  const id = await suggest();
  const read = async () =>
    mcp.answer(await mcp.call('read_comments', { docId: DOC })).comments[0];

  t.like(await read(), { agent: 'bot', severity: 'high', awaitsVerdict: true });

  await mcp.call('reply_to_comment', { commentId: id, text: 'More context.' });
  t.true((await read()).awaitsVerdict);

  personReplies(id);
  t.is((await read()).awaitsVerdict, undefined);
});

test('an agent cannot resolve a suggestion before the verdict', async t => {
  const { mcp, comments, replies, suggest, personReplies } = await setup();
  const id = await suggest();
  const close = () =>
    mcp.call('reply_to_comment', {
      commentId: id,
      text: 'Done.',
      resolve: true,
    });

  t.true((await close()).isError);
  t.is(replies.length, 0);
  t.false(comments.get(id).resolved);

  personReplies(id);
  t.falsy((await close()).isError);
  t.true(comments.get(id).resolved);
});

test('withdraw_comment deletes the agent’s own suggestion and its anchor', async t => {
  const { mcp, comments, suggest, anchors } = await setup();
  const id = await suggest();
  const kept = await suggest();
  t.deepEqual(anchors().sort(), [`comment-${id}`, `comment-${kept}`]);

  const result = await mcp.call('withdraw_comment', {
    commentId: id,
    agent: 'bot',
  });
  t.falsy(result.isError, JSON.stringify(result.content));
  t.deepEqual([...comments.keys()], [kept]);
  t.deepEqual(anchors(), [`comment-${kept}`]);
});

test('withdraw_comment leaves everything that is not an unjudged draft of its own', async t => {
  const { mcp, comments, suggest, personReplies, anchors } = await setup();
  const human = 'human';
  comments.set(human, {
    id: human,
    workspaceId: WS,
    docId: DOC,
    userId: 'user',
    resolved: false,
    content: replyContent('🤖 High: typed by a person\n— bot, via MCP'),
  });
  const otherAgent = await suggest('other-bot');
  const otherUser = await suggest();
  comments.get(otherUser).userId = 'someone-else';
  const replied = await suggest();
  personReplies(replied);
  const resolved = await suggest();
  comments.get(resolved).resolved = true;
  // What the app saves when a person edits a comment: the text, no mark.
  const edited = await suggest();
  const { snapshot, attachments } = comments.get(edited).content;
  comments.get(edited).content = { snapshot, attachments };

  const before = anchors();
  for (const commentId of [
    human,
    otherAgent,
    otherUser,
    replied,
    resolved,
    edited,
  ]) {
    const result = await mcp.call('withdraw_comment', {
      commentId,
      agent: 'bot',
    });
    t.true(result.isError, commentId);
    t.true(comments.has(commentId), commentId);
  }
  t.deepEqual(anchors(), before);
});

test('a run withdraws only what it or the run it continues wrote', async t => {
  for (const [run, writtenBy, allowed] of [
    ['run-1', 'run-1', true],
    ['run-2', 'run-1', true],
    // Moved to another device, where it goes on as a new job.
    ['run-moved', 'run-2', true],
    ['run-moved', 'run-1', true],
    ['run-1', 'run-2', false],
    ['run-other', 'run-1', false],
    // No run is calling, or one this workspace doesn't have.
    [undefined, 'run-1', false],
    ['no-such-run', 'run-1', false],
    // Written outside a run by an agent of the same name.
    ['run-1', undefined, false],
  ] as const) {
    const { mcp, comments, suggest } = await setup(run);
    const id = await suggest();
    if (writtenBy) comments.get(id).content.agent.run = writtenBy;
    else delete comments.get(id).content.agent.run;
    const result = await mcp.call('withdraw_comment', {
      commentId: id,
      agent: 'bot',
    });
    t.is(!result.isError, allowed, `${run} on ${writtenBy}`);
    t.is(comments.has(id), !allowed);
  }
});

test('a run’s suggestion carries the run', async t => {
  const { comments, suggest } = await setup('run-1');
  t.deepEqual(comments.get(await suggest()).content.agent, {
    name: 'bot',
    run: 'run-1',
    severity: 'high',
  });
});
