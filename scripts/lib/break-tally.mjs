#!/usr/bin/env node
// Counts guarantees for a break-notes-graph run: "held N of M" per guarantee
// and attack, from the rows scripts/break-app.sh check writes to the run's
// guarantees.tsv (time, attack, attempt, guarantee, result, evidence).
//
//   node scripts/lib/break-tally.mjs .verify/breaks/<run>/guarantees.tsv
//
// Only held and broke count as attempts. "unexercised" and "could-not-run"
// rows are listed apart: an attempt that never reached the guarantee is not
// evidence it holds. The last row for the same attack, attempt and guarantee
// wins, so a check re-recorded after fixing the harness replaces the old one.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const RESULTS = ['held', 'broke', 'unexercised', 'could-not-run'];

export function parseRows(text) {
  const rows = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [time, attack, attempt, guarantee, result, ...rest] = line.split('\t');
    if (!RESULTS.includes(result)) throw new Error(`unknown result ${JSON.stringify(result)} in: ${line}`);
    rows.set(`${attack}\t${attempt}\t${guarantee}`, { time, attack, attempt, guarantee, result, evidence: rest.join('\t') });
  }
  return [...rows.values()];
}

export function tally(rows) {
  const attacks = [...new Set(rows.map(r => r.attack))];
  const guarantees = [...new Set(rows.map(r => r.guarantee))];
  const cell = (g, a) => {
    const mine = rows.filter(r => r.guarantee === g && (a === undefined || r.attack === a));
    const counted = mine.filter(r => r.result === 'held' || r.result === 'broke');
    return {
      held: counted.filter(r => r.result === 'held').length,
      of: counted.length,
      notRun: mine.length - counted.length,
    };
  };
  const notExercised = guarantees.filter(g => cell(g).of === 0);
  return { attacks, guarantees, cell, notExercised };
}

const show = ({ held, of, notRun }) =>
  (of ? `held ${held} of ${of}` : 'not exercised') + (notRun ? ` (+${notRun} not run)` : '');

export function render(rows) {
  if (!rows.length) return 'No guarantee checks recorded yet.\n';
  const { attacks, guarantees, cell, notExercised } = tally(rows);
  const out = [
    `| guarantee | ${attacks.join(' | ')} | all |`,
    `| --- | ${attacks.map(() => '---').join(' | ')} | --- |`,
  ];
  for (const g of guarantees) {
    out.push(`| ${g} | ${attacks.map(a => show(cell(g, a))).join(' | ')} | ${show(cell(g))} |`);
  }
  const broke = rows.filter(r => r.result === 'broke');
  if (broke.length) {
    out.push('', 'Broke:');
    for (const r of broke) out.push(`- ${r.guarantee}, attack ${r.attack} attempt ${r.attempt}: ${r.evidence}`);
  }
  if (notExercised.length) out.push('', `Not exercised by any attempt: ${notExercised.join(', ')}`);
  return out.join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: break-tally.mjs <guarantees.tsv>');
    process.exit(2);
  }
  try {
    process.stdout.write(render(parseRows(readFileSync(file, 'utf8'))));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
