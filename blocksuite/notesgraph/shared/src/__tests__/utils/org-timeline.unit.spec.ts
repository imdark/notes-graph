import { describe, expect, test } from 'vitest';

import { isTypedOrgStatus } from '../../utils/org-status.js';
import {
  taskTimeline,
  timelineEdgeForDateColumn,
} from '../../utils/org-timeline.js';

const at = (text: string) => new Date(text).getTime();
const now = at('2026-12-24T15:00:00');
const today = at('2026-12-24T00:00:00');
const created = at('2026-12-10T09:30:00');

describe('taskTimeline', () => {
  test('a task not begun, with no dates, is one day where it was written', () => {
    expect(taskTimeline({ statusText: '[ ]', created }, now)).toEqual({
      start: created,
      end: null,
    });
  });

  test('without its own creation time it takes its note’s', () => {
    expect(
      taskTimeline({ statusText: '[ ]', noteCreated: created }, now).start
    ).toBe(created);
  });

  test('a task under way runs from its start until today', () => {
    const started = at('2026-12-20T10:00:00');
    for (const statusText of ['[-]', 'BLOCKED', 'COMMITTED']) {
      expect(taskTimeline({ statusText, created, started }, now)).toEqual({
        start: started,
        end: today,
      });
    }
  });

  test('a finished task ends when it closed, not at its deadline', () => {
    const closed = at('2026-12-15T12:00:00');
    expect(
      taskTimeline(
        {
          statusText: '[X]',
          created,
          closed,
          deadline: at('2026-12-31T00:00:00'),
        },
        now
      )
    ).toEqual({ start: created, end: closed });
  });

  test('a plan comes before what was logged', () => {
    const scheduled = at('2026-12-28T00:00:00');
    const deadline = at('2027-01-05T00:00:00');
    expect(
      taskTimeline({ statusText: '[ ]', created, scheduled, deadline }, now)
    ).toEqual({ start: scheduled, end: deadline });
  });

  test('closed ahead of its planned start, it starts when it was written', () => {
    const closed = at('2026-12-15T12:00:00');
    const scheduled = at('2026-12-28T00:00:00');
    expect(
      taskTimeline({ statusText: '[X]', created, scheduled, closed }, now)
    ).toEqual({ start: created, end: closed });
  });

  test('due the day it was written, it starts that day', () => {
    const deadline = at('2026-12-10T00:00:00');
    expect(
      taskTimeline({ statusText: '[ ]', created, deadline }, now).start
    ).toBe(created);
  });

  test('a cancelled task does not run on until today', () => {
    expect(
      taskTimeline({ statusText: 'CANCELLED', created }, now).end
    ).toBeNull();
  });

  test('with nothing to go on there is no bar', () => {
    expect(taskTimeline({}, now)).toEqual({ start: null, end: null });
  });
});

test('timeline columns are known by name', () => {
  expect(timelineEdgeForDateColumn('Timeline start')).toBe('start');
  expect(timelineEdgeForDateColumn(' timeline end ')).toBe('end');
  expect(timelineEdgeForDateColumn('Deadline')).toBeNull();
});

test('a capitalised word is a status only if it is a known one', () => {
  expect(isTypedOrgStatus('BLOCKED')).toBe(true);
  expect(isTypedOrgStatus('[-]')).toBe(true);
  expect(isTypedOrgStatus('API')).toBe(false);
});
