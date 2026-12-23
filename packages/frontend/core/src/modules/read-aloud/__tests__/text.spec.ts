import { describe, expect, test } from 'vitest';

import { speakableText } from '../utils/speakable-text';
import { spellOutDates } from '../utils/spell-out-dates';
import { splitSentences } from '../utils/split-sentences';

const split = (text: string) =>
  splitSentences(text).map(({ start, end }) => text.slice(start, end));

describe('splitSentences', () => {
  test('cuts at the end of each sentence', () => {
    expect(split('It rained. Did we go? Yes! We did… Then home.')).toEqual([
      'It rained.',
      'Did we go?',
      'Yes!',
      'We did…',
      'Then home.',
    ]);
  });

  test('gives ranges into the text, without the space around them', () => {
    expect(splitSentences('  One.   Two ')).toEqual([
      { start: 2, end: 6 },
      { start: 9, end: 12 },
    ]);
  });

  test('keeps a closing quote or bracket with its sentence', () => {
    expect(split('He said "stop." Then he left. (Quietly.) Good.')).toEqual([
      'He said "stop."',
      'Then he left.',
      '(Quietly.)',
      'Good.',
    ]);
  });

  test.each([
    'Use a tool, e.g. a hammer, for this.',
    'Dr. Smith met J. Smith at 3.30 on St. James Street.',
    '1. Keep the receipt.',
    'It is due Nov. 19 at noon.',
    'Version 2.0.4 is on notesgraph.com today.',
  ])('does not cut inside "%s"', text => {
    expect(split(text)).toEqual([text]);
  });

  test('a line break ends a sentence', () => {
    expect(split('First line\nsecond line')).toEqual([
      'First line',
      'second line',
    ]);
  });

  test('cuts a long sentence at a clause, losing nothing', () => {
    const clause = 'the quick brown fox jumps over the lazy dog, ';
    const text = `${clause.repeat(12).trim()} at last.`;
    const parts = split(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(220);
    for (const part of parts.slice(0, -1)) expect(part).toMatch(/,$/);
    expect(parts.join(' ')).toBe(text);
  });

  test('cuts a long run without spaces rather than hand it over whole', () => {
    const text = 'x'.repeat(500);
    expect(split(text).join('')).toBe(text);
    expect(split(text)).toHaveLength(3);
  });

  test('nothing for no text', () => {
    expect(split('')).toEqual([]);
    expect(split(' \n ')).toEqual([]);
  });
});

describe('spellOutDates', () => {
  test.each([
    ['Wed, Nov 19 at 3:00 PM', 'Wednesday, November 19 at 3 PM'],
    ['Due 2026-12-23.', 'Due December 23, 2026.'],
    ['Ends in Dec.', 'Ends in December.'],
    ['Jan said the Sun was out', 'Jan said the Sun was out'],
    ['Meet on Sun', 'Meet on Sunday'],
    ['Build 2026-99-99', 'Build 2026-99-99'],
  ])('%s', (written, said) => {
    expect(spellOutDates(written)).toBe(said);
  });
});

describe('speakableText', () => {
  test.each([
    ['See https://example.com/a?b=c.', 'See.'],
    ['Look (www.example.com/x) here', 'Look here'],
    ['Settings → Profile', 'Settings, Profile'],
    ['Done 🎉 today', 'Done today'],
    ['The **bold** `run` step', 'The bold run step'],
    ['snake_case name', 'snake case name'],
    ['A well-known fix', 'A well-known fix'],
  ])('%s', (written, said) => {
    expect(speakableText(written)).toBe(said);
  });

  test.each(['https://example.com', '🎉', '---', '→', ''])(
    'nothing to say in "%s"',
    text => {
      expect(speakableText(text)).toBe('');
    }
  );
});
