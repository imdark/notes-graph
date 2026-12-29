import test from 'ava';
import * as Y from 'yjs';

import { parseDocToMarkdownFromDocSnapshot } from '../../../core/utils/blocksuite';
import { createDocWithMarkdown, updateDocWithMarkdown } from '../../../native';
import {
  applyMemoryOps,
  groupByDomain,
  groupBySubject,
  parseFacts,
  parseLessons,
} from '../agent-memory-facts';
import {
  cites,
  gateSaysNo,
  knownMemory,
  parseReply,
  runRecord,
} from '../agent-memory-ops';
import { noteEntries, withReplacements } from '../agent-memory-revise';

const today = '2026-12-28';
const facts = parseFacts(
  'Cosmo',
  '- Cosmo is 7 (as of 2026-10-02)\n- Likes trains (as of 2026-10-02)\n'
);
const trip = parseLessons(
  'Trip planning',
  'Applies to: trip\n- Book seats together (as of 2026-11-01) (applied 2)\n- Pack games for the kids (as of 2026-11-02)\n'
);
const { lines } = knownMemory(facts, [trip]);
const record = runRecord({
  instructions: 'Plan our trip to Lisbon',
  title: null,
  questions: [{ text: 'How old is Cosmo?', answer: '8, since last week' }],
  result: 'Done.',
  log: 'user: No more games for the kids, they have tablets now.',
});

const fact = (over: object) => ({
  op: 'append',
  target: '',
  text: 'Likes chess',
  evidence: '',
  subject: 'Cosmo',
  source: 'said',
  ...over,
});
const lesson = (over: object) => ({
  op: 'append',
  target: '',
  text: 'Pack snacks',
  evidence: '',
  domain: 'Trip planning',
  appliesTo: 'trip',
  ...over,
});
const parse = (reply: object) =>
  parseReply({ facts: [], lessons: [], feedback: [], ...reply }, lines, record);
const edits = (reply: object) => {
  const parsed = parse(reply);
  if ('invalid' in parsed) throw new Error(parsed.invalid);
  return parsed.edits;
};

test('each line of memory is listed with its own id, lessons without counts', t => {
  const known = knownMemory(facts, [trip]);
  t.is(
    known.facts,
    '[F1] Cosmo is 7 (as of 2026-10-02)\n[F2] Cosmo: Likes trains (as of 2026-10-02)'
  );
  t.is(
    known.lessons,
    'Trip planning (applies to: Trip planning, trip):\n' +
      '[L1] Book seats together (as of 2026-11-01)\n' +
      '[L2] Pack games for the kids (as of 2026-11-02)'
  );
});

test('a line cut from a long listing has no id, and the rest are whole', t => {
  const many = Array.from({ length: 200 }, (_, i) => ({
    subject: 'Topic',
    text: `fact ${i} ${'x'.repeat(80)}`,
    date: null,
  }));
  const known = knownMemory(many);
  t.true(known.facts.length <= 6000);
  t.false(known.lines.has('F1'));
  t.is(known.lines.get('F200')?.text, many[199].text);
  for (const row of known.facts.split('\n')) t.regex(row, /^\[F\d+\] Topic: /);
});

test('a quote counts when the run says it and the line itself does not', t => {
  const line = 'Pack games for the kids';
  t.true(cites('No more games for the kids', record, line));
  t.true(cites('"no more GAMES … they have tablets now."', record, line));
  t.true(
    cites('Q: How old is Cosmo?\nA: 8, since last week', record, 'Cosmo is 7')
  );
  // Not in the run, nothing at all, too short, or only the line again.
  t.false(cites('The kids hate games', record, line));
  t.false(cites('', record, line));
  t.false(cites('8', record, line));
  t.false(cites('games for the kids', record, line));
  // Part of a word is not a quote of it.
  t.false(cites('ore games for', record, line));
});

test('a replace that quotes the run names the line it takes the place of', t => {
  const { facts: ops, unproven } = edits({
    facts: [
      fact({
        op: 'replace',
        target: 'F1',
        text: 'Cosmo is 8',
        evidence: 'How old is Cosmo? A: 8, since last week',
      }),
    ],
  });
  t.is(unproven, 0);
  t.deepEqual(ops.create, [
    {
      subject: 'Cosmo',
      fact: 'Cosmo is 8',
      source: 'said',
      replaces: 'Cosmo is 7 (as of 2026-10-02)',
    },
  ]);
});

test('without a quote a replace only appends and a remove does nothing', t => {
  const {
    facts: f,
    lessons: l,
    unproven,
  } = edits({
    facts: [
      fact({ op: 'replace', target: 'F1', text: 'Cosmo is 8', evidence: '' }),
      fact({ op: 'remove', target: 'F2', text: '', evidence: 'not mentioned' }),
    ],
    lessons: [lesson({ op: 'remove', target: 'L1', text: '' })],
  });
  t.is(unproven, 3);
  t.deepEqual(f.create, [
    { subject: 'Cosmo', fact: 'Cosmo is 8', source: 'said' },
  ]);
  t.deepEqual(f.delete, []);
  t.deepEqual(l.remove, []);
});

test('one invalid entry makes the whole reply change nothing', t => {
  const good = fact({});
  const bad: [string, object][] = [
    ['unknown op', { facts: [good, fact({ op: 'rewrite' })] }],
    ['unknown id', { facts: [good, fact({ op: 'remove', target: 'F9' })] }],
    [
      'a lesson id on a fact',
      { facts: [good, fact({ op: 'remove', target: 'L1' })] },
    ],
    [
      'one line edited twice',
      {
        facts: [
          fact({ op: 'remove', target: 'F1' }),
          fact({ op: 'replace', target: 'F1' }),
        ],
      },
    ],
    ['no text', { facts: [good, fact({ text: ' ' })] }],
    ['no subject', { facts: [good, fact({ subject: '' })] }],
    ['unknown source', { facts: [good, fact({ source: 'guessed' })] }],
    ['not an object', { facts: [good, 'nonsense'] }],
    ['not a list', { facts: [good], lessons: null }],
    [
      'unknown outcome',
      { facts: [good], feedback: [{ target: 'L1', outcome: 'loved it' }] },
    ],
    [
      'unknown lesson in feedback',
      { facts: [good], feedback: [{ target: 'L9', outcome: 'applied' }] },
    ],
  ];
  for (const [why, reply] of bad) t.true('invalid' in parse(reply), why);
  for (const reply of [undefined, null, 'text', [], {}])
    t.true('invalid' in parseReply(reply, lines, record));
  t.false('invalid' in parse({ facts: [good] }));
});

test('entries are cleaned and capped; the root notes are no subject', t => {
  const { facts: f, lessons: l } = edits({
    facts: [
      fact({ subject: ' Cosmo ', text: '[F2] Likes\n chess' }),
      fact({ subject: 'Agent memory' }),
      ...Array.from({ length: 30 }, (_, i) => fact({ text: `fact ${i}` })),
    ],
    lessons: [
      lesson({ domain: 'Agent lessons' }),
      ...Array.from({ length: 20 }, (_, i) => lesson({ text: `lesson ${i}` })),
    ],
  });
  t.deepEqual(f.create[0], {
    subject: 'Cosmo',
    fact: 'Likes chess',
    source: 'said',
  });
  t.is(f.create.length, 20);
  t.is(l.create.length, 10);
  t.is(l.create[0].lesson, 'lesson 0');
});

test('feedback names the lesson its id was listed for', t => {
  t.deepEqual(
    edits({ feedback: [{ target: 'L1', outcome: 'applied' }] }).feedback,
    [
      {
        domain: 'Trip planning',
        lesson: 'Book seats together (as of 2026-11-01)',
        outcome: 'applied',
      },
    ]
  );
});

const tripNote = [
  'Applies to: trip',
  '',
  'Things we learned the hard way:',
  '',
  '- Book seats together (as of 2026-11-01) (applied 2)',
  '* [ ] Pack games for the kids (as of 2026-11-02)',
  '- Check the **visa** rules (as of 2026-11-03)',
  '',
  '## Retired',
  '',
  '- Pack games for the kids (as of 2025-01-01) (did not fit 3)',
  '',
  '> Edited via MCP by claude — 2026-12-20 07:15',
  '',
].join('\n');

test('a replaced lesson is written where the old one was; every other line stays', t => {
  const next = applyMemoryOps(
    tripNote,
    'Trip planning',
    {
      create: [],
      delete: [],
      replace: [
        {
          old: 'Pack games for the kids (as of 2026-11-02)',
          text: "Charge the kids' tablets.",
        },
      ],
    },
    today
  );
  t.is(next.replaced, 1);
  t.is(next.created + next.deleted, 0);
  const before = tripNote.split('\n');
  const after = next.markdown.split('\n');
  t.is(after.length, before.length);
  const changed = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
  t.deepEqual(changed, [5]);
  t.is(after[5], `* [ ] Charge the kids' tablets (as of ${today})`);
});

/** A doc's blocks as JSON by id. */
function blocksOf(bin: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bin);
  return doc.getMap('blocks').toJSON() as Record<string, unknown>;
}

test('written to a real doc, a replacement changes its own block and no other', t => {
  const created = createDocWithMarkdown('Trip planning', tripNote, 'trip');
  const { markdown } = parseDocToMarkdownFromDocSnapshot(
    'ws',
    'trip',
    created,
    false
  );
  const next = applyMemoryOps(
    markdown,
    'Trip planning',
    {
      create: [],
      delete: [],
      replace: [{ old: 'Book seats together', text: 'Book aisle seats' }],
    },
    today
  );
  const delta = updateDocWithMarkdown(created, next.markdown, 'trip');
  const before = blocksOf(created);
  const after = blocksOf(Y.mergeUpdates([created, delta]));
  t.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  const touched = Object.keys(before).filter(
    id => JSON.stringify(before[id]) !== JSON.stringify(after[id])
  );
  t.is(touched.length, 1);
  t.true(JSON.stringify(before[touched[0]]).includes('Book seats together'));
  t.true(
    JSON.stringify(after[touched[0]]).includes(
      `Book aisle seats (as of ${today})`
    )
  );
});

test('a replacement another line already says takes the old line out', t => {
  const next = applyMemoryOps(
    '- Pack games\n- Pack snacks\n',
    'Trip planning',
    {
      create: [],
      delete: [],
      replace: [{ old: 'Pack games', text: 'Pack snacks' }],
    },
    today
  );
  t.is(next.markdown, '- Pack snacks\n');
});

test('a replacement whose line is gone is appended, and one that says the same is no edit', t => {
  const note = '- Pack snacks\n';
  t.is(
    applyMemoryOps(
      note,
      'Trip planning',
      {
        create: [],
        delete: [],
        replace: [{ old: 'Gone', text: 'Rent a car' }],
      },
      today
    ).markdown,
    `- Pack snacks\n- Rent a car (as of ${today})\n`
  );
  t.deepEqual(
    applyMemoryOps(
      note,
      'Trip planning',
      {
        create: [],
        delete: [],
        replace: [{ old: 'Pack snacks', text: 'pack snacks.' }],
      },
      today
    ),
    { markdown: note, created: 0, deleted: 0, replaced: 0 }
  );
});

test('edits group by note regardless of case', t => {
  const groups = groupBySubject({
    create: [
      { subject: 'cosmo', fact: 'b' },
      { subject: 'Cosmo', fact: 'c', replaces: 'old c' },
      { subject: 'Diet', fact: 'd' },
    ],
    delete: [{ subject: 'Cosmo', fact: 'a' }],
  });
  t.deepEqual([...groups.keys()], ['cosmo', 'diet']);
  t.deepEqual(groups.get('cosmo'), {
    subject: 'Cosmo',
    create: ['b', 'c'],
    replaces: new Map([[1, 'old c']]),
    delete: ['a'],
  });
  t.deepEqual(
    groupByDomain(
      [
        { domain: 'Trip planning', lesson: 'Pack snacks', appliesTo: '' },
        {
          domain: 'trip planning',
          lesson: 'Charge tablets',
          appliesTo: 'trip',
          replaces: 'Pack games',
        },
      ],
      [{ domain: 'Trip planning', lesson: 'Rent a car' }]
    ).get('trip planning'),
    {
      domain: 'Trip planning',
      appliesTo: 'trip',
      create: ['Pack snacks'],
      replace: [{ old: 'Pack games', text: 'Charge tablets' }],
      delete: ['Rent a car'],
    }
  );
});

test("the extraction's replacement stands unless the judge spoke of that line", t => {
  const entries = noteEntries('- Cosmo is 7\n- Likes trains\n');
  const replaces = new Map([[0, 'Cosmo is 7']]);
  const change = { observation: 0, effect: 'changes' as const };
  // No judge: the replacement is applied on its own.
  t.deepEqual(withReplacements(null, replaces, entries, 'Cosmo'), [
    { fact: 0, adds: false, existing: [change] },
  ]);
  // The judge left the line out: filled in.
  const silent = [{ fact: 0, adds: true, existing: [] }];
  t.deepEqual(withReplacements(silent, replaces, entries, 'Cosmo'), [
    { fact: 0, adds: true, existing: [change] },
  ]);
  // The judge said it is unrelated, or a repeat: that stands.
  for (const effect of ['unrelated', 'repeats'] as const) {
    const spoke = [
      { fact: 0, adds: true, existing: [{ observation: 0, effect }] },
    ];
    t.deepEqual(withReplacements(spoke, replaces, entries, 'Cosmo'), spoke);
  }
  t.is(withReplacements(null, new Map(), entries, 'Cosmo'), null);
});

test('only a plain no from the gate skips the extraction', t => {
  t.true(gateSaysNo({ answer: 'no' }));
  for (const value of [{ answer: 'yes' }, { answer: 'not sure' }, {}, null])
    t.false(gateSaysNo(value));
});
