#!/usr/bin/env node
// Mutation check on a branch: plant one small defect at a time on the lines it
// changed, in a copy of the checkout, and count how many the tests catch.
//
//   node scripts/mutate.mjs --changed --test "<command>"
//   ... --base <ref>       what the branch is compared with (origin/stage)
//   ... --file <path>      only this changed file (repeatable)
//   ... --max <n>          at most n edits, a seeded sample (300)
//   ... --seed <n>         which sample (1)
//   ... --timeout <s>      seconds per edit (3x the clean run + 5)
//   ... --json <path>      write every edit and its outcome here
//   ... --keep             leave the copy in the temp folder
//
// The test command runs from the copy's root. It must pass on the code as it
// is, or nothing is measured. The last line printed is the score:
//   mutate: killed N of M (...)
// Exits 0 when it measured, 1 when the tests are red on the clean copy, 2 when
// it could not start.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { changedLines, DEFAULTS, measure, report } from './lib/mutate.mjs';

const usage =
  'usage: node scripts/mutate.mjs --changed --test "<command>" [--base <ref>] [--file <path>]... [--max <n>] [--seed <n>] [--timeout <s>] [--json <path>] [--keep]';

const whole = (name, text, fallback, least = 1) => {
  if (text === undefined) return fallback;
  const number = Number(text);
  if (!Number.isInteger(number) || number < least)
    throw new Error(
      `--${name} must be a whole number from ${least}, got "${text}"`
    );
  return number;
};

// A line about every five seconds, and one at the end.
function progress() {
  let said = 0;
  return ({ done, of, alive }) => {
    if (done !== of && Date.now() - said < 5000) return;
    said = Date.now();
    console.error(`  ${done} of ${of} edits run, ${alive} survived`);
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      changed: { type: 'boolean' },
      test: { type: 'string' },
      base: { type: 'string', default: DEFAULTS.base },
      file: { type: 'string', multiple: true, default: [] },
      max: { type: 'string' },
      seed: { type: 'string' },
      timeout: { type: 'string' },
      json: { type: 'string' },
      keep: { type: 'boolean' },
      root: { type: 'string' },
    },
  });
  if (!values.changed || !values.test) throw new Error(usage);
  const root = resolve(values.root ?? process.cwd());
  const { from, changed } = changedLines(root, values.base, values.file);
  console.error(
    `Changed since ${values.base} (${from.slice(0, 9)}): ${changed.size} code file(s).`
  );
  const result = await measure(root, {
    changed,
    test: values.test,
    max: whole('max', values.max, DEFAULTS.max),
    seed: whole('seed', values.seed, DEFAULTS.seed, 0),
    timeoutSec: whole('timeout', values.timeout, null),
    keep: values.keep,
    onProgress: progress(),
  });
  if (result.kept) console.error(`The copy is kept at ${result.kept}`);
  if (result.error) {
    console.error(`mutate: not measured: ${result.error}`);
    return result.reason === 'red' ? 1 : 2;
  }
  if (values.json)
    writeFileSync(
      values.json,
      JSON.stringify({ base: values.base, from, ...result }, null, 2) + '\n'
    );
  console.log(report(result));
  return 0;
}

main().then(
  code => {
    process.exitCode = code;
  },
  error => {
    console.error(`mutate: not measured: ${error.message}`);
    process.exitCode = 2;
  }
);
