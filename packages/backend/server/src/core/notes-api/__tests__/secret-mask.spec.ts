import test from 'ava';

import { NotesApiController } from '../controller';

// Assembled at runtime so this file holds no token-shaped literal.
const GHP = 'ghp' + '_' + 'aB1cD2eF3g'.repeat(4).slice(0, 36);
const AWS = 'AKIA' + 'ABCDEFGHIJ2345'.repeat(2).slice(0, 16);

/** The controller over one stored note, capturing what it writes. */
function setup(stored = '') {
  const writes: { kind: string; title?: string; markdown: string }[] = [];
  const allow = { assert: async () => {}, can: async () => true };
  const ac = {
    user: () => ({
      workspace: () => allow,
      doc: () => allow,
    }),
  };
  const docReader = {
    getDocMarkdown: async () => ({ title: 'Note', markdown: stored }),
  };
  const docWriter = {
    createDoc: async (_ws: string, title: string, markdown: string) => {
      writes.push({ kind: 'create', title, markdown });
      return { docId: 'd1' };
    },
    updateDoc: async (_ws: string, _docId: string, markdown: string) => {
      writes.push({ kind: 'update', markdown });
      return { success: true, revision: 'r' };
    },
  };
  const controller = new NotesApiController(
    ac as never,
    {} as never,
    docReader as never,
    {} as never,
    docWriter as never
  );
  return { controller, writes };
}

const user = { id: 'u1' } as never;

test('a published transcript is saved with its tokens blanked', async t => {
  const { controller, writes } = setup();
  const result = await controller.createDoc(user, 'ws1', {
    title: '2026-12-26 CLOUD-215 · 1a2b3c4d',
    markdown: `### Tool call: \`Bash\`\n\n\`\`\`\ncurl -H "Authorization: token ${GHP}" https://api.github.com\n\`\`\``,
  });
  t.is(writes.length, 1);
  t.false(writes[0].markdown.includes('ghp_'));
  t.true(writes[0].markdown.includes('[redacted GitHub token]'));
  t.deepEqual((result as { redacted?: string[] }).redacted, ['a GitHub token']);
});

test('an update blanks a new token and keeps one already in the note', async t => {
  const stored = `Deploy key ${AWS}\n`;
  const { controller, writes } = setup(stored);
  await controller.editDoc(user, 'ws1', 'd1', {
    markdown: `${stored}- and ${GHP}\n`,
  });
  t.is(writes.length, 1);
  t.is(writes[0].markdown, `${stored}- and [redacted GitHub token]\n`);
});

test('a note with no secret is written as sent', async t => {
  const { controller, writes } = setup();
  const result = await controller.createDoc(user, 'ws1', {
    title: 'Groceries',
    markdown: '- eggs\n- password manager subscription',
  });
  t.is(writes[0].markdown, '- eggs\n- password manager subscription');
  t.is((result as { redacted?: string[] }).redacted, undefined);
});
