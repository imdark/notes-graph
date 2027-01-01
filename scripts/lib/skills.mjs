import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const ROUTER = 'troubleshoot';
const CHILD = /-triage$/;
const REPORT_END = ['Ruled out', 'Confidence', 'Next step'];

const withoutCode = text => text.replace(/^```[\s\S]*?^```/gm, '');

/** Relative link targets in the prose of a skill, without their #anchors. */
const linksOf = text =>
  [...withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)]
    .map(match => match[1].split('#')[0])
    .filter(target => target && !/^[a-z]+:/i.test(target));

/** The labels of the report block: the `Label:   value` lines of a fence. */
const reportLabels = text =>
  [...text.matchAll(/^```.*\n([\s\S]*?)^```/gm)]
    .map(match =>
      [...match[1].matchAll(/^([A-Z][a-z ]+):\s/gm)].map(line => line[1])
    )
    .find(labels => labels.length) ?? [];

/** What is wrong with the skills in `dir`, one line each. */
export function skillProblems(dir) {
  const skills = new Map();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name, 'SKILL.md');
    if (entry.isDirectory() && existsSync(file))
      skills.set(entry.name, readFileSync(file, 'utf8'));
  }

  const problems = [];
  for (const [name, text] of skills) {
    for (const link of linksOf(text)) {
      if (!existsSync(join(dirname(join(dir, name, 'SKILL.md')), link)))
        problems.push(`${name}: links to ${link}, which is not there`);
    }
  }

  const router = skills.get(ROUTER);
  if (!router) return [...problems, `${ROUTER}: the router skill is missing`];

  const labels = reportLabels(router);
  if (labels.slice(-3).join() !== REPORT_END.join())
    problems.push(`${ROUTER}: the report must end ${REPORT_END.join(', ')}`);

  const routed = linksOf(router);
  for (const [name, text] of skills) {
    if (!CHILD.test(name)) continue;
    if (!routed.includes(`../${name}/SKILL.md`))
      problems.push(`${name}: has no row in ${ROUTER}`);
    const opening = text.split(/^## /m)[0];
    if (!linksOf(opening).includes(`../${ROUTER}/SKILL.md`))
      problems.push(`${name}: must link to ${ROUTER} before its first section`);
    const repeated = labels.filter(label =>
      new RegExp(`^[-*\\s]*${label}:`, 'm').test(text.replaceAll('**', ''))
    );
    if (repeated.length)
      problems.push(
        `${name}: repeats the report of ${ROUTER} (${repeated.join(', ')})`
      );
  }
  return problems;
}
