import { Input, notify, Switch } from '@notesgraph/component';
import {
  SettingRow,
  SettingWrapper,
} from '@notesgraph/component/setting-components';
import { FetchService } from '@notesgraph/core/modules/cloud';
import { useService } from '@notesgraph/infra';
import { useCallback, useEffect, useState } from 'react';

import * as styles from './style.css';

const PATH = '/api/registry/push-policy';

export interface PushPolicy {
  quietHours?: { start: string; end: string; timeZone: string } | null;
  dailyLimit?: number | null;
  /** Pushes about `wf ai` sessions; each is on unless false. */
  agentSessions?: { needsInput?: boolean; done?: boolean } | null;
}

/** The browser's zone, which quiet hours are read in. */
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The limit as typed: a whole number from 0 to 1000, or null when it isn't one. */
export function parseLimit(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= 1000 ? value : null;
}

/** The server's message for a failed request, or its status. */
async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    return (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {
    return text.slice(0, 200) || `HTTP ${res.status}`;
  }
}

type Load =
  | { state: 'loading' }
  | { state: 'absent' }
  | { state: 'error'; message: string }
  | { state: 'ready'; policy: PushPolicy };

/**
 * When phone pushes other than questions may go out: quiet hours and a
 * daily limit. What is held arrives later as one push. Hidden on a server
 * with no agent registry, which sends no pushes.
 */
export const PhoneNotificationSettings = () => {
  const fetchService = useService(FetchService);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [saving, setSaving] = useState(false);
  const [limitText, setLimitText] = useState('');

  useEffect(() => {
    let live = true;
    fetchService
      .fetchRaw(PATH, { cache: 'no-store' })
      .then(async res => {
        if (!live) return;
        if (res.status === 404) return setLoad({ state: 'absent' });
        if (!res.ok) {
          return setLoad({ state: 'error', message: await errorText(res) });
        }
        const policy = ((await res.json()) as { policy?: PushPolicy }).policy;
        setLoad({ state: 'ready', policy: policy ?? {} });
        setLimitText(String(policy?.dailyLimit ?? 0));
      })
      .catch((err: unknown) => {
        if (live) setLoad({ state: 'error', message: String(err) });
      });
    return () => {
      live = false;
    };
  }, [fetchService]);

  const save = useCallback(
    async (next: PushPolicy) => {
      setSaving(true);
      try {
        const res = await fetchService.fetchRaw(PATH, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ policy: next }),
        });
        if (!res.ok) throw new Error(await errorText(res));
        const body = (await res.json()) as { policy: PushPolicy };
        setLoad({ state: 'ready', policy: body.policy });
      } catch (err) {
        notify.error({
          title: `Couldn't save: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        setSaving(false);
      }
    },
    [fetchService]
  );

  if (load.state === 'absent') return null;

  const policy = load.state === 'ready' ? load.policy : {};
  const quiet = policy.quietHours ?? null;
  const disabled = load.state !== 'ready' || saving;

  const setQuiet = (on: boolean) => {
    save({
      ...policy,
      quietHours: on
        ? { start: '22:00', end: '07:00', timeZone: localZone() }
        : null,
    }).catch(console.error);
  };

  const setQuietTime = (field: 'start' | 'end', value: string) => {
    if (!quiet || !/^\d\d:\d\d$/.test(value) || quiet[field] === value) return;
    save({
      ...policy,
      quietHours: { ...quiet, [field]: value, timeZone: localZone() },
    }).catch(console.error);
  };

  const sessions = policy.agentSessions ?? {};
  const setSessions = (field: 'needsInput' | 'done', on: boolean) => {
    save({
      ...policy,
      agentSessions: { ...sessions, [field]: on },
    }).catch(console.error);
  };

  const saveLimit = () => {
    const value = parseLimit(limitText);
    if (value === null) {
      notify.error({
        title: 'The daily limit is a whole number from 0 to 1000.',
      });
      setLimitText(String(policy.dailyLimit ?? 0));
      return;
    }
    if (value === (policy.dailyLimit ?? 0)) return;
    save({ ...policy, dailyLimit: value }).catch(console.error);
  };

  return (
    <SettingWrapper title="Phone notifications">
      {load.state === 'error' && (
        <div className={styles.errorMessage}>
          Couldn&apos;t load your phone notification settings: {load.message}
        </div>
      )}
      <SettingRow
        name="Quiet hours"
        desc={
          quiet
            ? `Pushes wait until ${quiet.end}, then arrive together as one. Questions from agent runs and critical machine alerts still come straight through. Times are in ${quiet.timeZone}.`
            : 'Hold pushes overnight and get them as one when the quiet hours end. Questions from agent runs still come straight through.'
        }
      >
        <Switch
          data-testid="notification-quiet-hours-trigger"
          checked={!!quiet}
          disabled={disabled}
          onChange={setQuiet}
        />
      </SettingRow>
      {quiet && (
        <SettingRow name="Quiet from" desc="Start and end, in 24-hour time.">
          <div className={styles.timeRange}>
            <Input
              type="time"
              aria-label="Quiet hours start"
              value={quiet.start}
              disabled={disabled}
              onChange={value => setQuietTime('start', value)}
            />
            <span>until</span>
            <Input
              type="time"
              aria-label="Quiet hours end"
              value={quiet.end}
              disabled={disabled}
              onChange={value => setQuietTime('end', value)}
            />
          </div>
        </SettingRow>
      )}
      <SettingRow
        name="Agent session needs you"
        desc="When an agent in a session you started with wf ai asks your permission or asks you a question. Comes straight through, like questions from agent runs."
      >
        <Switch
          data-testid="notification-session-needs-input-trigger"
          checked={sessions.needsInput !== false}
          disabled={disabled}
          onChange={on => setSessions('needsInput', on)}
        />
      </SettingRow>
      <SettingRow
        name="Agent session is done"
        desc="When an agent in a session you started with wf ai finishes its turn and waits for what you say next."
      >
        <Switch
          data-testid="notification-session-done-trigger"
          checked={sessions.done !== false}
          disabled={disabled}
          onChange={on => setSessions('done', on)}
        />
      </SettingRow>
      <SettingRow
        name="Daily limit"
        desc="At most this many pushes in 24 hours, not counting questions. The rest wait and arrive together. 0 means no limit."
      >
        <Input
          type="number"
          aria-label="Daily push limit"
          min={0}
          max={1000}
          className={styles.limitInput}
          value={limitText}
          disabled={disabled}
          onChange={setLimitText}
          onBlur={saveLimit}
          onEnter={saveLimit}
        />
      </SettingRow>
    </SettingWrapper>
  );
};
