import { CronTime } from 'cron';

/**
 * What starts an automation. A schedule (cron or interval) books its next
 * run in `nextRunAt`; an event, a webhook or a click starts one directly;
 * text added to a note starts one once it has settled (text-triggers.ts).
 */
export type Trigger =
  /** `tz` is an IANA zone; UTC without one. */
  | { type: 'cron'; expr: string; tz?: string }
  | { type: 'interval'; minutes: number }
  | { type: 'event'; event: AutomationEvent; filter?: EventFilter }
  | { type: 'webhook' }
  | { type: 'manual' }
  /**
   * Wraps agent runs: 'prestart' runs before a matching run may start and
   * can stop it or rewrite its instructions; 'end' runs once it has ended
   * and can fail it or set its tasks' statuses. See hooks.ts.
   */
  | { type: 'hook'; hook: AgentHook; filter?: HookFilter }
  | TextTrigger
  | TaskTrigger;

/**
 * A task added to one note: a block with a checkbox (or a to-do status) that
 * says something and was not there before. The run starts once the task has
 * gone `settleSeconds` (DEFAULT_TASK_SETTLE_SECONDS without one) with its
 * words unchanged and is still to do, so one being typed is left until it is
 * finished. One task starts one run, ever.
 */
export interface TaskTrigger {
  type: 'task';
  docId: string;
  settleSeconds?: number;
}

/** Longer than a text match's: a person pauses while writing a task. */
export const DEFAULT_TASK_SETTLE_SECONDS = 30;

/**
 * Text added to a note that matches `pattern`, a JavaScript regular
 * expression (with `flags` from i, m, s, u). In any note of the workspace,
 * or with `docId` in that one. The run starts once the match has been in
 * the note for `settleSeconds` (DEFAULT_SETTLE_SECONDS without one) and is
 * still there: typing passes by, and so does a link pasted and taken out
 * again. One match starts one run per note, ever.
 */
export interface TextTrigger {
  type: 'text';
  pattern: string;
  flags?: string;
  docId?: string;
  settleSeconds?: number;
}

export const DEFAULT_SETTLE_SECONDS = 3;
export const MIN_SETTLE_SECONDS = 1;
/** Longest a match may be made to wait: the wait does not outlive a restart. */
export const MAX_SETTLE_SECONDS = 60 * 60;
export const MAX_PATTERN_CHARS = 500;

export const AGENT_HOOKS = ['prestart', 'end'] as const;
export type AgentHook = (typeof AGENT_HOOKS)[number];

/** Which agent runs a hook wraps: every field given must match. */
export interface HookFilter {
  agentId?: string;
  deviceKey?: string;
}

/** Workspace events an automation can start on. */
export const AUTOMATION_EVENTS = [
  'job.finished',
  'run.started',
  'run.failed',
  'monitor.reading',
  'doc.updated',
] as const;
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

/**
 * Narrows an event trigger: every field given must equal the event's own.
 * `doc.updated` needs a docId, or every keystroke in the workspace would
 * start a run.
 */
export interface EventFilter {
  agentId?: string;
  deviceKey?: string;
  monitorId?: string;
  docId?: string;
  status?: string;
}

/** A schedule never fires more often than this. */
export const MIN_INTERVAL_MINUTES = 1;
/** Most triggers one automation may have. */
const MAX_TRIGGERS = 10;
const FILTER_KEYS: (keyof EventFilter)[] = [
  'agentId',
  'deviceKey',
  'monitorId',
  'docId',
  'status',
];

export class TriggerError extends Error {}

/** Check a person's triggers; throws a TriggerError saying what is wrong. */
export function parseTriggers(raw: unknown): Trigger[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new TriggerError('triggers must be a list');
  if (raw.length > MAX_TRIGGERS) {
    throw new TriggerError(`at most ${MAX_TRIGGERS} triggers`);
  }
  return raw.map(parseTrigger);
}

function parseTrigger(raw: unknown): Trigger {
  const t = (raw ?? {}) as Record<string, unknown>;
  switch (t.type) {
    case 'cron': {
      const expr = String(t.expr ?? '').trim();
      const tz = t.tz ? String(t.tz) : undefined;
      try {
        new CronTime(expr, tz);
      } catch (err) {
        throw new TriggerError(`bad cron "${expr}": ${(err as Error).message}`);
      }
      if (cronFiresEverySecond(expr)) {
        throw new TriggerError('a cron trigger fires at most once a minute');
      }
      return tz ? { type: 'cron', expr, tz } : { type: 'cron', expr };
    }
    case 'interval': {
      const minutes = Number(t.minutes);
      if (!Number.isFinite(minutes) || minutes < MIN_INTERVAL_MINUTES) {
        throw new TriggerError(
          `an interval is at least ${MIN_INTERVAL_MINUTES} minute`
        );
      }
      return { type: 'interval', minutes: Math.round(minutes) };
    }
    case 'event': {
      const event = String(t.event ?? '') as AutomationEvent;
      if (!AUTOMATION_EVENTS.includes(event)) {
        throw new TriggerError(
          `event must be one of ${AUTOMATION_EVENTS.join(', ')}`
        );
      }
      const rawFilter = (t.filter ?? {}) as Record<string, unknown>;
      const filter: EventFilter = {};
      for (const key of FILTER_KEYS) {
        if (rawFilter[key] != null && rawFilter[key] !== '') {
          filter[key] = String(rawFilter[key]);
        }
      }
      if (event === 'doc.updated' && !filter.docId) {
        throw new TriggerError('a doc.updated trigger needs a docId');
      }
      return Object.keys(filter).length
        ? { type: 'event', event, filter }
        : { type: 'event', event };
    }
    case 'hook': {
      const hook = String(t.hook ?? '') as AgentHook;
      if (!AGENT_HOOKS.includes(hook)) {
        throw new TriggerError(`hook must be one of ${AGENT_HOOKS.join(', ')}`);
      }
      const rawFilter = (t.filter ?? {}) as Record<string, unknown>;
      const filter: HookFilter = {};
      for (const key of ['agentId', 'deviceKey'] as const) {
        if (rawFilter[key] != null && rawFilter[key] !== '') {
          filter[key] = String(rawFilter[key]);
        }
      }
      return Object.keys(filter).length
        ? { type: 'hook', hook, filter }
        : { type: 'hook', hook };
    }
    case 'text': {
      const pattern = String(t.pattern ?? '');
      if (!pattern.trim()) {
        throw new TriggerError('a text trigger needs an expression to match');
      }
      if (pattern.length > MAX_PATTERN_CHARS) {
        throw new TriggerError(
          `an expression is at most ${MAX_PATTERN_CHARS} characters`
        );
      }
      const flags = Array.from(new Set(String(t.flags ?? ''))).join('');
      if (!/^[imsu]*$/.test(flags)) {
        throw new TriggerError('flags may be any of i, m, s and u');
      }
      let matchesNothing: boolean;
      try {
        matchesNothing = new RegExp(pattern, flags).test('');
      } catch (err) {
        throw new TriggerError(
          `bad expression "${pattern}": ${(err as Error).message}`
        );
      }
      if (matchesNothing) {
        throw new TriggerError(
          'the expression matches empty text, so it would match every note'
        );
      }
      const trigger: TextTrigger = { type: 'text', pattern };
      if (flags) trigger.flags = flags;
      if (t.docId != null && t.docId !== '') trigger.docId = String(t.docId);
      const seconds = parseSettleSeconds(t.settleSeconds);
      if (seconds !== undefined) trigger.settleSeconds = seconds;
      return trigger;
    }
    case 'task': {
      const docId = String(t.docId ?? '').trim();
      if (!docId) {
        throw new TriggerError('a task trigger needs the docId of its note');
      }
      const trigger: TaskTrigger = { type: 'task', docId };
      const seconds = parseSettleSeconds(t.settleSeconds);
      if (seconds !== undefined) trigger.settleSeconds = seconds;
      return trigger;
    }
    case 'webhook':
      return { type: 'webhook' };
    case 'manual':
      return { type: 'manual' };
    default:
      throw new TriggerError(
        'trigger type must be cron, interval, event, hook, text, task, webhook or manual'
      );
  }
}

/** A trigger's wait, in whole seconds; undefined when it names none. */
function parseSettleSeconds(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined;
  const seconds = Number(raw);
  if (
    !Number.isFinite(seconds) ||
    seconds < MIN_SETTLE_SECONDS ||
    seconds > MAX_SETTLE_SECONDS
  ) {
    throw new TriggerError(
      `the wait is from ${MIN_SETTLE_SECONDS} to ${MAX_SETTLE_SECONDS} seconds`
    );
  }
  return Math.round(seconds);
}

/** A six-field cron whose seconds field isn't a single number. */
function cronFiresEverySecond(expr: string) {
  const fields = expr.split(/\s+/);
  return fields.length === 6 && !/^\d+$/.test(fields[0]);
}

/** When the earliest schedule fires next after `from`; null with none. */
export function nextRunAt(triggers: Trigger[], from: Date): Date | null {
  let next: Date | null = null;
  for (const trigger of triggers) {
    let at: Date | null = null;
    if (trigger.type === 'cron') {
      // The zone goes to both calls: without it here, the server's own zone
      // decides when the cron fires.
      const tz = trigger.tz ?? 'UTC';
      at = new CronTime(trigger.expr, tz).getNextDateFrom(from, tz).toJSDate();
    } else if (trigger.type === 'interval') {
      at = new Date(from.getTime() + trigger.minutes * 60_000);
    }
    if (at && (!next || at < next)) next = at;
  }
  return next;
}

/** Which of these triggers, if any, an event starts. */
export function matchingTrigger(
  triggers: Trigger[],
  event: AutomationEvent,
  fields: EventFilter
): Extract<Trigger, { type: 'event' }> | null {
  for (const trigger of triggers) {
    if (trigger.type !== 'event' || trigger.event !== event) continue;
    const filter = trigger.filter ?? {};
    if (FILTER_KEYS.every(key => !filter[key] || filter[key] === fields[key])) {
      return trigger;
    }
  }
  return null;
}

export const hasTrigger = (triggers: Trigger[], type: Trigger['type']) =>
  triggers.some(trigger => trigger.type === type);

/** Whether these triggers wrap an agent run on `hook` with these fields. */
export function hooksRun(
  triggers: Trigger[],
  hook: AgentHook,
  fields: { agentId: string; deviceKey: string }
): boolean {
  return triggers.some(
    trigger =>
      trigger.type === 'hook' &&
      trigger.hook === hook &&
      (!trigger.filter?.agentId || trigger.filter.agentId === fields.agentId) &&
      (!trigger.filter?.deviceKey ||
        trigger.filter.deviceKey === fields.deviceKey)
  );
}
