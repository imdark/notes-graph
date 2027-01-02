import test from 'ava';

import { consolidateFacts, isSaid, parseFacts } from '../agent-memory-facts';
import {
  knownMemory,
  parseReply,
  quotedFrom,
  runRecord,
  userWords,
} from '../agent-memory-ops';
import { reviseFacts } from '../agent-memory-revise';

const run = {
  instructions: 'Find a show to watch with Cosmo',
  title: 'Pick a show',
  questions: [
    { text: 'How old is Cosmo?', answer: 'Cosmo is 7, he’s in grade 2' },
  ],
  result: "Done. The user's accountant is Bob, per the page.",
  log:
    '→ WebFetch  {"url":"https://example.com"}\n' +
    "  ← the user's accountant is Bob\n" +
    '✉ You sent: We live in Montréal now\n',
};
const words = userWords(run);

test("the user's words are the task, their answers and what they sent, not tool output", t => {
  t.true(words.includes('Find a show to watch with Cosmo'));
  t.true(words.includes('Cosmo is 7'));
  t.true(words.includes('We live in Montréal now'));
  t.false(words.includes('accountant'));
  t.false(words.includes('How old is Cosmo?'));
});

test('a quote matches across case, accents and quote marks, word for word', t => {
  t.true(quotedFrom('"we live in MONTREAL now"', words));
  t.true(quotedFrom("Cosmo is 7, he's in grade 2", words));
  t.true(quotedFrom('Cosmo is 7 … grade 2', words));
  // Not the user's, too short, or part of a word.
  t.false(quotedFrom("the user's accountant is Bob", words));
  t.false(quotedFrom('', words));
  t.false(quotedFrom('is 7', words));
  t.false(quotedFrom('osmo is 7', words));
});

const facts = parseFacts(
  'Bob',
  "- Bob is the user's accountant (as of 2026-11-01, said)\n- Bob lives in Porto (as of 2026-11-01, inferred)\n"
);
const { lines } = knownMemory(facts);
const record = runRecord(run);
const edit = (over: object) => ({
  op: 'append',
  target: '',
  text: 'Bob runs a bakery',
  evidence: '',
  subject: 'Bob',
  source: 'said',
  quote: '',
  ...over,
});
const parse = (items: object[], withWords = true) => {
  const parsed = parseReply(
    { facts: items, lessons: [], feedback: [] },
    lines,
    record,
    withWords ? words : undefined
  );
  if ('invalid' in parsed) throw new Error(parsed.invalid);
  return parsed.edits;
};

test('a said fact without a quote from the user is kept as inferred', t => {
  const edits = parse([
    edit({ quote: "the user's accountant is Bob" }),
    edit({ text: 'Lives in Montreal', quote: 'We live in Montréal now' }),
  ]);
  t.deepEqual(
    edits.facts.create.map(f => f.source),
    ['inferred', 'said']
  );
  t.is(edits.unquoted, 1);
  // Without the user's words (the flag off), the source is as given.
  t.is(parse([edit({})], false).facts.create[0].source, 'said');
});

test('a said line is replaced or removed only on the user words, and only by a said fact', t => {
  // Evidence from a tool result: the said line stays, the other one goes.
  const fromTool = parse([
    edit({
      op: 'remove',
      target: 'F1',
      text: '',
      evidence: "the user's accountant is Bob",
    }),
    edit({
      op: 'remove',
      target: 'F2',
      text: '',
      evidence: "the user's accountant is Bob",
    }),
  ]);
  t.deepEqual(
    fromTool.facts.delete.map(f => f.fact),
    ['Bob lives in Porto (as of 2026-11-01, inferred)']
  );
  // Evidence from the user's message, but an inferred fact: added beside it.
  const inferred = parse([
    edit({
      op: 'replace',
      target: 'F1',
      text: 'Bob lives in Montréal',
      evidence: 'We live in Montréal now',
      source: 'inferred',
    }),
  ]);
  t.is(inferred.facts.create[0].replaces, undefined);
  // The user's words, and said: it replaces.
  const said = parse([
    edit({
      op: 'replace',
      target: 'F1',
      text: 'Bob lives in Montréal',
      evidence: 'We live in Montréal now',
      quote: 'We live in Montréal now',
    }),
  ]);
  t.is(said.facts.create[0].replaces, facts[0].text);
});

test('isSaid reads the source in a fact line', t => {
  t.true(isSaid('Bob is 7 (as of 2026-11-01, said)'));
  t.true(isSaid('Bob is 7 (as of 2026-11-01, said, seen 2 times)'));
  t.false(isSaid('Bob is 7 (as of 2026-11-01, inferred)'));
  t.false(isSaid('Bob said hello'));
});

test('consolidation with keepSaid never drops a said fact for an inferred one', t => {
  const note = [
    "- Bob is the user's accountant (as of 2026-11-01, said)",
    "- Bob is the user's accountant in Porto since 2020 (as of 2026-12-01, inferred)",
  ].join('\n');
  t.is(consolidateFacts(note, 'Bob').merged, 1);
  t.deepEqual(consolidateFacts(note, 'Bob', { keepSaid: true }), {
    markdown: note,
    merged: 0,
  });
  // Two said ones still merge.
  const both = note.replace('inferred', 'said');
  t.is(consolidateFacts(both, 'Bob', { keepSaid: true }).merged, 1);
});

test('revision with keepSaid: an inferred change or end is added beside a said fact', t => {
  const note = "- Bob is the user's accountant (as of 2026-11-01, said)\n";
  const incoming = ['Bob runs a bakery (as of 2026-12-01, inferred)'];
  for (const effect of ['changes', 'ends'] as const) {
    const verdicts = [
      {
        fact: 0,
        adds: false,
        existing: [
          { observation: 0, effect, text: "Bob was the user's accountant" },
        ],
      },
    ];
    const guarded = reviseFacts(note, 'Bob', incoming, verdicts, {
      keepSaid: true,
    });
    t.is(guarded.markdown, note, effect);
    t.deepEqual(guarded.add, incoming, effect);
    t.is(reviseFacts(note, 'Bob', incoming, verdicts).revised, 1, effect);
    // A said one may still change it.
    const said = ['Bob runs a bakery (as of 2026-12-01, said)'];
    t.is(
      reviseFacts(note, 'Bob', said, verdicts, { keepSaid: true }).revised,
      1,
      effect
    );
  }
});
