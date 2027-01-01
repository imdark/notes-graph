import test from 'ava';

import { checkRuleQuotes, NOT_A_RULE, quotesRules } from '../rule-quotes';

/** The "Agent rules" lines a run's answer quotes, checked against the note. */

const RULES = [
  '## Learned',
  '* Open a file with the **Read** tool before you Edit it, even if you saw it through `cat`.',
  '* If a tool fails with "HTTP Error 429", don\'t send the same call again. Wait a minute.',
  '* Keep it short.',
  '* Tag a task \\#personal or \\#work.',
].join('\n');

const kept = (t: any, line: string) => t.is(checkRuleQuotes(line, RULES), line);
const relabelled = (t: any, before: string, rest: string) =>
  t.is(
    checkRuleQuotes(`${before}Agent rule:${rest}`, RULES),
    `${before}${NOT_A_RULE}${rest}`
  );

test('a rule quoted word for word is kept, whole or in part', t => {
  kept(t, 'Agent rule: "Open a file with the Read tool before you Edit it"');
  kept(t, 'Agent rule: "Wait a minute."');
  kept(t, 'Agent rule: Open a file with the Read tool before you Edit it');
});

test('a made-up or reworded rule becomes an opinion, its words kept', t => {
  relabelled(t, '', ' "Always write tests before code."');
  relabelled(t, '', ' "Read a file with the Read tool before you Edit it"');
  relabelled(t, '', ' "open a file with the read tool before you edit it"');
});

test('markdown, escapes and curly quotes do not count as other words', t => {
  kept(t, '  - **Agent rule:** "Open a file with the `Read` tool before"');
  kept(t, '> Agent rule: “don’t send the same call again”');
  kept(t, 'Agent rule: "Tag a task #personal or #work."');
  relabelled(t, '  - **', '** "Always write tests before code."');
});

test('a rule that holds quote marks can be quoted, with a remark after it', t => {
  kept(t, 'Agent rule: "If a tool fails with "HTTP Error 429", don\'t send"');
  kept(t, 'Agent rule: "Wait a minute." (the "Learned" list)');
});

test('a quote too short to tell, or joined from two rules, is not a rule', t => {
  relabelled(t, '', ' "Keep it"');
  relabelled(t, '', ' "Wait a minute. Keep it short."');
  relabelled(t, '', '');
});

test('after other words on the line, only a quoted rule is checked', t => {
  relabelled(t, '1. No test. ', ' "Always write tests before code."');
  kept(t, '1. No Read first. Agent rule: "Open a file with the Read tool"');
  kept(t, 'I followed every agent rule: nothing to add.');
});

test('each line is judged on its own and the rest is untouched', t => {
  const answer = [
    'Two findings.',
    'Agent rule: "Wait a minute."',
    'Agent rule: "Never use tabs in code."',
    'OPINION: shorter names.',
  ].join('\n');
  t.is(
    checkRuleQuotes(answer, RULES),
    answer.replace('Agent rule: "Never', `${NOT_A_RULE} "Never`)
  );
  t.true(quotesRules(answer));
  t.false(quotesRules('OPINION: shorter names.'));
});
