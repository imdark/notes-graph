/**
 * Which phone pushes go out now, which wait, and which are repeats.
 *
 * Every path used to push on its own: questions, finished runs, monitor
 * alerts. Now each push but a question goes through one policy:
 *
 *   - a question (or permission ask) always goes out: a run is waiting;
 *   - the same story pushed in the last 72 hours stays quiet unless it got
 *     more severe (a machine alert going from warn to critical);
 *   - a critical push goes out whatever the hour or count;
 *   - during the user's quiet hours, the rest wait;
 *   - past the user's daily limit, the rest wait.
 *
 * What waits goes out later as one digest push (AgentPushService.sendDigests).
 * Quiet hours and the limit are off until the user sets them in
 * Settings > Notifications. Adapted from LifeOS's VIGIL router
 * (danielmiessler/LifeOS LIFEOS/VIGIL/Route.ts, Policy.ts, TOOLS/QuietHours.ts).
 */
import type { PushPolicy } from '../../models/user-settings';

export const REPEAT_WINDOW_MS = 72 * 3_600_000;
export const DAY_MS = 24 * 3_600_000;

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
const rank = (severity: string) => SEVERITIES.indexOf(severity as Severity);

export interface PushEvent {
  /** 'decision': a run waits on the user. 'notice': everything else. */
  kind: 'decision' | 'notice';
  /** What the push is about; a second push about the same story is a repeat. */
  storyKey: string;
  severity: Severity;
}

/** A push that went out or waits to, for counting and for the repeat rule. */
export interface SentPush {
  storyKey: string;
  severity: string;
  at: Date;
  /**
   * A push of its own on the phone. Held pushes, and those that went out
   * inside a digest, aren't: the digest is the one push that counts.
   */
  own: boolean;
}

export type Verdict =
  | { action: 'send' }
  | { action: 'hold'; why: 'quiet' | 'limit' }
  | { action: 'drop'; why: 'repeat' };

/** Minutes past local midnight at `at` in `timeZone`; null for a zone Intl doesn't know. */
export function localMinutes(timeZone: string, at: Date): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
    const hour = Number(parts.find(p => p.type === 'hour')?.value);
    const minute = Number(parts.find(p => p.type === 'minute')?.value);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return hour * 60 + minute;
  } catch {
    return null;
  }
}

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Whether `at` falls in the quiet hours; a window can wrap past midnight. */
export function inQuietHours(
  quiet: PushPolicy['quietHours'],
  at: Date
): boolean {
  if (!quiet) return false;
  const now = localMinutes(quiet.timeZone, at);
  if (now === null) return false;
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** How many pushes went out in the 24 hours before `now`. */
export const sentToday = (sent: SentPush[], now: Date) =>
  sent.filter(push => push.own && now.getTime() - push.at.getTime() < DAY_MS)
    .length;

/** Whether the daily limit is used up. */
export const overLimit = (policy: PushPolicy, sent: SentPush[], now: Date) =>
  !!policy.dailyLimit && sentToday(sent, now) >= policy.dailyLimit;

/**
 * What to do with one push, given the user's policy and the pushes (other
 * than questions) sent or held for them in the last 72 hours. A story
 * already waiting for the digest is a repeat too, so it is listed once.
 */
export function decide(
  event: PushEvent,
  policy: PushPolicy,
  sent: SentPush[],
  now: Date
): Verdict {
  if (event.kind === 'decision') return { action: 'send' };
  const repeat = sent.some(
    push =>
      push.storyKey === event.storyKey &&
      now.getTime() - push.at.getTime() < REPEAT_WINDOW_MS &&
      rank(push.severity) >= rank(event.severity)
  );
  if (repeat) return { action: 'drop', why: 'repeat' };
  if (event.severity === 'critical') return { action: 'send' };
  if (inQuietHours(policy.quietHours, now)) {
    return { action: 'hold', why: 'quiet' };
  }
  if (overLimit(policy, sent, now)) return { action: 'hold', why: 'limit' };
  return { action: 'send' };
}

/**
 * Whether held pushes may go out now, as one digest: outside the quiet
 * hours, and once the last 24 hours have room for one more push.
 */
export const digestDue = (policy: PushPolicy, sent: SentPush[], now: Date) =>
  !inQuietHours(policy.quietHours, now) && !overLimit(policy, sent, now);

/** The digest's text: what waited, newest first, clipped to fit a push. */
export function digestText(titles: string[], max = 600): string {
  const lines = [...titles].reverse().map(title => `• ${title}`);
  let text = '';
  for (const [i, line] of lines.entries()) {
    const next = text ? `${text}\n${line}` : line;
    if (next.length > max) {
      return `${text}\n… and ${lines.length - i} more`;
    }
    text = next;
  }
  return text;
}
