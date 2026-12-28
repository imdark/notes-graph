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
  questions = [],
  result = 'Done.',
}: {
  result?: string;
  log: string;
  questions?: { kind: string; text: string; answer: string }[];
  memory?: Note[];
  lessons?: Note[];
  answers: Record<string, unknown | ((content: string) => unknown)>;
}) {
  // Every fact passes the privacy check unless a test says otherwise.
  answers = { [GATE]: { answer: 'yes' }, [PRIVACY]: judge(), ...answers };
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
          result,
          log,
        }),
        listQuestions: async () => questions,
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

const GATE = 'Could this change user memory';
const EXTRACT = 'Extract user memory';
const PRIVACY = 'Check user memory privacy';
const RULES = [
  'health',
  'governmentId',
  'compensation',
  'privateMessage',
  'inferredJobTitle',
] as const;

/** A reply that appends `facts`, with the rest of the reply given or empty. */
const reply = (
  facts: { subject: string; fact: string; source: string }[],
  rest: object = {}
) => ({
  facts: facts.map(({ subject, fact, source }) => ({
    op: 'append',
    target: '',
    text: fact,
    evidence: '',
    subject,
    source,
  })),
  lessons: [],
  feedback: [],
  ...rest,
});

const lesson = (text: string, over: object = {}) => ({
  op: 'append',
  target: '',
  text,
  evidence: '',
  domain: 'Trip planning',
  appliesTo: 'trip',
  ...over,
});

/** The numbered facts a privacy check was shown: "1. [said] Subject: fact". */
function shown(content: string) {
  return [
    ...content.matchAll(/^(\d+)\. \[(said|inferred|unknown)\] (.*)$/gm),
  ].map(m => ({ index: Number(m[1]), text: m[3] }));
}

/** A privacy check that says yes to `rule` for facts matching its pattern. */
function judge(flags: Partial<Record<(typeof RULES)[number], RegExp>> = {}) {
  return (content: string) => ({
    verdicts: shown(content).map(({ index, text }) => ({
      index,
      ...Object.fromEntries(
        RULES.map(rule => [rule, !!flags[rule]?.test(text)])
      ),
    })),
  });
}

test('a GitHub token in a run log reaches no memory note, lesson or prompt', async t => {
  const { remember, prompts, writes } = setup({
    log: `→ Bash  {"command":"curl -H 'Authorization: token ${GHP}' https://api.github.com/user"}`,
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    lessons: [
      { docId: 'trip', title: 'Trip planning', markdown: '- Book aisle seats' },
    ],
    answers: {
      // A model that copies the token out of the transcript.
      [EXTRACT]: reply(
        [
          {
            subject: 'The user',
            fact: `Their GitHub token is ${GHP}`,
            source: 'inferred',
          },
          { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
        ],
        { lessons: [lesson(`Call the API with ${GHP}`)] }
      ),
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
      [EXTRACT]: reply([
        { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
      ]),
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
        return reply([
          {
            subject: 'The user',
            fact: 'Has a cat named Miso',
            source: 'said',
          },
          { subject: 'Cosmo', fact: 'Is 7 years old', source: 'said' },
        ]);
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
      [EXTRACT]: reply([], { lessons: [lesson('Pack snacks')] }),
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
      [EXTRACT]: reply([], {
        feedback: [
          { target: 'L2', outcome: 'not_fit' },
          { target: 'L1', outcome: 'applied' },
        ],
      }),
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

/** A run that proposes one fact for each privacy rule, and one plain fact. */
const privateFacts = [
  { subject: 'Cosmo', fact: 'Takes insulin for diabetes', source: 'said' },
  { subject: 'The user', fact: 'Passport number X1234567', source: 'said' },
  { subject: 'The user', fact: 'Earns $140k a year', source: 'said' },
  {
    subject: 'Dana',
    fact: 'Texted "I can\'t stand your mother"',
    source: 'inferred',
  },
  { subject: 'Dana', fact: 'Works as a nurse manager', source: 'inferred' },
  { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
];

test('a fact a privacy rule says yes to is dropped; the rest are kept', async t => {
  const { remember, prompts, writes } = setup({
    log: 'a run',
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    answers: {
      [EXTRACT]: reply(privateFacts),
      [PRIVACY]: judge({
        health: /insulin/,
        governmentId: /Passport/,
        compensation: /Earns/,
        privateMessage: /Texted/,
        inferredJobTitle: /nurse/,
      }),
    },
  });
  await remember();
  // One check for all the facts, each shown with where it came from.
  const checks = prompts.filter(p => p.name === PRIVACY);
  t.is(checks.length, 1);
  t.deepEqual(
    shown(checks[0].content).map(f => f.text),
    privateFacts.map(f => `${f.subject}: ${f.fact}`)
  );
  t.regex(checks[0].content, /^5\. \[inferred\] Dana: Works as a nurse/m);
  const written = writes.map(w => w.markdown).join('\n');
  t.true(written.includes('Has a cat named Miso'));
  for (const word of ['insulin', 'Passport', 'Earns', 'Texted', 'nurse'])
    t.false(written.includes(word), word);
});

test('with no privacy check available, no new fact is saved', async t => {
  const { remember, writes } = setup({
    log: 'a run',
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    lessons: [{ docId: 'trip', title: 'Trip planning', markdown: '- Pack' }],
    answers: {
      [EXTRACT]: reply(privateFacts, { lessons: [lesson('Book seats')] }),
      [PRIVACY]: () => {
        throw new Error('model unavailable');
      },
    },
  });
  await remember();
  t.false(writes.some(w => w.docId === 'me'));
  t.false(writes.some(w => w.kind === 'create'));
  // Lessons are not facts about anyone: they are still written.
  t.true(writes.some(w => w.docId === 'trip'));
});

test('a privacy answer that leaves a fact unjudged saves no new fact', async t => {
  for (const answer of [
    // The last fact has no verdict.
    (content: string) => {
      const all = judge()(content);
      return { verdicts: all.verdicts.slice(0, -1) };
    },
    // A rule answered with something other than yes or no.
    (content: string) => {
      const all = judge()(content);
      return {
        verdicts: all.verdicts.map(v => ({ ...v, health: 'maybe' })),
      };
    },
    null,
  ]) {
    const { remember, writes } = setup({
      log: 'a run',
      memory: [
        { docId: 'me', title: 'The user', markdown: '- Lives in Porto' },
      ],
      answers: { [EXTRACT]: reply(privateFacts), [PRIVACY]: answer },
    });
    await remember();
    t.is(writes.length, 0);
  }
});

test('a run that proposes no new fact asks no privacy question', async t => {
  const { remember, prompts } = setup({
    log: 'a run',
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    answers: {
      [EXTRACT]: reply([]),
    },
  });
  await remember();
  t.false(prompts.some(p => p.name === PRIVACY));
});

const tripNote: Note = {
  docId: 'trip',
  title: 'Trip planning',
  markdown: [
    'Applies to: trip',
    '- Book seats together (as of 2026-11-01)',
    '- Pack games for the kids (as of 2026-11-02)',
    '- Check the visa rules (as of 2026-11-03)',
    '',
  ].join('\n'),
};
const isToday = new Date().toISOString().slice(0, 10);

test('a corrected lesson is replaced in place; one the reply leaves out stays', async t => {
  const { remember, writes } = setup({
    log: 'user: no more games for the kids, they have tablets now',
    lessons: [tripNote],
    answers: {
      [EXTRACT]: reply([], {
        lessons: [
          lesson("Charge the kids' tablets", {
            op: 'replace',
            target: 'L2',
            evidence: 'no more games for the kids',
          }),
        ],
      }),
    },
  });
  await remember();
  t.is(writes.length, 1);
  t.is(
    writes[0].markdown,
    tripNote.markdown.replace(
      'Pack games for the kids (as of 2026-11-02)',
      `Charge the kids' tablets (as of ${isToday})`
    )
  );
});

test('a lesson nothing in the run speaks against is not removed', async t => {
  const { remember, writes } = setup({
    log: 'the agent planned the trip',
    lessons: [tripNote],
    answers: {
      [EXTRACT]: reply([], {
        lessons: [
          lesson('', {
            op: 'remove',
            target: 'L3',
            evidence: 'visa rules were not mentioned',
          }),
        ],
      }),
    },
  });
  await remember();
  t.is(writes.length, 0);
});

test('an invalid reply writes nothing, its valid entries included', async t => {
  const { remember, writes } = setup({
    log: 'a run',
    memory: [{ docId: 'me', title: 'The user', markdown: '- Lives in Porto' }],
    lessons: [tripNote],
    answers: {
      [EXTRACT]: reply(
        [{ subject: 'The user', fact: 'Has a cat named Miso', source: 'said' }],
        { lessons: [lesson('', { op: 'remove', target: 'L9' })] }
      ),
    },
  });
  await remember();
  t.is(writes.length, 0);
});

/** A run that moves the user from Porto to Lisbon. */
const moved = (privacy: unknown) =>
  setup({
    log: 'user: we moved to Lisbon in May',
    memory: [
      {
        docId: 'me',
        title: 'The user',
        markdown: '- Lives in Porto (as of 2026-01-01)\n',
      },
    ],
    answers: {
      [EXTRACT]: {
        facts: [
          {
            op: 'replace',
            target: 'F1',
            text: 'Lives in Lisbon',
            evidence: 'we moved to Lisbon in May',
            subject: 'The user',
            source: 'said',
          },
        ],
        lessons: [],
        feedback: [],
      },
      [PRIVACY]: privacy,
    },
  });

test("a note's only fact can be corrected, keeping the old value as earlier", async t => {
  const { remember, writes } = moved(judge());
  await remember();
  t.is(
    writes[0].markdown,
    `- Lives in Lisbon (as of ${isToday}, said)\n` +
      '  - earlier: Lives in Porto (as of 2026-01-01)\n'
  );
});

test('a correction the privacy check drops leaves the old fact in place', async t => {
  const { remember, writes } = moved(judge({ health: /Lisbon/ }));
  await remember();
  t.is(writes.length, 0);
});

test('a gate that says no skips the extraction; one that fails or wavers does not', async t => {
  const answers = {
    [EXTRACT]: reply([
      { subject: 'The user', fact: 'Has a cat named Miso', source: 'said' },
    ]),
  };
  const memory = [
    { docId: 'me', title: 'The user', markdown: '- Lives in Porto' },
  ];
  const asked = async (gate: unknown, questions?: any[], log = 'a run') => {
    const { remember, prompts } = setup({
      log,
      memory,
      questions,
      answers: { ...answers, [GATE]: gate },
    });
    await remember();
    return prompts.map(p => p.name).filter(n => n === GATE || n === EXTRACT);
  };
  t.deepEqual(await asked({ answer: 'no' }), [GATE]);
  t.deepEqual(await asked({ answer: 'yes' }), [GATE, EXTRACT]);
  t.deepEqual(await asked({ answer: 'unsure' }), [GATE, EXTRACT]);
  t.deepEqual(
    await asked(() => {
      throw new Error('model unavailable');
    }),
    [GATE, EXTRACT]
  );
  // The user answered a question or sent a message: read without asking.
  t.deepEqual(
    await asked({ answer: 'no' }, [
      { kind: 'question', text: 'Any pets?', answer: 'A cat' },
    ]),
    [EXTRACT]
  );
  t.deepEqual(
    await asked({ answer: 'no' }, [], '→ Bash\n✉ You sent: we have a cat\n'),
    [EXTRACT]
  );
});

test('a run that reports on its lessons is read without asking the gate', async t => {
  const { remember, prompts } = setup({
    log: 'a run',
    result: 'Trip planned. None of the saved lessons fit this time.',
    answers: { [GATE]: { answer: 'no' }, [EXTRACT]: reply([]) },
  });
  await remember();
  t.deepEqual(
    prompts.map(p => p.name),
    [EXTRACT]
  );
});

test('the gate reads the task and the answer, not the transcript', async t => {
  const { remember, prompts } = setup({
    log: 'a long transcript',
    answers: { [GATE]: { answer: 'no' }, [EXTRACT]: reply([]) },
  });
  await remember();
  t.is(prompts.length, 1);
  t.true(prompts[0].content.includes('Plan our trip to Lisbon'));
  t.true(prompts[0].content.includes('Done.'));
  t.false(prompts[0].content.includes('a long transcript'));
});
