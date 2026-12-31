import test from 'ava';

import type { JobDto } from '../../../registry/jobs';
import { checkOutput, outputSchemaProblem } from '../run-output';
import { runStatusAnswer, subtaskJobBody } from '../subtask-runs';

/** The structured answer a run is asked for, and the check it gets. */

const schema = {
  type: 'object',
  required: ['rows'],
  properties: {
    rows: {
      type: 'array',
      maxItems: 2,
      items: {
        type: 'object',
        required: ['name', 'founded'],
        properties: {
          name: { type: 'string' },
          founded: { type: ['integer', 'null'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

const block = (answer: unknown) =>
  `Found one.\n\n\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\`\n`;

const cite = (field: string, url = 'https://acme.test/about') => ({
  field,
  url,
  confidence: 'high',
});

const good = {
  structured: { rows: [{ name: 'Acme', founded: null, tags: ['a', 'b'] }] },
  grounding: [cite('/rows/0/name'), cite('/rows/0/tags')],
  coverage: { checked: true, note: 'All 1 of the registry’s 1.' },
};

test('an answer that matches, with evidence for each value, has no problems', t => {
  const output = checkOutput({ schema }, block(good));
  t.deepEqual(output.problems, []);
  t.deepEqual(output.structured, good.structured);
  t.is(output.grounding.length, 2);
  t.true(output.coverage.checked);
  t.is(output.rest, 'Found one.');
});

test('the schema, missing evidence and excluded rows are each reported', t => {
  const rows = [
    { name: 'Acme', founded: 'long ago' },
    { name: 'Beta', founded: 1999 },
  ];
  const output = checkOutput(
    { schema, exclusion: ['  ACME '] },
    block({
      structured: { rows },
      grounding: [
        cite('/rows/0/name'),
        cite('/rows/0/founded', 'my own knowledge'),
        cite('/rows/1/name', 'javascript:alert(1)'),
        cite('/rows/1/founded'),
      ],
    })
  );
  t.is(output.problems.length, 3);
  t.regex(output.problems[0], /does not match JSON schema.*long ago/);
  t.is(
    output.problems[1],
    'No evidence URL for 2 of 4 fields: /rows/0/founded, /rows/1/name'
  );
  t.is(output.problems[2], '/rows/0/name is on the exclusion list: Acme');
  // Still handed over, for the asker to judge.
  t.deepEqual(output.structured, { rows });
});

test('an excluded page is the same page with another scheme or last slash', t => {
  const output = checkOutput(
    { schema: { type: 'object' }, exclusion: ['https://www.acme.test/'] },
    block({
      structured: { site: 'http://acme.test' },
      grounding: [cite('/site')],
    })
  );
  t.regex(output.problems[0], /^\/site is on the exclusion list/);
});

test('coverage is best-effort unless it says what it was checked against', t => {
  for (const coverage of [
    undefined,
    { checked: true },
    { checked: true, note: ' ' },
    { checked: 'yes', note: '' },
  ]) {
    t.deepEqual(
      checkOutput({ schema }, block({ ...good, coverage })).coverage,
      {
        checked: false,
        note: 'best-effort, not exhaustive',
      }
    );
  }
});

test('no block, broken JSON or no structured object is a problem, not a crash', t => {
  for (const [result, problem] of [
    [null, /no fenced json block/],
    ['I could not find any.', /no fenced json block/],
    ['```json\n{"structured": {', /no fenced json block/],
    ['```json\n{"structured": {\n```', /doesn't parse/],
    [block({ rows: [] }), /no "structured" object/],
  ] as const) {
    const output = checkOutput({ schema }, result);
    t.is(output.structured, null);
    t.is(output.rest, result);
    t.regex(output.problems[0], problem);
  }
});

test('the last json block is the answer; keys are escaped in pointers', t => {
  const output = checkOutput(
    { schema: { type: 'object' } },
    `\`\`\`json\n{"draft": 1}\n\`\`\`\n${block({
      structured: { 'a/b~c': 'x' },
      grounding: [cite('/a~1b~0c')],
    })}`
  );
  t.deepEqual(output.problems, []);
});

test('a schema that would be fetched, is unsound or is no object is refused', t => {
  t.is(outputSchemaProblem(schema), null);
  t.is(
    outputSchemaProblem({
      type: 'object',
      definitions: { n: { type: 'string' } },
      properties: { a: { $ref: '#/definitions/n' } },
    }),
    null
  );
  t.regex(
    outputSchemaProblem({
      type: 'object',
      properties: { a: { anyOf: [{ $ref: 'http://169.254.169.254/x' }] } },
    })!,
    /may not use \$ref/
  );
  t.regex(outputSchemaProblem({ type: 'array' })!, /"type": "object"/);
  t.regex(
    outputSchemaProblem({
      type: 'object',
      properties: { a: { type: 'banana' } },
    })!,
    /can't be used: .*banana/
  );
  t.regex(
    outputSchemaProblem({ type: 'object', description: 'x'.repeat(20_000) })!,
    /over 20000 characters/
  );
});

const input = {
  kind: 'research' as const,
  docId: 'd',
  blockId: 'b',
  task: 'List the vendors',
  noteTitle: 'Vendors',
  instructions: 'EU only.',
};

test('the run is given the schema, what to leave out and the earlier result', t => {
  const body = subtaskJobBody({
    ...input,
    output: { schema, exclusion: ['Acme'] },
    previous: {
      id: 'job-0',
      title: 'First pass',
      status: 'done',
      result: `Beta. ${'x'.repeat(50_000)}`,
    },
  });
  const instructions = String(body.instructions);
  t.regex(instructions, /EU only\.\n\nSTRUCTURED ANSWER/);
  t.regex(instructions, /one fenced json block/);
  // Within what enqueue takes, with the longest instructions allowed.
  t.true(instructions.length + 8000 < 20_000);
  const context = String(body.context);
  t.true(context.includes(JSON.stringify(schema)));
  t.regex(context, /leave these out of the answer\.\n- Acme/);
  t.regex(context, /goes on from run job-0 \("First pass", done\)/);
  t.regex(context, /<previous-result>\nBeta\. x+…\n<\/previous-result>/);
  t.regex(context, /cut at 40000 of 50006 characters/);
});

test('without them, a run is briefed as before', t => {
  const body = subtaskJobBody(input);
  t.true(String(body.instructions).endsWith('EU only.'));
  t.true(String(body.context).endsWith('List the vendors'));
});

const job = (patch: Partial<JobDto>) =>
  ({
    id: 'job-1',
    status: 'done',
    createdAt: 1_795_000_000,
    questions: [],
    log: '',
    payload: { output: { schema } },
    ...patch,
  }) as JobDto;

test('agent_run_status hands over the checked answer once the run has ended', t => {
  // Past the length result is clipped to: the answer is read from all of it.
  const long = `${'y'.repeat(5000)}\n${block(good)}`;
  const answer = runStatusAnswer(job({ result: long }));
  t.deepEqual(answer.output?.structured, good.structured);
  t.deepEqual(answer.output?.problems, []);
  t.false(answer.result?.includes('```'));
  t.regex(answer.next, /matches the schema/);
  t.regex(answer.next, /not opened/);

  const bad = runStatusAnswer(job({ status: 'error', result: null }));
  t.is(bad.output?.structured, null);
  t.regex(bad.next, /previousRunId job-1/);

  t.false('output' in runStatusAnswer(job({ status: 'running' })));
  t.false('output' in runStatusAnswer(job({ payload: null, result: long })));
  t.false(
    'output' in runStatusAnswer(job({ payload: { forkOf: 'x' }, result: long }))
  );
});
