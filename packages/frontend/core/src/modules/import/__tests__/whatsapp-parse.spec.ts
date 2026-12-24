import { describe, expect, test } from 'vitest';

import {
  inferDaysFirst,
  looksLikeWhatsAppChat,
  parseWhatsAppChat,
  splitAttachments,
} from '../whatsapp/parse';

// Synthetic chats, not real ones. U+200E is written out where WhatsApp puts it.
const LRM = '‎';

const ANDROID = [
  '31/12/25, 21:41 - Messages and calls are end-to-end encrypted. Only people in this chat can read them.',
  '31/12/25, 21:41 - Alex: Happy new year’s eve!',
  '31/12/25, 21:42 - Sam: Same to you',
  'see you tomorrow',
  '',
  'bring snacks',
  '01/01/26, 09:05 - Alex: IMG-20260101-WA0001.jpg (file attached)',
  'Fireworks',
  '01/01/26, 09:06 - Sam: <Media omitted>',
  '01/01/26, 09:07 - Alex changed the subject from "Trip" to "Trip: day 2"',
].join('\n');

const IOS = [
  `${LRM}[31/12/25, 21:41:05] Family: ${LRM}Messages and calls are end-to-end encrypted.`,
  '[31/12/25, 21:41:30] Alex: Hello',
  'there',
  `${LRM}[31/12/25, 21:42:00] Sam: ${LRM}<attached: 00000042-PHOTO-2025-12-31-21-42-00.jpg>`,
  `[1/1/26, 9:05:00${' '}AM] ‪+1 555 010 0000‬: ok`,
].join('\r\n');

const US_ANDROID = [
  '12/31/25, 9:41 PM - Alex: hi',
  '12/31/25, 11:59 PM - Sam: almost',
  '1/1/26, 12:01 AM - Alex: Happy new year',
].join('\n');

describe('parseWhatsAppChat', () => {
  test('reads an Android export: system lines, multi-line messages, attachments', () => {
    const chat = parseWhatsAppChat(ANDROID);

    expect(chat.format).toBe('android');
    expect(chat.daysFirst).toBe(true);
    expect(chat.messages).toHaveLength(6);

    const [system, first, multi, photo, omitted, subject] = chat.messages;
    expect(system.author).toBeNull();
    expect(system.date).toBe('2025-12-31');
    expect(first).toMatchObject({
      author: 'Alex',
      time: '21:41',
      stamp: '31/12/25 21:41',
      parts: [{ type: 'text', text: 'Happy new year’s eve!' }],
    });
    expect(multi.parts).toEqual([
      { type: 'text', text: 'Same to you\nsee you tomorrow\n\nbring snacks' },
    ]);
    expect(photo.date).toBe('2026-01-01');
    expect(photo.parts).toEqual([
      {
        type: 'attachment',
        fileName: 'IMG-20260101-WA0001.jpg',
        marker: 'IMG-20260101-WA0001.jpg (file attached)',
      },
      { type: 'text', text: 'Fireworks' },
    ]);
    expect(omitted.parts).toEqual([{ type: 'text', text: '<Media omitted>' }]);
    // ": " inside a quoted subject doesn't make a sender
    expect(subject.author).toBeNull();
    expect(subject.parts[0]).toMatchObject({
      text: 'Alex changed the subject from "Trip" to "Trip: day 2"',
    });
  });

  test('reads an iOS export: brackets, seconds, direction marks, 12h times', () => {
    const chat = parseWhatsAppChat(IOS);

    expect(chat.format).toBe('ios');
    expect(chat.messages).toHaveLength(4);
    const [notice, hello, photo, number] = chat.messages;
    expect(notice.author).toBe('Family');
    expect(notice.parts).toEqual([
      { type: 'text', text: 'Messages and calls are end-to-end encrypted.' },
    ]);
    expect(hello).toMatchObject({
      stamp: '31/12/25 21:41:30',
      time: '21:41:30',
      parts: [{ type: 'text', text: 'Hello\nthere' }],
    });
    expect(photo.parts).toEqual([
      {
        type: 'attachment',
        fileName: '00000042-PHOTO-2025-12-31-21-42-00.jpg',
        marker: '<attached: 00000042-PHOTO-2025-12-31-21-42-00.jpg>',
      },
    ]);
    expect(number).toMatchObject({
      author: '+1 555 010 0000',
      date: '2026-01-01',
      time: '9:05:00 AM',
      stamp: '1/1/26 09:05:00',
    });
  });

  test('reads month-first dates and 12h times (US phones)', () => {
    const chat = parseWhatsAppChat(US_ANDROID);

    expect(chat.daysFirst).toBe(false);
    expect(chat.messages.map(m => [m.date, m.time, m.stamp])).toEqual([
      ['2025-12-31', '9:41 PM', '12/31/25 21:41'],
      ['2025-12-31', '11:59 PM', '12/31/25 23:59'],
      ['2026-01-01', '12:01 AM', '1/1/26 00:01'],
    ]);
  });

  test('takes the same file as day-first or month-first when told to', () => {
    const text = '05/06/26, 10:00 - Alex: hi';
    expect(parseWhatsAppChat(text, { daysFirst: true }).messages[0].date).toBe(
      '2026-06-05'
    );
    expect(
      parseWhatsAppChat(text, { daysFirst: false }).messages[0].date
    ).toBe('2026-05-06');
    // one ambiguous date: the fallback decides
    expect(
      parseWhatsAppChat(text, { fallbackDaysFirst: false }).daysFirst
    ).toBe(false);
    expect(parseWhatsAppChat(text, { fallbackDaysFirst: true }).daysFirst).toBe(
      true
    );
  });

  test('reads year-first dates', () => {
    const chat = parseWhatsAppChat('2026-01-02, 10:00 - Alex: hi');
    expect(chat.messages[0].date).toBe('2026-01-02');
  });

  test('recognises a marker in another language when the zip has the file', () => {
    const line = '01/01/26, 09:05 - Alex: IMG-20260101-WA0001.jpg (Datei angehängt)';
    expect(parseWhatsAppChat(line).messages[0].parts[0].type).toBe('text');
    expect(
      parseWhatsAppChat(line, {
        mediaNames: new Set(['IMG-20260101-WA0001.jpg']),
      }).messages[0].parts[0]
    ).toMatchObject({ type: 'attachment', fileName: 'IMG-20260101-WA0001.jpg' });
  });
});

describe('inferDaysFirst', () => {
  test('a number over 12 settles it', () => {
    expect(inferDaysFirst([[13, 1, 26]])).toBe(true);
    expect(inferDaysFirst([[1, 13, 26]])).toBe(false);
  });

  test('the day goes down at a month end, the month never does', () => {
    // 10 Jan → 2 Feb, day first
    expect(
      inferDaysFirst([
        [10, 1, 26],
        [2, 2, 26],
      ])
    ).toBe(true);
    // Jan 10 → Feb 2, month first
    expect(
      inferDaysFirst([
        [1, 10, 26],
        [2, 2, 26],
      ])
    ).toBe(false);
  });

  test('the number that changes more often is the day', () => {
    expect(
      inferDaysFirst([
        [3, 1, 26],
        [4, 1, 26],
        [5, 1, 26],
      ])
    ).toBe(true);
  });

  test('gives up on a single ambiguous date', () => {
    expect(inferDaysFirst([[5, 6, 26]])).toBeNull();
  });
});

describe('splitAttachments', () => {
  test('keeps text before and after an inline iOS marker', () => {
    expect(splitAttachments('look <attached: a.jpg> nice')).toEqual([
      { type: 'text', text: 'look' },
      { type: 'attachment', fileName: 'a.jpg', marker: '<attached: a.jpg>' },
      { type: 'text', text: 'nice' },
    ]);
  });

  test('leaves a bracketed aside that is no attachment as text', () => {
    expect(splitAttachments('I read it on example.com (great site)')).toEqual([
      { type: 'text', text: 'I read it on example.com (great site)' },
    ]);
  });
});

describe('looksLikeWhatsAppChat', () => {
  test('knows an export from other text', () => {
    expect(looksLikeWhatsAppChat(ANDROID)).toBe(true);
    expect(looksLikeWhatsAppChat(IOS)).toBe(true);
    expect(looksLikeWhatsAppChat(`﻿\n${US_ANDROID}`)).toBe(true);
    expect(looksLikeWhatsAppChat('Shopping list\n- milk')).toBe(false);
    expect(
      looksLikeWhatsAppChat('2025-12-31 21:41:05 INFO server started')
    ).toBe(false);
  });
});
