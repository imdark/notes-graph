import { describe, expect, test } from 'vitest';

import {
  buildTimeline,
  groupByDay,
  mentionText,
  statedDate,
  type TimelineLine,
  type TimelineMention,
} from './timeline.utils';

const line = (
  blockId: string,
  text: string,
  earlier: string[] = []
): TimelineLine => ({
  docId: 'cosmo',
  blockId,
  mode: 'page',
  text,
  earlier: earlier.map((value, i) => ({
    blockId: `${blockId}-${i}`,
    text: value,
  })),
});

const mention = (
  blockId: string,
  text: string,
  more: Partial<TimelineMention> = {}
): TimelineMention => ({ ...line(blockId, text), docId: 'other', ...more });

const shown = (lines: TimelineLine[], mentions: TimelineMention[] = []) =>
  buildTimeline(lines, mentions).map(e => `${e.date} ${e.kind}: ${e.text}`);

describe('statedDate', () => {
  test('takes the date, its source and its count off the end of a fact', () => {
    expect(statedDate('Cosmo is 7 (as of 2026-10-02)')).toEqual({
      text: 'Cosmo is 7',
      date: '2026-10-02',
    });
    expect(
      statedDate('Cosmo is 7 (as of 2026-10-02, said, seen 3 times).')
    ).toEqual({ text: 'Cosmo is 7', date: '2026-10-02', seen: 3 });
  });

  test('keeps the text whole when the date is inside it, and takes the last', () => {
    const text = 'Rome as of 2026-01-05, Oslo as of 2026-02-06, by train';
    expect(statedDate(text)).toEqual({ text, date: '2026-02-06' });
  });

  test('a day that does not exist is no date', () => {
    expect(statedDate('Cosmo is 7 (as of 2026-02-31)')).toBeNull();
    expect(statedDate('Cosmo is 7')).toBeNull();
  });
});

describe('buildTimeline', () => {
  test('orders facts, their earlier values and mentions, oldest first', () => {
    const entries = buildTimeline(
      [
        line('school', 'Cosmo started school (as of 2026-09-01)'),
        line('age', 'Cosmo is 7 (as of 2026-10-02, seen 2 times)', [
          'earlier: Cosmo is 6 (as of 2025-09-01)',
          'earlier: Cosmo is 5 (as of 2024-09-01)',
        ]),
        line('plain', 'Likes trains'),
      ],
      [mention('trip', 'Zoo with Cosmo', { journalDate: '2026-05-10' })]
    );
    expect(entries.map(e => [e.date, e.kind, e.text])).toEqual([
      ['2024-09-01', 'earlier', 'Cosmo is 5'],
      ['2025-09-01', 'earlier', 'Cosmo is 6'],
      ['2026-05-10', 'mention', 'Zoo with Cosmo'],
      ['2026-09-01', 'fact', 'Cosmo started school'],
      ['2026-10-02', 'fact', 'Cosmo is 7'],
    ]);
    expect(entries[1]).toMatchObject({
      current: 'Cosmo is 7',
      blockId: 'age-0',
    });
    expect(entries[4].seen).toBe(2);
  });

  test('an earlier value with no date sits just before what replaced it', () => {
    const entries = buildTimeline(
      [
        line('job', 'Works at Acme (as of 2026-03-01)'),
        line('home', 'Lives in Oslo (as of 2026-03-01)', [
          'earlier: Lives in Rome',
        ]),
      ],
      []
    );
    expect(entries.map(e => e.text)).toEqual([
      'Lives in Rome',
      'Works at Acme',
      'Lives in Oslo',
    ]);
    expect(entries[0].before).toBe(true);
  });

  test('dates a mention by what it states, then journal, line and note', () => {
    const noteCreatedAt = new Date(2026, 0, 4, 12).getTime();
    const writtenAt = new Date(2026, 0, 3, 12).toISOString();
    const journalDate = '2026-01-02';
    const all = { noteCreatedAt, writtenAt, journalDate };
    const dated = (more: Partial<TimelineMention>, text = 'Met Cosmo') =>
      buildTimeline([], [mention('m', text, more)]).map(e => [
        e.date,
        e.dateSource,
      ]);
    expect(dated(all, 'Cosmo is 7 (as of 2026-01-01)')).toEqual([
      ['2026-01-01', 'stated'],
    ]);
    expect(dated(all)).toEqual([['2026-01-02', 'journal']]);
    expect(dated({ noteCreatedAt, writtenAt })).toEqual([
      ['2026-01-03', 'written'],
    ]);
    expect(dated({ noteCreatedAt })).toEqual([['2026-01-04', 'note']]);
    expect(dated({})).toEqual([]);
  });

  test('a bare link counts in a journal, not in a note that files others', () => {
    const noteCreatedAt = new Date(2026, 0, 4).getTime();
    expect(shown([], [mention('index', '', { noteCreatedAt })])).toEqual([]);
    expect(
      shown([], [mention('day', '', { journalDate: '2026-01-02' })])
    ).toEqual(['2026-01-02 mention: ']);
  });

  test("leaves out an agent's edit stamp", () => {
    expect(
      shown(
        [],
        [
          mention('stamp', 'Edited via MCP by claude — 2026-10-14 · Cosmo', {
            journalDate: '2026-10-14',
          }),
        ]
      )
    ).toEqual([]);
  });

  test('groups a day once', () => {
    const days = groupByDay(
      buildTimeline(
        [
          line('a', 'One (as of 2026-01-01)'),
          line('b', 'Two (as of 2026-01-02)'),
          line('c', 'Three (as of 2026-01-01)'),
        ],
        []
      )
    );
    expect(days.map(d => [d.date, d.entries.length])).toEqual([
      ['2026-01-01', 2],
      ['2026-01-02', 1],
    ]);
  });
});

describe('mentionText', () => {
  const titles: Record<string, string> = { cosmo: 'Cosmo', zoo: 'City *zoo*' };
  const titleOf = (id: string) => titles[id];
  const link = (id: string, label = 'Old title') =>
    `[${label}](/workspace/ws/${id}?mode=page)`;

  test('names the linked notes, by the titles they have now', () => {
    expect(
      mentionText(
        'Took   to the   (as of 2026-05-01)',
        `Before\n\n- [ ] Took ${link('cosmo')} to the ${link('zoo')} (as of 2026-05-01)\n\n- After\n`,
        titleOf
      )
    ).toBe('Took Cosmo to the City *zoo* (as of 2026-05-01)');
  });

  test('takes a block of several lines, and undoes the markdown', () => {
    expect(
      mentionText(
        'Call   at 5\nabout snake_case and docs',
        `Call ${link('cosmo')} **at 5**\nabout snake\\_case and [docs](https://x.y)\n\nNext\n`,
        titleOf
      )
    ).toBe('Call Cosmo at 5 about snake_case and docs');
  });

  test('leaves out a neighbour that is only a link', () => {
    expect(
      mentionText(
        'Called   after dinner',
        `${link('zoo')}\n\n- Called ${link('cosmo')} after dinner\n`,
        titleOf
      )
    ).toBe('Called Cosmo after dinner');
  });

  test('falls back to the plain text, and is empty for a bare link', () => {
    expect(mentionText('Cut   off', 'nothing alike', titleOf)).toBe('Cut off');
    expect(mentionText(' ', `Before\n\n${link('cosmo')}\n`, titleOf)).toBe('');
  });
});
