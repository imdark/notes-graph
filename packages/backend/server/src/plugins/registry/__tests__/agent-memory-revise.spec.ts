import test from 'ava';

import { parseDocToMarkdownFromDocSnapshot } from '../../../core/utils/blocksuite';
import { createDocWithMarkdown } from '../../../native';
import { AgentMemoryService } from '../agent-memory';
import {
  applyMemoryOps,
  consolidateFacts,
  parseFacts,
} from '../agent-memory-facts';
import {
  judgeContent,
  noteEntries,
  parseVerdicts,
  reviseFacts,
} from '../agent-memory-revise';

/**
 * The memory service over one subject note, with a judge that answers
 * `verdicts` (or nothing, when it is null), capturing what it writes.
 */
function setup(markdown: string, verdicts: unknown) {
  const writes: string[] = [];
  const asked: string[] = [];
  const runtime = {
    runStructured: async (
      _prompt: string,
      { content }: { content: string }
    ) => {
      asked.push(content);
      return { value: verdicts };
    },
  };
  const service = new AgentMemoryService(
    { registry: {} } as any,
    {} as any,
    {} as any,
    {
      updateDoc: async (_ws: string, _docId: string, markdown: string) => {
        writes.push(markdown);
        return { success: true, revision: 'r' };
      },
    } as any,
    {
      user: () => ({
        workspace: () => ({ doc: () => ({ can: async () => true }) }),
      }),
    } as any,
    {
      get: () => {
        if (verdicts === null) throw new Error('no copilot');
        return runtime;
      },
    } as any
  );
  const memory = {
    rootId: 'root',
    notes: [{ docId: 'cosmo', subject: 'Cosmo', markdown }],
  };
  const apply = (create: string[], del: string[] = []) =>
    (service as any).apply(
      'ws',
      'u1',
      memory,
      {
        create: create.map(fact => ({ subject: 'Cosmo', fact })),
        delete: del.map(fact => ({ subject: 'Cosmo', fact })),
      },
      '2026-12-26'
    ) as Promise<{ created: number; deleted: number }>;
  return { apply, writes, asked };
}

test('a backfilled older age keeps the newer one current and records it as earlier', async t => {
  const { apply, writes, asked } = setup(
    '- Cosmo is 7 (as of 2026-10-02)\n- Likes trains (as of 2026-10-02)\n',
    {
      facts: [
        {
          fact_id: 'F1',
          existing: [
            { observation_id: 'O1', effect: 'changes' },
            { observation_id: 'O2', effect: 'unrelated' },
          ],
          adds: 'no',
        },
      ],
    }
  );
  await apply(['Cosmo is 6 (as of 2025-09-01)']);
  t.true(asked[0].includes('[F1] Cosmo is 6 (stated 2025-09-01)'));
  t.true(asked[0].includes('[O1] Cosmo is 7 (stated 2026-10-02)'));
  t.deepEqual(writes, [
    [
      '- Cosmo is 7 (as of 2026-10-02)',
      '  - earlier: Cosmo is 6 (as of 2025-09-01)',
      '- Likes trains (as of 2026-10-02)',
      '',
    ].join('\n'),
  ]);
  // Only the current value is recalled as a fact.
  t.deepEqual(
    parseFacts('Cosmo', writes[0]).map(f => f.text),
    ['Cosmo is 7 (as of 2026-10-02)', 'Likes trains (as of 2026-10-02)']
  );
});

test('a newer change becomes current and the old value an earlier one, even when the extraction deletes it', async t => {
  const { apply, writes } = setup(
    [
      '- Plays piano on Tuesdays (as of 2026-04-01, said)',
      '  - earlier: Plays piano on Mondays (as of 2025-09-01)',
      '- Likes trains (as of 2026-10-02)',
      '',
    ].join('\n'),
    {
      facts: [
        {
          fact_id: 'F1',
          existing: [{ observation_id: 'O1', effect: 'changes' }],
          adds: 'no',
        },
      ],
    }
  );
  const result = await apply(
    ['Plays piano on Thursdays (as of 2026-12-26, said)'],
    ['Plays piano on Tuesdays (as of 2026-04-01, said)']
  );
  // Nothing appended and nothing deleted: the line was revised in place.
  t.deepEqual(result, { created: 0, deleted: 0 });
  t.deepEqual(writes[0].split('\n'), [
    '- Plays piano on Thursdays (as of 2026-12-26, said)',
    '  - earlier: Plays piano on Tuesdays (as of 2026-04-01, said)',
    '  - earlier: Plays piano on Mondays (as of 2025-09-01)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ]);
});

/** The judge saying F1 does `effect` to O1 and nothing else. */
const oneVerdict = (effect: string) => ({
  facts: [
    {
      fact_id: 'F1',
      existing: [{ observation_id: 'O1', effect, text: '' }],
      adds: 'no',
    },
  ],
});

const cosmoIsSeven =
  '- Cosmo is 7 (as of 2026-10-02)\n- Likes trains (as of 2026-10-02)\n';

test('a backfilled value never deletes the newer one, even when the extraction asks to', async t => {
  const { apply, writes } = setup(cosmoIsSeven, oneVerdict('changes'));
  await apply(
    ['Cosmo is 6 (as of 2025-09-01)'],
    ['Cosmo is 7 (as of 2026-10-02)']
  );
  t.deepEqual(writes[0].split('\n'), [
    '- Cosmo is 7 (as of 2026-10-02)',
    '  - earlier: Cosmo is 6 (as of 2025-09-01)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ]);
});

test('with no judge, an older statement still does not delete a newer fact', async t => {
  const { apply, writes } = setup(cosmoIsSeven, null);
  await apply(
    ['Cosmo is 6 (as of 2025-09-01)'],
    ['Cosmo is 7 (as of 2026-10-02)']
  );
  t.true(writes[0].includes('- Cosmo is 7 (as of 2026-10-02)'));
});

test('a repeat in other words keeps the fact the extraction asked to delete', async t => {
  const { apply, writes } = setup(
    "- Cosmo is the user's son (as of 2026-01-01)\n- Likes trains (as of 2026-10-02)\n",
    oneVerdict('repeats')
  );
  await apply(
    ["Cosmo is the user's child (as of 2026-12-26, said)"],
    ["Cosmo is the user's son (as of 2026-01-01)"]
  );
  t.true(
    writes[0].includes(
      "- Cosmo is the user's son (as of 2026-12-26, said, seen 2 times)"
    )
  );
});

test('the same earlier value told twice is kept once, and one that is current again is not earlier', t => {
  const verdict = [
    {
      fact: 0,
      adds: false,
      existing: [{ observation: 0, effect: 'changes' as const }],
    },
  ];
  const once = reviseFacts(
    cosmoIsSeven,
    'Cosmo',
    ['Cosmo is 6 (as of 2025-09-01)'],
    verdict
  );
  const twice = reviseFacts(
    once.markdown,
    'Cosmo',
    ['Cosmo is 6 (as of 2025-11-01)'],
    verdict
  );
  t.deepEqual(twice.markdown.split('\n'), [
    '- Cosmo is 7 (as of 2026-10-02)',
    '  - earlier: Cosmo is 6 (as of 2025-11-01)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ]);
  const back = reviseFacts(
    '- Lives in Victoria (as of 2026-01-01)\n  - earlier: Lives in Vancouver (as of 2025-01-01)\n',
    'The user',
    ['Lives in Vancouver (as of 2026-12-01)'],
    verdict
  );
  t.is(
    back.markdown,
    '- Lives in Vancouver (as of 2026-12-01)\n  - earlier: Lives in Victoria (as of 2026-01-01)\n'
  );
});

test('earlier values survive being written to a note and read back', t => {
  const markdown = [
    '- Cosmo is 7 (as of 2026-10-02, said, seen 2 times)',
    '  - earlier: Cosmo is 6 (as of 2025-09-01)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ].join('\n');
  const read = (bin: Buffer) =>
    parseDocToMarkdownFromDocSnapshot('ws', 'cosmo', bin, false).markdown;
  const created = read(createDocWithMarkdown('Cosmo', markdown, 'cosmo'));
  const [seven, trains] = noteEntries(created);
  t.is(seven.seen, 2);
  t.deepEqual(
    seven.earlier.map(value => [value.text, value.date]),
    [['Cosmo is 6', '2025-09-01']]
  );
  t.is(trains.text, 'Likes trains');
  t.deepEqual(
    parseFacts('Cosmo', created).map(fact => fact.text),
    [
      'Cosmo is 7 (as of 2026-10-02, said, seen 2 times)',
      'Likes trains (as of 2026-10-02)',
    ]
  );
  // Revised again from what was read, then written once more.
  const next = reviseFacts(
    created,
    'Cosmo',
    ['Cosmo is 8 (as of 2026-12-26)'],
    [
      {
        fact: 0,
        adds: false,
        existing: [{ observation: 0, effect: 'changes' }],
      },
    ]
  );
  const [eight] = noteEntries(
    read(createDocWithMarkdown('Cosmo', next.markdown, 'cosmo'))
  );
  t.is(eight.text, 'Cosmo is 8');
  t.deepEqual(
    eight.earlier.map(value => value.text),
    ['Cosmo is 7', 'Cosmo is 6']
  );
});

test('an end rewrites the fact and what depended on it in the past tense, dated', async t => {
  const { apply, writes } = setup(
    [
      '- Goes to Lord Byng school (as of 2026-09-01)',
      '- Takes the 99 bus to Lord Byng every morning (as of 2026-09-03)',
      '- Likes trains (as of 2026-10-02)',
      '- Is 7 years old (as of 2026-10-02)',
      '',
    ].join('\n'),
    {
      facts: [
        {
          fact_id: 'F1',
          existing: [
            {
              observation_id: 'O1',
              effect: 'ends',
              text: 'Went to Lord Byng school until he left it in December 2026.',
            },
            {
              observation_id: 'O2',
              effect: 'ends',
              text: 'Took the 99 bus to Lord Byng every morning until he left the school in December 2026.',
            },
            { observation_id: 'O3', effect: 'unrelated' },
          ],
          adds: 'no',
        },
      ],
    }
  );
  await apply(['Left Lord Byng school (as of 2026-12-20, said)']);
  t.deepEqual(writes[0].split('\n'), [
    '- Went to Lord Byng school until he left it in December 2026 (as of 2026-12-20, said)',
    '- Took the 99 bus to Lord Byng every morning until he left the school in December 2026 (as of 2026-12-20, said)',
    '- Likes trains (as of 2026-10-02)',
    '- Is 7 years old (as of 2026-10-02)',
    '',
  ]);
});

test('an end stated before the fact was last stated leaves it current, noting the end as earlier', t => {
  const markdown = '- Goes to Lord Byng school (as of 2026-09-01)\n';
  const result = reviseFacts(
    markdown,
    'Cosmo',
    ['Left Lord Byng school (as of 2026-06-30)'],
    [
      {
        fact: 0,
        adds: false,
        existing: [{ observation: 0, effect: 'ends', text: 'Went there.' }],
      },
    ]
  );
  t.is(
    result.markdown,
    '- Goes to Lord Byng school (as of 2026-09-01)\n' +
      '  - earlier: Left Lord Byng school (as of 2026-06-30)\n'
  );
  t.deepEqual(result.add, []);
});

test('a repeat is counted on the fact and moves its date on, the user saying it wins', async t => {
  const { apply, writes, asked } = setup(
    "- Cosmo is the user's son (as of 2026-01-01, inferred)\n",
    {
      facts: [
        {
          fact_id: 'F1',
          existing: [{ observation_id: 'O1', effect: 'repeats' }],
          adds: 'no',
        },
      ],
    }
  );
  await apply(["Cosmo is the user's child (as of 2026-12-26, said)"]);
  t.is(
    writes[0],
    "- Cosmo is the user's son (as of 2026-12-26, said, seen 2 times)\n"
  );
  // The same wording again is a repeat the code sees without asking.
  const again = reviseFacts(
    writes[0],
    'Cosmo',
    ["Cosmo is the user's son (as of 2026-12-27)"],
    null
  );
  t.is(asked.length, 1);
  t.is(
    again.markdown,
    "- Cosmo is the user's son (as of 2026-12-27, said, seen 3 times)\n"
  );
  t.deepEqual(again.add, []);
});

test('no more than three earlier values are kept, the oldest going', t => {
  const markdown = [
    '- Lives in Vancouver (as of 2026-01-01)',
    '  - earlier: Lives in Toronto (as of 2024-01-01)',
    '  - earlier: Lives in Montreal (as of 2022-01-01)',
    '  - earlier: Lives in Halifax (as of 2020-01-01)',
    '',
  ].join('\n');
  const result = reviseFacts(
    markdown,
    'The user',
    ['Lives in Victoria (as of 2026-12-01)'],
    [
      {
        fact: 0,
        adds: false,
        existing: [{ observation: 0, effect: 'changes' }],
      },
    ]
  );
  t.deepEqual(result.markdown.split('\n'), [
    '- Lives in Victoria (as of 2026-12-01)',
    '  - earlier: Lives in Vancouver (as of 2026-01-01)',
    '  - earlier: Lives in Toronto (as of 2024-01-01)',
    '  - earlier: Lives in Montreal (as of 2022-01-01)',
    '',
  ]);
});

test('two new facts about one value are taken in the order they were stated', t => {
  const result = reviseFacts(
    '- Lives in Vancouver (as of 2025-01-01)\n',
    'The user',
    // Handed over newest first; the older one must not end up current.
    [
      'Lives in Victoria (as of 2026-12-01)',
      'Lives in Burnaby (as of 2026-03-01)',
    ],
    [
      {
        fact: 0,
        adds: false,
        existing: [{ observation: 0, effect: 'changes' }],
      },
      {
        fact: 1,
        adds: false,
        existing: [{ observation: 0, effect: 'changes' }],
      },
    ]
  );
  t.deepEqual(result.markdown.split('\n'), [
    '- Lives in Victoria (as of 2026-12-01)',
    '  - earlier: Lives in Burnaby (as of 2026-03-01)',
    '  - earlier: Lives in Vancouver (as of 2025-01-01)',
    '',
  ]);
});

test('ends that would rewrite most of a note are refused, and the fact is added instead', t => {
  const markdown = [
    '- Likes trains (as of 2026-10-02)',
    '- Likes dinosaurs (as of 2026-10-02)',
    '- Plays piano (as of 2026-10-02)',
    '- Is 7 (as of 2026-10-02)',
    '',
  ].join('\n');
  const result = reviseFacts(
    markdown,
    'Cosmo',
    ['Moved to Victoria (as of 2026-12-26)'],
    [
      {
        fact: 0,
        adds: false,
        existing: [0, 1, 2].map(observation => ({
          observation,
          effect: 'ends' as const,
          text: 'Gone.',
        })),
      },
    ]
  );
  t.is(result.markdown, markdown);
  t.deepEqual(result.add, ['Moved to Victoria (as of 2026-12-26)']);
});

test('with no judge, a new fact is only added, and an exact repeat counted', t => {
  const result = reviseFacts(
    '- Is 7 (as of 2026-10-02)\n',
    'Cosmo',
    ['Likes trains (as of 2026-12-26)', 'Is 7 (as of 2026-12-26)'],
    null
  );
  t.is(result.markdown, '- Is 7 (as of 2026-12-26, seen 2 times)\n');
  t.deepEqual(result.add, ['Likes trains (as of 2026-12-26)']);
});

test("the judge's answer is read by id; one invalid entry and none of it is used", t => {
  const existing = [
    {
      observation_id: 'O1',
      effect: 'ends',
      text: 'Was 6 (as of 2025-01-01).',
    },
  ];
  const good = { fact_id: 'F1', existing, adds: 'yes' };
  t.deepEqual(parseVerdicts({ facts: [good] }, 1, 1), [
    {
      fact: 0,
      adds: true,
      existing: [{ observation: 0, effect: 'ends', text: 'Was 6' }],
    },
  ]);
  const withEntry = (entry: object) => ({
    ...good,
    existing: [{ observation_id: 'O1', effect: 'changes', text: '', ...entry }],
  });
  for (const value of [
    null,
    { nope: [] },
    { facts: [good, { ...good, fact_id: 'F7' }] },
    { facts: [good, good] },
    { facts: [{ ...good, adds: 'maybe' }] },
    { facts: [withEntry({ observation_id: 'O9' })] },
    { facts: [withEntry({ effect: 'deletes' })] },
    { facts: [withEntry({ effect: 'ends' })] },
    { facts: [{ ...good, existing: [...existing, ...existing] }] },
  ])
    t.is(parseVerdicts(value, 1, 1), null);
});

test('an invalid judgment touches no existing fact', async t => {
  const { apply, writes } = setup(cosmoIsSeven, {
    facts: [
      {
        fact_id: 'F1',
        existing: [
          { observation_id: 'O2', effect: 'ends', text: 'Liked trains.' },
          { observation_id: 'O7', effect: 'changes', text: '' },
        ],
        adds: 'no',
      },
    ],
  });
  await apply(['Prefers buses (as of 2026-12-26, said)']);
  t.is(writes[0], `${cosmoIsSeven}- Prefers buses (as of 2026-12-26, said)\n`);
});

test('a fact with earlier values is never merged away, and a deleted one takes them along', t => {
  const markdown = [
    '- Goes swimming every Saturday at the pool (as of 2026-10-01)',
    '  - earlier: Goes swimming every Sunday (as of 2025-01-01)',
    '- Goes swimming every Saturday at the pool with Mia (as of 2026-10-02)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ].join('\n');
  t.is(consolidateFacts(markdown, 'The user').merged, 0);
  const deleted = applyMemoryOps(
    markdown,
    'The user',
    {
      create: [],
      delete: ['Goes swimming every Saturday at the pool (as of 2026-10-01)'],
    },
    '2026-12-26'
  );
  t.is(deleted.deleted, 1);
  t.deepEqual(deleted.markdown.split('\n'), [
    '- Goes swimming every Saturday at the pool with Mia (as of 2026-10-02)',
    '- Likes trains (as of 2026-10-02)',
    '',
  ]);
});

test('a top-level line that starts "Earlier:" is still a fact', t => {
  t.deepEqual(
    parseFacts('The user', 'Earlier: lived in Toronto').map(f => f.text),
    ['Earlier: lived in Toronto']
  );
});

test('earlier values are not facts, so consolidation never merges into them', t => {
  const markdown = [
    '- Goes swimming every Saturday at the pool (as of 2026-10-01)',
    '  - earlier: Goes swimming every Saturday at the pool with Mia (as of 2025-01-01)',
    '',
  ].join('\n');
  t.is(noteEntries(markdown).length, 1);
  t.is(consolidateFacts(markdown, 'The user').merged, 0);
  t.true(
    judgeContent('The user', [], noteEntries(markdown)).includes(
      '[O1] Goes swimming every Saturday at the pool (stated 2026-10-01)'
    )
  );
});
