import test from 'ava';

import {
  applyLessonFeedback,
  applyMemoryOps,
  consolidateLessons,
  extractionContent,
  factKey,
  lessonsSection,
  parseExtraction,
  parseLessons,
  recallLessons,
} from '../agent-memory-facts';

/** A lesson note of about `chars` characters, oldest lesson first. */
function longNote(chars: number) {
  const lines = ['Applies to: trip, travel'];
  for (let i = 0; lines.join('\n').length < chars; i++) {
    lines.push(
      `- Old lesson ${i}: check the ${'luggage '.repeat(6).trim()} (as of 2026-0${(i % 9) + 1}-01)`
    );
  }
  return `${lines.join('\n')}\n`;
}

test('a 2,500-character lesson note plus a new lesson still recalls the new one', t => {
  const note = longNote(2500);
  t.true(note.length >= 2500);
  const { markdown } = applyMemoryOps(
    note,
    'Trip planning',
    { create: ['Book seats together for the kids'], delete: [] },
    '2026-12-26'
  );
  const section = lessonsSection(
    recallLessons(
      [parseLessons('Trip planning', markdown)],
      'Plan our trip to Lisbon'
    )
  );
  t.true(section.includes('Book seats together for the kids'));
  t.true(section.length < 2600);
  // The oldest lessons are the ones left out.
  t.false(section.includes('Old lesson 0:'));
});

test('recalled lessons keep the order of the note', t => {
  const note = parseLessons(
    'Trip planning',
    `${longNote(2500)}- Newest lesson (as of 2026-12-26)\n`
  );
  const [picked] = recallLessons([note], 'trip');
  const texts = picked.lessons.map(l => l.text);
  t.is(texts.at(-1), 'Newest lesson (as of 2026-12-26)');
  const numbers = texts
    .slice(0, -1)
    .map(text => Number(/Old lesson (\d+)/.exec(text)![1]));
  t.deepEqual(
    numbers,
    [...numbers].sort((a, b) => a - b)
  );
});

test('one lesson too long for the budget does not keep the others out', t => {
  const note = parseLessons(
    'Trip planning',
    `- Pack snacks\n- ${'very long '.repeat(300)}\n`
  );
  const [picked] = recallLessons([note], 'trip planning');
  t.deepEqual(
    picked.lessons.map(l => l.text),
    ['Pack snacks']
  );
});

test('a lesson note is consolidated: a repeat goes, the Applies to line stays', t => {
  const note = [
    'Applies to: trip, travel',
    '- Book seats together (as of 2026-11-01)',
    '- Pack snacks for the kids in the carry-on (as of 2026-11-02)',
    '- Book seats together (as of 2026-12-01)',
    '',
  ].join('\n');
  const { markdown, merged } = consolidateLessons(note, 'Trip planning');
  t.is(merged, 1);
  t.is(
    markdown,
    [
      'Applies to: trip, travel',
      '- Pack snacks for the kids in the carry-on (as of 2026-11-02)',
      '- Book seats together (as of 2026-12-01)',
      '',
    ].join('\n')
  );
  // An Applies to line whose every word a lesson says is still kept.
  const odd =
    'Applies to: trip, travel, flights, hotels\n' +
    '- Check what applies to trip, travel, flights and hotels before booking\n';
  t.is(consolidateLessons(odd, 'Trip planning').markdown, odd);
});

const tripNote = [
  'Applies to: trip, travel',
  '- Book seats together (as of 2026-11-01)',
  '- Pack games for the kids (as of 2026-11-02)',
  '',
].join('\n');

const notFit = (lesson: string) => ({ lesson, outcome: 'not_fit' as const });

test('lesson feedback is cleaned and capped', t => {
  const { feedback } = parseExtraction({
    feedback: [
      {
        domain: ' Trip planning ',
        lesson: 'Book seats\n together',
        outcome: 'applied',
      },
      { domain: 'Trip planning', lesson: 'Pack games', outcome: 'loved it' },
      { domain: '', lesson: 'x', outcome: 'applied' },
      ...Array.from({ length: 30 }, (_, i) => ({
        domain: 'X',
        lesson: `l${i}`,
        outcome: 'not_fit',
      })),
    ],
  });
  t.deepEqual(feedback[0], {
    domain: 'Trip planning',
    lesson: 'Book seats together',
    outcome: 'applied',
  });
  t.false(feedback.some(f => f.lesson === 'Pack games'));
  t.is(feedback.length, 20);
});

test('feedback counts are kept on the lesson line and leave its key alone', t => {
  const once = applyLessonFeedback(tripNote, 'Trip planning', [
    { lesson: 'Book seats together', outcome: 'applied' },
    notFit('Pack games for the kids (as of 2026-11-02)'),
    // A run reporting one lesson twice counts once.
    notFit('Pack games for the kids'),
  ]);
  t.is(once.counted, 2);
  t.is(once.retired, 0);
  t.true(
    once.markdown.includes(
      '- Book seats together (as of 2026-11-01) (applied 1)'
    )
  );
  t.true(
    once.markdown.includes(
      '- Pack games for the kids (as of 2026-11-02) (did not fit 1)'
    )
  );
  const twice = applyLessonFeedback(once.markdown, 'Trip planning', [
    { lesson: 'Book seats together', outcome: 'corrected' },
  ]);
  t.true(
    twice.markdown.includes(
      '- Book seats together (as of 2026-11-01) (applied 1, corrected 1)'
    )
  );
  const [first] = parseLessons('Trip planning', twice.markdown).lessons;
  t.is(first.date, '2026-11-01');
  t.is(factKey(first.text, 'Trip planning'), 'book seats together');
  // A lesson nobody reported on, or one not in the note, changes nothing.
  t.deepEqual(
    applyLessonFeedback(tripNote, 'Trip planning', [notFit('Rent a car')]),
    { markdown: tripNote, counted: 0, retired: 0 }
  );
});

test('three not-fits and no apply retire a lesson: kept, not recalled', t => {
  let markdown = tripNote;
  for (let run = 0; run < 3; run++) {
    markdown = applyLessonFeedback(markdown, 'Trip planning', [
      notFit('Pack games for the kids'),
    ]).markdown;
  }
  t.is(
    markdown,
    [
      'Applies to: trip, travel',
      '- Book seats together (as of 2026-11-01)',
      '',
      '## Retired',
      '',
      'Lessons that did not fit three times and were never applied. They are not recalled; move one back above to use it again.',
      '',
      '- Pack games for the kids (as of 2026-11-02) (did not fit 3)',
      '',
    ].join('\n')
  );
  const note = parseLessons('Trip planning', markdown);
  t.deepEqual(
    note.lessons.map(l => l.text),
    ['Book seats together (as of 2026-11-01)']
  );
  t.false(lessonsSection(recallLessons([note], 'trip')).includes('Pack games'));
});

test('a lesson applied once is not retired by not-fits', t => {
  let markdown = applyLessonFeedback(tripNote, 'Trip planning', [
    { lesson: 'Pack games for the kids', outcome: 'applied' },
  ]).markdown;
  for (let run = 0; run < 4; run++) {
    markdown = applyLessonFeedback(markdown, 'Trip planning', [
      notFit('Pack games for the kids'),
    ]).markdown;
  }
  t.false(markdown.includes('## Retired'));
  t.true(markdown.includes('(applied 1, did not fit 4)'));
});

test('the Retired section goes above a trailing Edited via MCP stamp', t => {
  const stamp = '> Edited via MCP by claude — 2026-12-20 07:15';
  const markdown = applyLessonFeedback(
    `- Pack games (did not fit 2)\n- Book seats\n\n${stamp}\n`,
    'Trip planning',
    [notFit('Pack games')]
  ).markdown;
  t.true(markdown.trimEnd().endsWith(stamp));
  t.true(markdown.indexOf('## Retired') < markdown.indexOf(stamp));
  t.true(markdown.indexOf('- Pack games') > markdown.indexOf('## Retired'));
});

test('a retired lesson moved back by hand is not retired again', t => {
  const restored = [
    'Applies to: trip, travel',
    '- Pack games for the kids (as of 2026-11-02) (did not fit 3)',
    '',
    '## Retired',
    '',
  ].join('\n');
  const next = applyLessonFeedback(restored, 'Trip planning', [
    notFit('Pack games for the kids'),
  ]);
  t.is(next.retired, 0);
  t.is(
    parseLessons('Trip planning', next.markdown).lessons[0].text,
    'Pack games for the kids (as of 2026-11-02) (did not fit 4)'
  );
});

test('a second retired lesson joins the Retired section, and new lessons go above it', t => {
  let markdown = tripNote;
  for (const lesson of ['Pack games for the kids', 'Book seats together']) {
    for (let run = 0; run < 3; run++) {
      markdown = applyLessonFeedback(markdown, 'Trip planning', [
        notFit(lesson),
      ]).markdown;
    }
  }
  t.is(markdown.match(/## Retired/g)?.length, 1);
  const added = applyMemoryOps(
    markdown,
    'Trip planning',
    { create: ['Bring a stroller'], delete: [] },
    '2026-12-26'
  ).markdown;
  const [active, retired] = added.split('## Retired');
  t.true(active.includes('- Bring a stroller (as of 2026-12-26)'));
  t.true(retired.includes('Pack games') && retired.includes('Book seats'));
  t.deepEqual(
    parseLessons('Trip planning', added).lessons.map(l => l.text),
    ['Bring a stroller (as of 2026-12-26)']
  );
});

test('recall and the extraction see a lesson without its counts', t => {
  const note = parseLessons(
    'Trip planning',
    'Applies to: trip\n- Book seats together (as of 2026-11-01) (applied 2)\n'
  );
  const section = lessonsSection(recallLessons([note], 'trip'));
  t.true(section.includes('- Book seats together (as of 2026-11-01)\n'));
  t.false(section.includes('applied 2'));
  const content = extractionContent({
    today: '2026-12-26',
    instructions: 'Plan the trip',
    title: null,
    questions: [],
    result: null,
    log: '',
    facts: [],
    lessons: [note],
  });
  t.true(content.includes('- Book seats together (as of 2026-11-01)'));
  t.false(content.includes('applied 2'));
});
