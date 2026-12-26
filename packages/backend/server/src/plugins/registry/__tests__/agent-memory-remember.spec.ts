import test from 'ava';
import * as Y from 'yjs';

import { docRevision } from '../../../core/doc/revision';
import { AgentMemoryService } from '../agent-memory';

// Assembled at runtime so this file holds no token-shaped literal.
const GHP = 'ghp' + '_' + 'aB1cD2eF3g'.repeat(4).slice(0, 36);

/** A doc binary per note, so each has a revision: the same for the same text. */
function bin(text: string) {
  const doc = new Y.Doc();
  doc.clientID = 1;
  doc.getText('t').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

interface Note {
  docId: string;
  title: string;
  markdown: string;
}

/**
 * The memory service over an "Agent memory" root with `memory` linked from
 * it, an "Agent lessons" root with `lessons`, one finished run with `log`,
 * and a model that answers each prompt with `answers[prompt]`. Captures the
 * prompts' content and every write.
 */
function setup({
  log,
  memory = [],
  lessons = [],
  answers,
}: {
  log: string;
  memory?: Note[];
  lessons?: Note[];
  answers: Record<string, unknown | ((content: string) => unknown)>;
}) {
  const roots: Note[] = [
    {
      docId: 'mem-root',
      title: 'Agent memory',
      markdown: memory
        .map(n => `- [${n.title}](LinkedPage:${n.docId})`)
        .join('\n'),
    },
    {
      docId: 'les-root',
      title: 'Agent lessons',
      markdown: lessons
        .map(n => `- [${n.title}](LinkedPage:${n.docId})`)
        .join('\n'),
    },
  ];
  const docs = new Map(
    [...roots, ...memory, ...lessons].map(n => [n.docId, { ...n }])
  );
  const prompts: { name: string; content: string }[] = [];
  const writes: {
    kind: 'update' | 'create';
    docId: string;
    markdown: string;
    baseRevision?: string;
  }[] = [];
  const allowed = { user: true };
  const runtime = {
    runStructured: async (name: string, { content }: { content: string }) => {
      prompts.push({ name, content });
      if (!(name in answers)) throw new Error(`no prompt ${name}`);
      const answer = answers[name];
      return {
        value: typeof answer === 'function' ? answer(content) : answer,
      };
    },
  };
  const service = new AgentMemoryService(
    { registry: {} } as any,
    {
      registryJob: {
        get: async () => ({
          id: 'job1',
          createdBy: 'u1',
          model: 'claude-code',
          title: 'Plan the trip',
          instructions: 'Plan our trip to Lisbon',
          result: 'Done.',
          log,
        }),
        listQuestions: async () => [],
      },
      doc: {
        findIdsByExactTitle: async (_ws: string, title: string) =>
          roots.filter(r => r.title === title).map(r => r.docId),
      },
    } as any,
    {
      getDoc: async (_ws: string, docId: string) => {
        const doc = docs.get(docId);
        return doc ? { bin: bin(doc.markdown) } : null;
      },
      getDocMarkdown: async (_ws: string, docId: string) => {
        const doc = docs.get(docId);
        return doc ? { title: doc.title, markdown: doc.markdown } : null;
      },
    } as any,
    {
      updateDoc: async (
        _ws: string,
        docId: string,
        markdown: string,
        _user: string,
        options: { baseRevision?: string } = {}
      ) => {
        const now = docRevision(bin(docs.get(docId)!.markdown));
        if (options.baseRevision !== undefined && options.baseRevision !== now)
          throw new Error('Note changed since you read it');
        writes.push({
          kind: 'update',
          docId,
          markdown,
          baseRevision: options.baseRevision,
        });
        docs.get(docId)!.markdown = markdown;
        return { success: true, revision: `after-${writes.length}` };
      },
      createDoc: async (_ws: string, title: string, markdown: string) => {
        const docId = `new-${writes.length}`;
        writes.push({ kind: 'create', docId, markdown });
        docs.set(docId, { docId, title, markdown });
        return { docId };
      },
      linkDoc: async () => {},
    } as any,
    {
      user: () => ({
        workspace: () => ({
          can: async () => allowed.user,
          doc: () => ({ can: async () => allowed.user }),
          docs: async (ids: { docId: string }[]) => ids,
        }),
      }),
    } as any,
    { get: () => runtime } as any
  );
  const remember = () => (service as any).remember('ws', 'job1');
  /** The system prompt a run about `task` would be given. */
  const recall = async (task: string) =>
    (
      await service.withRecall(
        {
          id: 'job2',
          workspaceId: 'ws',
          createdBy: 'u1',
          title: task,
          instructions: task,
        } as any,
        { systemPrompt: 'BASE' } as any
      )
    )?.systemPrompt ?? '';
  return { remember, recall, prompts, writes, docs };
}

const EXTRACT = 'Extract user memory';

test('a GitHub token in a run log reaches no memory note, lesson or prompt', async t => {
  const { remember, prompts, writes } = setup({
    log: `→ Bash  {"command":"curl -H 'Authorization: token ${GHP}' https://api.github.com/user"}`,
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    lessons: [
      { docId: 'trip', title: 'Trip planning', markdown: '- Book aisle seats' },
    ],
    answers: {
      // A model that copies the token out of the transcript.
      [EXTRACT]: {
        create: [
          {
            subject: 'The user',
            fact: `Their GitHub token is ${GHP}`,
            source: 'inferred',
          },
          { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
        ],
        delete: [],
        lessons: [
          {
            domain: 'Trip planning',
            lesson: `Call the API with ${GHP}`,
            appliesTo: 'trip',
          },
        ],
      },
    },
  });
  await remember();
  t.false(
    prompts.some(p => p.content.includes(GHP)),
    'the model was shown the token'
  );
  t.true(writes.length > 0);
  for (const write of writes) t.false(write.markdown.includes('ghp_'));
  // The fact without a secret is still kept.
  t.true(writes.some(w => w.markdown.includes('Has a cat named Miso')));
});

test('memory writes pass the revision they read, and the next one the revision written', async t => {
  const { remember, writes } = setup({
    log: 'the user said they have a cat named Miso',
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    answers: {
      [EXTRACT]: {
        create: [
          { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
        ],
        delete: [],
        lessons: [],
      },
    },
  });
  await remember();
  t.is(writes.length, 1);
  t.is(writes[0].docId, 'me');
  t.is(writes[0].baseRevision, docRevision(bin('- Lives in Porto')));
});

test('a note edited while the extraction ran keeps the edit; the other notes are written', async t => {
  const memory = [
    { docId: 'me', title: 'The user', markdown: '- Lives in Porto' },
    { docId: 'cosmo', title: 'Cosmo', markdown: "- The user's son" },
  ];
  const { remember, writes, docs } = setup({
    log: 'the user said they have a cat named Miso; Cosmo is 7',
    memory,
    answers: {
      [EXTRACT]: () => {
        // The person types into "The user" while the model is answering.
        docs.get('me')!.markdown = '- Lives in Porto\n- Moving to Lisbon';
        return {
          create: [
            {
              subject: 'The user',
              fact: 'Has a cat named Miso',
              source: 'said',
            },
            { subject: 'Cosmo', fact: 'Is 7 years old', source: 'said' },
          ],
          delete: [],
          lessons: [],
        };
      },
    },
  });
  await remember();
  t.deepEqual(
    writes.map(w => w.docId),
    ['cosmo']
  );
  t.is(docs.get('me')!.markdown, '- Lives in Porto\n- Moving to Lisbon');
});

test('a lesson note is consolidated as a new lesson is written to it', async t => {
  const { remember, writes } = setup({
    log: 'the user said: next time pack snacks',
    lessons: [
      {
        docId: 'trip',
        title: 'Trip planning',
        markdown: [
          'Applies to: trip',
          '- Book seats together (as of 2026-11-01)',
          '- Book seats together (as of 2026-12-01)',
        ].join('\n'),
      },
    ],
    answers: {
      [EXTRACT]: {
        create: [],
        delete: [],
        lessons: [
          { domain: 'Trip planning', lesson: 'Pack snacks', appliesTo: 'trip' },
        ],
      },
    },
  });
  await remember();
  t.is(writes.length, 1);
  t.is(
    writes[0].markdown,
    'Applies to: trip\n- Book seats together (as of 2026-12-01)\n' +
      `- Pack snacks (as of ${new Date().toISOString().slice(0, 10)})\n`
  );
});

test('three runs reporting a lesson did not fit retire it, and recall drops it', async t => {
  const { remember, recall, docs } = setup({
    log: 'Lessons: "Pack games for the kids" did not fit (a work trip).',
    lessons: [
      {
        docId: 'trip',
        title: 'Trip planning',
        markdown: [
          'Applies to: trip',
          '- Book seats together (as of 2026-11-01)',
          '- Pack games for the kids (as of 2026-11-02)',
        ].join('\n'),
      },
    ],
    answers: {
      [EXTRACT]: {
        create: [],
        delete: [],
        lessons: [],
        feedback: [
          {
            domain: 'Trip planning',
            lesson: 'Pack games for the kids',
            outcome: 'not_fit',
          },
          {
            domain: 'Trip planning',
            lesson: 'Book seats together',
            outcome: 'applied',
          },
        ],
      },
    },
  });
  t.true((await recall('Plan the trip')).includes('Pack games for the kids'));
  for (let run = 0; run < 3; run++) await remember();
  const [active, retired] = docs.get('trip')!.markdown.split('## Retired');
  t.true(active.includes('Book seats together (as of 2026-11-01) (applied 3)'));
  t.true(retired.includes('Pack games for the kids'));
  const prompt = await recall('Plan the trip');
  t.true(prompt.includes('Book seats together'));
  t.false(prompt.includes('Pack games'));
});
