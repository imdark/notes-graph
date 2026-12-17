import { describe, expect, test } from 'vitest';

import {
  ago,
  describeTrigger,
  newTrigger,
  showOutput,
  triggerProblem,
} from './describe';

describe('describeTrigger', () => {
  test('hooks say when they run and for whom', () => {
    const agent = (id: string) => (id === 'a1' ? 'Coder' : undefined);
    expect(describeTrigger({ type: 'hook', hook: 'end' }, { agent })).toBe(
      'After any agent ends'
    );
    expect(
      describeTrigger(
        {
          type: 'hook',
          hook: 'prestart',
          filter: { agentId: 'a1', deviceKey: 'mac' },
        },
        { agent }
      )
    ).toBe('Before Coder starts on mac');
    expect(
      describeTrigger({
        type: 'hook',
        hook: 'end',
        filter: { agentId: 'gone' },
      })
    ).toBe('After one agent ends');
  });

  test('schedules read as people say them', () => {
    expect(describeTrigger({ type: 'interval', minutes: 15 })).toBe(
      'Every 15 min'
    );
    expect(describeTrigger({ type: 'interval', minutes: 60 })).toBe(
      'Every hour'
    );
    expect(describeTrigger({ type: 'interval', minutes: 180 })).toBe(
      'Every 3 hours'
    );
    expect(describeTrigger({ type: 'cron', expr: '0 9 * * 1' })).toBe(
      'Cron 0 9 * * 1 (UTC)'
    );
    expect(describeTrigger({ type: 'event', event: 'monitor.reading' })).toBe(
      'When a monitor takes a reading'
    );
  });
});

describe('triggerProblem', () => {
  test('flags what the server would refuse', () => {
    expect(triggerProblem({ type: 'cron', expr: '0 9 *' })).toMatch(/five/);
    expect(triggerProblem({ type: 'interval', minutes: 0 })).toMatch(
      /1 minute/
    );
    expect(triggerProblem({ type: 'event', event: 'doc.updated' })).toMatch(
      /note/
    );
    expect(triggerProblem(newTrigger('cron'))).toBeNull();
    expect(triggerProblem(newTrigger('hook'))).toBeNull();
  });
});

test('ago and showOutput', () => {
  expect(ago(1000, 1000_000 + 30_000)).toBe('just now');
  expect(ago(0, 7200_000)).toBe('2h ago');
  expect(showOutput({ a: 1 })).toBe('{\n  "a": 1\n}');
  expect(showOutput('text')).toBe('text');
  expect(showOutput(null)).toBe('');
});

describe('text triggers', () => {
  test('say what is matched, where, and after how long', () => {
    expect(describeTrigger({ type: 'text', pattern: 'youtu\\.be' })).toBe(
      'When /youtu\\.be/ is added to a note (after 3 s)'
    );
    expect(
      describeTrigger({
        type: 'text',
        pattern: 'todo',
        flags: 'i',
        docId: 'd1',
        settleSeconds: 180,
      })
    ).toBe('When /todo/i is added to one note (after 3 min)');
  });

  test('a new one has no expression yet, which is its problem', () => {
    expect(newTrigger('text')).toEqual({ type: 'text', pattern: '' });
    expect(triggerProblem(newTrigger('text'))).toBe(
      'Write the expression to match.'
    );
  });

  test('what the server would refuse is said in the editor', () => {
    expect(triggerProblem({ type: 'text', pattern: '(' })).toMatch(
      /^Not a regular expression/
    );
    expect(triggerProblem({ type: 'text', pattern: 'a*' })).toMatch(
      /matches empty text/
    );
    expect(
      triggerProblem({ type: 'text', pattern: 'a', settleSeconds: 0 })
    ).toMatch(/^The wait is from 1 to 3600 seconds/);
    expect(
      triggerProblem({ type: 'text', pattern: 'a', settleSeconds: 180 })
    ).toBeNull();
  });
});

describe('task triggers', () => {
  test('say the note is one note, and after how long', () => {
    expect(describeTrigger({ type: 'task', docId: 'd1' })).toBe(
      'When a task is added to one note (after 30 s)'
    );
    expect(
      describeTrigger({ type: 'task', docId: 'd1', settleSeconds: 120 })
    ).toBe('When a task is added to one note (after 2 min)');
  });

  test('a new one has no note yet, which is its problem', () => {
    expect(newTrigger('task')).toEqual({ type: 'task', docId: '' });
    expect(triggerProblem(newTrigger('task'))).toBe('Pick the note to watch.');
    expect(triggerProblem({ type: 'task', docId: 'd1' })).toBeNull();
    expect(
      triggerProblem({ type: 'task', docId: 'd1', settleSeconds: 0 })
    ).toMatch(/^The wait is from 1 to 3600 seconds/);
  });
});
