import test from 'ava';

import { AgentMemoryService } from '../agent-memory';

/** The memory service over one subject note, capturing what it writes. */
function setup(markdown: string) {
  const writes: { docId: string; markdown: string }[] = [];
  const service = new AgentMemoryService(
    { registry: {} } as any,
    {} as any,
    {} as any,
    {
      updateDoc: async (_ws: string, docId: string, markdown: string) => {
        writes.push({ docId, markdown });
        return { success: true, revision: 'r' };
      },
    } as any,
    {
      user: () => ({
        workspace: () => ({ doc: () => ({ can: async () => true }) }),
      }),
    } as any,
    {} as any
  );
  const memory = {
    rootId: 'root',
    notes: [{ docId: 'cosmo', subject: 'Cosmo', markdown }],
  };
  const apply = (ops: any) =>
    (service as any).apply('ws', 'u1', memory, ops, '2026-11-28') as Promise<{
      created: number;
      deleted: number;
    }>;
  return { apply, writes };
}

const note = [
  "- Cosmo is the user's son (as of 2026-01-01)",
  '- Likes dinosaurs (as of 2026-03-01)',
  '- Allergic to peanuts (as of 2026-03-01)',
  '- Plays piano on Tuesdays (as of 2026-04-01)',
].join('\n');

test('an extraction that would empty a note keeps its facts and still adds', async t => {
  const { apply, writes } = setup(note);
  const result = await apply({
    create: [{ subject: 'Cosmo', fact: 'Started grade 2', source: 'said' }],
    delete: [
      { subject: 'Cosmo', fact: 'Likes dinosaurs (as of 2026-03-01)' },
      { subject: 'Cosmo', fact: 'Allergic to peanuts (as of 2026-03-01)' },
      { subject: 'Cosmo', fact: 'Plays piano on Tuesdays (as of 2026-04-01)' },
    ],
  });
  t.deepEqual(result, { created: 1, deleted: 0 });
  t.is(writes.length, 1);
  t.true(writes[0].markdown.includes('- Likes dinosaurs'));
  t.true(
    writes[0].markdown.includes('- Started grade 2 (as of 2026-11-28, said)')
  );
});

test('a correction (one out, one in) goes through', async t => {
  const { apply, writes } = setup(note);
  const result = await apply({
    create: [
      { subject: 'Cosmo', fact: 'Plays piano on Thursdays', source: 'said' },
    ],
    delete: [
      { subject: 'Cosmo', fact: 'Plays piano on Tuesdays (as of 2026-04-01)' },
    ],
  });
  t.deepEqual(result, { created: 1, deleted: 1 });
  t.false(writes[0].markdown.includes('Tuesdays'));
});

test('a new fact that says an old one in full replaces it', async t => {
  const { apply, writes } = setup(note);
  const result = await apply({
    create: [
      {
        subject: 'Cosmo',
        fact: "Cosmo is the user's son, 7 years old",
        source: 'said',
      },
    ],
    delete: [],
  });
  t.deepEqual(result, { created: 1, deleted: 1 });
  t.false(writes[0].markdown.includes('(as of 2026-01-01)'));
  t.true(
    writes[0].markdown.includes(
      "- Cosmo is the user's son, 7 years old (as of 2026-11-28, said)"
    )
  );
});
