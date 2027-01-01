import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test, { type ExecutionContext } from 'ava';

import { profileFor } from '../agent-profiles';
import { FAN_OUT_LIMITS, FAN_OUT_SCRIPT, FAN_OUT_TOOLS } from '../fan-out';

const SCHEMA = {
  type: 'object',
  required: ['license', 'stars'],
  properties: {
    license: { type: 'string', enum: ['MIT', 'Apache-2.0'] },
    stars: { type: ['integer', 'null'], minimum: 0 },
    languages: { type: 'array', items: { type: 'string' }, maxItems: 3 },
    founded: { type: 'string', pattern: '^[0-9]{4}$' },
  },
};

const PLAN = {
  plan: 'databases',
  items: ['Qdrant', 'Milvus', "O'Reilly | Co"],
  prompt: 'Find the license of {item}. A hit is the LICENSE file of {item}.',
  schema: SCHEMA,
};

const proof = (field: string, confidence = 'high') => ({
  field,
  url: 'https://example.com/a',
  confidence,
});

const GOOD = {
  structured: { license: 'MIT', stars: 12 },
  grounding: [proof('/license'), proof('/stars')],
};

/** Calls the tools as the runner does: `sh -c`, {job_dir} filled in, params as $ARG_*. */
function setUp(t: ExecutionContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fan-out-'));
  t.teardown(() => rmSync(dir, { recursive: true, force: true }));
  const call = (name: string, params: Record<string, unknown>) => {
    const tool = FAN_OUT_TOOLS.find(tool => tool.name === name)!;
    const env: Record<string, string | undefined> = {
      PATH: process.env.PATH,
      HOME: dir,
      LANG: 'C',
    };
    for (const [param, value] of Object.entries(params)) {
      t.truthy(tool.params?.[param], `${name} has the param ${param}`);
      env[`ARG_${param.toUpperCase()}`] =
        typeof value === 'string' ? value : JSON.stringify(value);
    }
    return new Promise<{ code: number | null; output: string }>(resolve => {
      const child = spawn('sh', ['-c', tool.run.replaceAll('{job_dir}', dir)], {
        cwd: dir,
        env: env as NodeJS.ProcessEnv,
      });
      let output = '';
      child.stdout.on('data', chunk => (output += chunk));
      child.stderr.on('data', chunk => (output += chunk));
      child.on('close', code => resolve({ code, output }));
    });
  };
  return {
    at: (...path: string[]) => join(dir, 'fan-out', 'databases', ...path),
    plan: (over: Record<string, unknown> = {}) =>
      call('plan_fan_out', { ...PLAN, ...over }),
    submit: (item: string, params: Record<string, unknown>) =>
      call('submit_answer', { plan: 'databases', item, ...params }),
    check: () => call('check_fan_out', { plan: 'databases' }),
  };
}

test('the script survives the shell quotes and the runner placeholders', t => {
  t.false(FAN_OUT_SCRIPT.includes("'"));
  t.notRegex(
    FAN_OUT_SCRIPT,
    /\{(job_id|job_short|job_dir|prompt_file|branch|repo|base_branch|cache)\}/
  );
});

test('a plan writes one prompt per item, each with the schema and how to submit', async t => {
  const { at, plan } = setUp(t);
  const { code, output } = await plan();
  t.is(code, 0, output);
  t.deepEqual(readdirSync(at('prompts')), ['001.md', '002.md', '003.md']);
  const prompts = ['001.md', '002.md', '003.md'].map(name =>
    readFileSync(at('prompts', name), 'utf8')
  );
  PLAN.items.forEach((item, i) => {
    t.true(
      prompts[i].startsWith(
        `Find the license of ${item}. A hit is the LICENSE file of ${item}.`
      )
    );
    t.true(prompts[i].includes(JSON.stringify(SCHEMA, null, 2).slice(0, 30)));
    t.regex(prompts[i], /mcp__automation__submit_answer/);
    t.regex(prompts[i], /no_hit, briefly saying what you tried/);
    // The same prompt but for the item.
    t.is(
      prompts[i].replaceAll(item, '<item>'),
      prompts[0].replaceAll(PLAN.items[0], '<item>')
    );
  });
  t.true(
    output.includes(`Read ${at('prompts', 'NNN.md')} and do what it says.`)
  );
  t.regex(output, /^002 Milvus$/m);
});

test('a plan that could not be checked is refused, with every problem', async t => {
  const { at, plan } = setUp(t);
  const refused = async (over: Record<string, unknown>, ...says: RegExp[]) => {
    const { code, output } = await plan(over);
    t.is(code, 1, output);
    for (const said of says) t.regex(output, said);
    t.false(existsSync(at('plan.json')));
  };
  await refused(
    { items: ['Qdrant', ' qdrant '], prompt: 'Find its license.' },
    /listed twice: qdrant/,
    /no \{item\} in it/
  );
  await refused({ items: '["Qdrant"' }, /items is not valid JSON/);
  await refused({ items: [] }, /JSON list of names/);
  await refused(
    {
      items: Array.from(
        { length: FAN_OUT_LIMITS.items + 1 },
        (_, i) => `i${i}`
      ),
    },
    /101 items, over the 100/
  );
  await refused({ plan: '../outside' }, /plan must be a short name/);
  await refused({ schema: { type: 'array' } }, /type object at the top/);
  await refused(
    {
      schema: {
        type: 'object',
        required: ['gone'],
        properties: {
          site: { type: 'string', format: 'uri' },
          year: { type: 'strnig' },
          code: { type: 'string', pattern: '(' },
          tags: { type: 'array' },
        },
      },
    },
    /properties\.site uses format, which is not checked/,
    /unknown type: "strnig"/,
    /code\.pattern cannot be used/,
    /tags is an array with no items/,
    /required names gone/
  );
});

test('a plan with answers is not replaced', async t => {
  const { plan, submit } = setUp(t);
  await plan();
  t.is((await plan({ items: ['Qdrant'] })).code, 0);
  t.is((await submit('Qdrant', { answer: GOOD })).code, 0);
  const again = await plan();
  t.is(again.code, 1);
  t.regex(again.output, /already has answers/);
});

test('an answer is refused until it fits the schema and has its evidence', async t => {
  const { at, plan, submit } = setUp(t);
  await plan();
  const refused = async (answer: unknown, ...says: RegExp[]) => {
    const { code, output } = await submit('Qdrant', { answer });
    t.is(code, 1, output);
    for (const said of says) t.regex(output, said);
    t.false(existsSync(at('answers')));
  };
  // All the problems at once.
  await refused(
    {
      structured: {
        license: 'GPL',
        stars: -1,
        languages: ['a', 'b', 'c', 4],
        founded: 'last year',
        licence: 'MIT',
      },
      grounding: [
        proof('/license'),
        proof('/nowhere'),
        { field: '/stars', url: 'file:///etc/passwd', confidence: 'high' },
        proof('/founded', 'certain'),
      ],
    },
    /\/license must be one of/,
    /\/stars is under 0/,
    /\/languages has more than 3/,
    /\/languages\/3 must be string, not 4/,
    /\/founded does not match/,
    /\/licence is not a field of the schema/,
    /grounding 1 points at \/nowhere/,
    /grounding 2 needs the http\(s\) url/,
    /grounding 3 needs a confidence/,
    /\/languages\/0 has no evidence URL/
  );
  await refused(
    { ...GOOD, structured: { license: 'MIT' } },
    /\/stars is missing/
  );
  await refused(
    { ...GOOD, structured: { license: 'MIT', stars: true } },
    /\/stars must be integer or null, not true/
  );
  await refused({ ...GOOD, grounding: [proof('/license')] }, /\/stars has no/);
  await refused('{"structured": {"license": "MIT", "stars": NaN}}', /NaN/);
  await refused('{"structured": {"license": "MIT", "stars": 1e999}}', /1e999/);
  await refused('['.repeat(50_000), /Not saved/);
  await refused(GOOD.structured, /a structured object in it/);

  // A list's own pointer carries its plain values; null needs no evidence.
  const { code, output } = await submit('qdrant', {
    answer: {
      structured: { license: 'MIT', stars: null, languages: ['Rust', 'C'] },
      grounding: [proof('/license'), proof('/languages')],
    },
  });
  t.is(code, 0, output);
  t.deepEqual(readdirSync(at('answers')), ['001.json']);
});

test('a helper must name its own item, and give an answer or a no_hit', async t => {
  const { at, plan, submit } = setUp(t);
  t.regex((await submit('Qdrant', { answer: GOOD })).output, /no plan/);
  await plan();
  t.regex(
    (await submit('Pinecone', { answer: GOOD })).output,
    /"Pinecone" is not an item of the plan/
  );
  for (const params of [{}, { answer: GOOD, no_hit: 'the docs' }]) {
    const { code, output } = await submit('Qdrant', params);
    t.is(code, 1);
    t.regex(output, /either answer or no_hit/);
  }
  t.false(existsSync(at('answers')));
});

test('the report holds only checked rows, and fails until every item is in', async t => {
  const { at, plan, submit, check } = setUp(t);
  await plan();
  await submit('Qdrant', { answer: GOOD });
  await submit('Milvus', { no_hit: 'the repo and\nthe docs' });
  // Written by hand, past submit_answer.
  writeFileSync(
    at('answers', '003.json'),
    JSON.stringify({ structured: { license: 'GPL', stars: 1 }, grounding: [] })
  );
  const invalid = await check();
  t.is(invalid.code, 1);
  t.regex(invalid.output, /1 rows checked, 1 NO HIT, 0 missing, 1 invalid/);
  t.regex(invalid.output, /003 O'Reilly \| Co: \/license must be one of/);
  t.false(readFileSync(at('report.md'), 'utf8').includes('| GPL |'));

  rmSync(at('answers', '003.json'));
  const missing = await check();
  t.is(missing.code, 1);
  t.regex(missing.output, /Not complete[^]*003 O'Reilly/);

  await submit("O'Reilly | Co", {
    answer: {
      structured: { license: 'Apache-2.0', stars: 3 },
      grounding: [proof('/license'), proof('/stars', 'low')],
    },
  });
  const done = await check();
  t.is(done.code, 0, done.output);
  t.regex(done.output, /3 items: 2 rows checked, 1 NO HIT, 0 missing/);
  const report = readFileSync(at('report.md'), 'utf8');
  t.true(
    report.includes(
      '| Item | license | stars | languages | founded | Sources |\n' +
        '| --- | --- | --- | --- | --- | --- |\n' +
        '| Qdrant | MIT | 12 |  |  | https://example.com/a |\n' +
        "| O'Reilly \\| Co | Apache-2.0 | 3 |  |  | https://example.com/a |"
    ),
    report
  );
  t.regex(report, /- Milvus: NO HIT\. the repo and the docs/);
  t.regex(report, /## Low confidence\n\n- O'Reilly \| Co: \/stars/);
  const rows = JSON.parse(readFileSync(at('rows.json'), 'utf8'));
  t.deepEqual(rows[0], { item: 'Qdrant', ...GOOD });
});

test('the longest plan fits in what the runner returns of a tool', async t => {
  const { plan } = setUp(t);
  const { code, output } = await plan({
    items: Array.from({ length: FAN_OUT_LIMITS.items }, (_, i) =>
      `${i} `.padEnd(FAN_OUT_LIMITS.itemChars, 'x')
    ),
  });
  t.is(code, 0, output);
  t.true(output.length < 20_000);
});

test('a research run is told to fan out with the tools, not by hand', t => {
  const prompt = profileFor('research')!.systemPrompt.replace(/\s+/g, ' ');
  t.regex(prompt, /plan_fan_out .*check_fan_out\. .*submit_answer, /);
  t.regex(prompt, /Never write or change a helper's prompt by hand/);
  t.regex(prompt, /only rows from its report/);
});
