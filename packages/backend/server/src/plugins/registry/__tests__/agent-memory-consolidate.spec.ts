import test from 'ava';

import {
  applyMemoryOps,
  consolidateFacts,
  datedFact,
  erodes,
  factKey,
  parseExtraction,
  parseFacts,
} from '../agent-memory-facts';

const today = '2026-11-28';

test('a new fact is dated and says whether the user said it', t => {
  t.is(
    datedFact({ subject: 'Cosmo', fact: 'Cosmo is 7.', source: 'said' }, today),
    'Cosmo is 7 (as of 2026-11-28, said)'
  );
  t.is(
    datedFact({ subject: 'Home', fact: 'Lives in Vancouver' }, today),
    'Lives in Vancouver (as of 2026-11-28)'
  );
  // Already dated: left alone.
  t.is(
    datedFact({ subject: 'Home', fact: 'Moved (as of 2026-01-02)' }, today),
    'Moved (as of 2026-01-02)'
  );
});

test('a dated new fact keeps its day and gains its source; a day to come is today', t => {
  t.is(
    datedFact(
      {
        subject: 'Cosmo',
        fact: 'Cosmo is 6. (as of 2025-09-01)',
        source: 'said',
      },
      today
    ),
    'Cosmo is 6 (as of 2025-09-01, said)'
  );
  // Dated after today, or on no real day, it would outrank every later fact.
  for (const day of ['2027-09-01', '2025-13-45']) {
    t.is(
      datedFact({ subject: 'Cosmo', fact: `Cosmo is 8 (as of ${day})` }, today),
      'Cosmo is 8 (as of 2026-11-28)'
    );
  }
});

test('a tagged date still reads as the date, and keys the same as untagged', t => {
  const [fact] = parseFacts(
    'Cosmo',
    '- Cosmo is 7 (as of 2026-11-28, inferred)'
  );
  t.is(fact.date, '2026-11-28');
  t.is(
    factKey('Cosmo is 7 (as of 2026-11-28, said)'),
    factKey('Cosmo is 7 (as of 2026-10-01)')
  );
});

test('the extraction keeps a said/inferred source and drops anything else', t => {
  const ops = parseExtraction({
    create: [
      { subject: 'Cosmo', fact: 'Is 7', source: 'said' },
      { subject: 'Cosmo', fact: 'Likes trains', source: 'guessed' },
    ],
    delete: [],
    lessons: [],
  });
  t.is(ops.create[0].source, 'said');
  t.false('source' in ops.create[1]);
});

test('applying a tagged fact writes the tag and skips a repeat of it', t => {
  const fact = datedFact(
    { subject: 'Cosmo', fact: 'Likes trains', source: 'said' },
    today
  );
  const once = applyMemoryOps(
    '- Cosmo is 7 (as of 2026-10-02)\n',
    'Cosmo',
    { create: [fact], delete: [] },
    today
  );
  t.is(
    once.markdown,
    '- Cosmo is 7 (as of 2026-10-02)\n- Likes trains (as of 2026-11-28, said)\n'
  );
  const again = applyMemoryOps(
    once.markdown,
    'Cosmo',
    { create: ['Likes trains'], delete: [] },
    today
  );
  t.is(again.created, 0);
});

test('deleting two more than are created, or over half the note, is erosion', t => {
  // A correction: one out, one in.
  t.false(erodes(10, 1, 1));
  t.false(erodes(10, 0, 3));
  t.false(erodes(10, 1, 0));
  t.true(erodes(10, 2, 0));
  t.true(erodes(10, 4, 2));
  // Half of a small note.
  t.true(erodes(3, 2, 2));
  t.false(erodes(4, 2, 2));
});

test('the same fact under two dates is merged, keeping the newer', t => {
  const note = [
    '# Cosmo',
    '',
    "- Cosmo is the user's son (as of 2026-01-01)",
    '- Likes dinosaurs (as of 2026-03-01)',
    "- Cosmo is the user's son (as of 2026-10-02, said)",
    '',
    '> Edited via MCP by claude — 2026-10-02',
  ].join('\n');
  const { markdown, merged } = consolidateFacts(note, 'Cosmo');
  t.is(merged, 1);
  t.deepEqual(markdown.split('\n'), [
    '# Cosmo',
    '',
    '- Likes dinosaurs (as of 2026-03-01)',
    "- Cosmo is the user's son (as of 2026-10-02, said)",
    '',
    '> Edited via MCP by claude — 2026-10-02',
  ]);
});

test('a shorter fact a longer one says in full is merged into it', t => {
  const note = [
    "- Cosmo is the user's son (as of 2026-01-01)",
    "- Cosmo is the user's son, 7 years old (as of 2026-10-02)",
    '- Mia goes to Lord Byng school on weekdays (as of 2026-09-01)',
    '- Mia goes to Lord Byng school on weekdays by bus (as of 2026-09-03)',
    '- Likes trains',
    '- Likes trains a lot? No: trains bore him now',
  ].join('\n');
  const { markdown, merged } = consolidateFacts(note, 'Cosmo');
  t.is(merged, 3);
  t.deepEqual(markdown.split('\n'), [
    "- Cosmo is the user's son, 7 years old (as of 2026-10-02)",
    '- Mia goes to Lord Byng school on weekdays by bus (as of 2026-09-03)',
    '- Likes trains a lot? No: trains bore him now',
  ]);
});

test('short facts are not merged on shared words, and distinct facts stay', t => {
  const note = [
    '- Eats fish',
    '- Eats no fish now',
    '- Plays piano on Tuesdays',
    '- Plays chess on Tuesdays',
  ].join('\n');
  t.deepEqual(consolidateFacts(note, 'The user'), {
    markdown: note,
    merged: 0,
  });
});

test('a pass that would merge away over half by overlap merges nothing', t => {
  const note = [
    '- Goes swimming every Saturday morning at the community pool',
    '- Goes swimming every Saturday morning at the community pool with Mia',
    '- Swimming every Saturday morning community pool',
  ].join('\n');
  // Two of three would go on word overlap alone: refused.
  t.is(consolidateFacts(note, 'The user').merged, 0);
});
