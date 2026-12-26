import test from 'ava';

import {
  applyMemoryOps,
  consolidateLessons,
  lessonsSection,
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
