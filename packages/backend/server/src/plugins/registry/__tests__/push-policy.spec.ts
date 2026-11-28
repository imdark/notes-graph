import test from 'ava';

import {
  decide,
  digestDue,
  digestText,
  inQuietHours,
  type SentPush,
  type Severity,
} from '../push-policy';

// A fixed UTC-8 zone, so the test doesn't move with daylight-time rules.
const zone = 'Etc/GMT+8';
const at = (local: string) => {
  const [h, m] = local.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, 28, h + 8, m));
};
const quiet = { quietHours: { start: '23:00', end: '07:00', timeZone: zone } };
const notice = (storyKey: string, severity: Severity = 'medium') => ({
  kind: 'notice' as const,
  storyKey,
  severity,
});
const sent = (
  storyKey: string,
  when: Date,
  own = true,
  severity = 'medium'
): SentPush => ({
  storyKey,
  severity,
  at: when,
  own,
});

test('quiet hours wrap past midnight in the user’s zone', t => {
  t.true(inQuietHours(quiet.quietHours, at('23:30')));
  t.true(inQuietHours(quiet.quietHours, at('03:00')));
  t.false(inQuietHours(quiet.quietHours, at('07:00')));
  t.false(inQuietHours(quiet.quietHours, at('12:00')));
  t.false(inQuietHours(null, at('03:00')));
  t.false(
    inQuietHours({ start: '09:00', end: '09:00', timeZone: zone }, at('09:00'))
  );
  t.true(
    inQuietHours({ start: '12:00', end: '13:00', timeZone: zone }, at('12:30'))
  );
});

test('with no policy set, everything new goes out', t => {
  t.deepEqual(decide(notice('run:1'), {}, [], at('03:00')), {
    action: 'send',
  });
});

test('a question goes out in quiet hours and past the limit', t => {
  const busy = [sent('run:1', at('10:00')), sent('run:2', at('10:05'))];
  t.deepEqual(
    decide(
      { kind: 'decision', storyKey: 'q', severity: 'low' },
      { ...quiet, dailyLimit: 1 },
      busy,
      at('03:00')
    ),
    { action: 'send' }
  );
});

test('quiet hours hold a notice; a critical one still goes', t => {
  t.deepEqual(decide(notice('run:1'), quiet, [], at('03:00')), {
    action: 'hold',
    why: 'quiet',
  });
  t.deepEqual(
    decide(notice('agent:mac:disk', 'critical'), quiet, [], at('03:00')),
    { action: 'send' }
  );
});

test('past the daily limit, notices wait; held ones do not count', t => {
  const policy = { dailyLimit: 2 };
  const two = [sent('run:1', at('09:00')), sent('run:2', at('10:00'))];
  t.deepEqual(decide(notice('run:3'), policy, two, at('11:00')), {
    action: 'hold',
    why: 'limit',
  });
  const oneAndHeld = [
    sent('run:1', at('09:00')),
    sent('run:2', at('10:00'), false),
  ];
  t.deepEqual(decide(notice('run:3'), policy, oneAndHeld, at('11:00')), {
    action: 'send',
  });
});

test('the same story within 72 hours is dropped unless it got worse', t => {
  const before = [sent('agent:mac:disk', at('09:00'), true, 'high')];
  t.deepEqual(
    decide(notice('agent:mac:disk', 'high'), {}, before, at('12:00')),
    {
      action: 'drop',
      why: 'repeat',
    }
  );
  t.deepEqual(
    decide(notice('agent:mac:disk', 'critical'), {}, before, at('12:00')),
    { action: 'send' }
  );
  const old = [
    sent('agent:mac:disk', new Date(at('12:00').getTime() - 73 * 3_600_000)),
  ];
  t.deepEqual(decide(notice('agent:mac:disk'), {}, old, at('12:00')), {
    action: 'send',
  });
});

test('a story already waiting for the digest is not held twice', t => {
  const held = [sent('monitor:m1:42', at('01:00'), false)];
  t.deepEqual(decide(notice('monitor:m1:42'), quiet, held, at('02:00')), {
    action: 'drop',
    why: 'repeat',
  });
});

test('the digest waits for the quiet hours to end and for room in the limit', t => {
  t.false(digestDue(quiet, [], at('03:00')));
  t.true(digestDue(quiet, [], at('07:05')));
  const full = [sent('run:1', at('06:00'))];
  t.false(digestDue({ ...quiet, dailyLimit: 1 }, full, at('07:05')));
});

test('the digest lists the newest first and says how many it left out', t => {
  t.is(digestText(['a', 'b']), '• b\n• a');
  const long = Array.from({ length: 50 }, (_, i) => `story number ${i}`);
  const text = digestText(long, 100);
  t.true(text.startsWith('• story number 49'));
  t.regex(text, /… and \d+ more$/);
  t.true(text.length <= 120);
});
