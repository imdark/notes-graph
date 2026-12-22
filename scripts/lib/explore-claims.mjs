#!/usr/bin/env node
// Wording that says the app showed nothing after an action, for
// scripts/explore-app.sh. One still can't show that: the answer may come
// after the shot, or somewhere the shot didn't look. So such a claim needs a
// before shot and an after shot (explore-app.sh probe --pair), and without
// them it is unclear.
//
//   node scripts/lib/explore-claims.mjs absence '<text>'   # prints the phrase; exit 0 if the text claims an absence, 1 if not
//   node scripts/lib/explore-claims.mjs report <report.md> # lists absence claims with no pair shot; exit 1 if any
//
// The idea and the kinds of wording come from Opslane's friction/absence.ts
// (AGPL); the patterns here are written afresh, not copied.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const UI = '(?:button|control|link|menu|app|page|screen|view|ui|editor|panel|sidebar|dialog|it)';
const NOT = "(?:did ?n[o']t|does ?n[o']t|never)";

// Each pattern is one way of saying "nothing came back".
const ABSENCE = [
  // nothing happened / changed / appeared / showed up
  /\bnothing (?:happen(?:ed|s)|change[ds]?|appear(?:ed|s)|show(?:ed|s|n)?(?: up)?)\b/i,
  // the click did nothing, had no effect
  /\b(?:did|does|do) nothing\b/i,
  /\b(?:had|has|have) no (?:visible |visual )?effect\b/i,
  // no visible change, no feedback, no spinner
  /\bno (?:visible |visual |on-screen )?(?:change|effect|reaction)\b/i,
  /\bno (?:visible |visual |loading )?(?:feedback|response|indicator|spinner)\b/i,
  /\bwithout (?:any )?(?:visible |visual )?(?:feedback|response|reaction|indicator|change)\b/i,
  /\bshow(?:ed|s)? no (?:feedback|response|reaction|message|toast|change)\b/i,
  // the button didn't respond; unresponsive
  new RegExp(`\\b${UI} ${NOT} (?:respond(?:ed|s)?|react(?:ed|s)?|change[ds]?)\\b`, 'i'),
  /\bunresponsive\b/i,
  // the page stayed the same
  /\b(?:screen|page|view|ui|display|panel|sidebar) (?:stayed|remained|was|looked|is) (?:unchanged|the same)\b/i,
  // no toast or message came up
  /\bno (?:error |success |confirmation |status )?(?:message|toast|banner|notice|notification) (?:appeared|appears|was shown|is shown|showed|came up)\b/i,
];

/** The first absence phrase in the text, or null. */
export function absencePhrase(text) {
  for (const re of ABSENCE) {
    const m = re.exec(text);
    if (m) return m[0];
  }
  return null;
}

// Sections of a report where an absence claim needs no pair: the charters
// state expectations (each probe's observation was checked when it was
// written), and "Not checked" is where unclear claims belong.
const EXEMPT = /^(?:charters|not checked)\b/i;
// Under Product calls, a numbered item proposes a behaviour ("Leave it: no
// change"); it runs to the next bullet, blank line or heading.
const PRODUCT_CALLS = /^product calls\b/i;
const OPTION_START = /^\s*\d+\.\s/;
const OPTION_END = /^\s*(?:[-*]\s|#|$)/;
// A shot of a pair: explore-app.sh names it <run>-pNN-before.png (or -rNN-).
const PAIR_SHOT = /-[pr]\d+-before\.(?:png|jpe?g)/i;

/**
 * The lines of a report that claim an absence with no pair shot named in
 * their section and no "unclear" on the line. Sections run from one heading
 * to the next, at any level; a "###" finding is exempt when its "##" is.
 * @returns {{line: number, section: string, phrase: string, text: string}[]}
 */
export function unpairedClaims(markdown) {
  const sections = [{ level: 0, title: '', lines: [] }];
  let fenced = false;
  markdown.split('\n').forEach((text, i) => {
    if (/^\s*(?:```|~~~)/.test(text)) fenced = !fenced;
    const h = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(text);
    if (h) sections.push({ level: h[1].length, title: h[2].trim(), lines: [] });
    sections.at(-1).lines.push({ n: i + 1, text });
  });

  const out = [];
  let exempt = false;
  let productCalls = false;
  for (const s of sections) {
    if (s.level <= 2) {
      exempt = EXEMPT.test(s.title);
      productCalls = PRODUCT_CALLS.test(s.title);
    }
    if (exempt || EXEMPT.test(s.title)) continue;
    if (s.lines.some(l => PAIR_SHOT.test(l.text))) continue;
    let option = false;
    for (const l of s.lines) {
      if (productCalls && OPTION_START.test(l.text)) option = true;
      else if (OPTION_END.test(l.text)) option = false;
      if (option) continue;
      const phrase = absencePhrase(l.text);
      if (phrase && !/\bunclear\b/i.test(l.text)) {
        out.push({ line: l.n, section: s.title, phrase, text: l.text.trim() });
      }
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'absence') {
    const phrase = absencePhrase(arg ?? '');
    if (phrase) console.log(phrase);
    process.exit(phrase ? 0 : 1);
  } else if (cmd === 'report') {
    const found = unpairedClaims(readFileSync(arg, 'utf8'));
    for (const f of found) {
      console.log(`${arg}:${f.line} (${f.section || 'top'}): "${f.phrase}" claims an absence with no before/after pair: ${f.text}`);
    }
    process.exit(found.length ? 1 : 0);
  } else {
    console.error('usage: explore-claims.mjs absence <text> | report <report.md>');
    process.exit(2);
  }
}
