/**
 * @vitest-environment happy-dom
 */

import type * as Infra from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const FetchServiceToken = vi.hoisted(() => class FetchService {});
const notifyError = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({
  status: 200,
  policy: {} as Record<string, unknown>,
  puts: [] as unknown[],
}));

vi.mock('@notesgraph/component', () => ({
  Input: ({
    onChange,
    onEnter,
    ...props
  }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
    onChange?: (value: string) => void;
    onEnter?: () => void;
  }) => (
    <input
      {...props}
      onChange={e => onChange?.(e.currentTarget.value)}
      onKeyDown={e => e.key === 'Enter' && onEnter?.()}
    />
  ),
  Switch: ({
    checked,
    disabled,
    onChange,
    'data-testid': testId,
  }: {
    checked: boolean;
    disabled?: boolean;
    onChange: (checked: boolean) => void;
    'data-testid'?: string;
  }) => (
    <input
      type="checkbox"
      aria-label={testId ?? 'switch'}
      checked={checked}
      disabled={disabled}
      onChange={e => onChange(e.currentTarget.checked)}
    />
  ),
  notify: { error: notifyError },
}));

vi.mock('@notesgraph/component/setting-components', () => ({
  SettingWrapper: ({
    title,
    children,
  }: {
    title: string;
    children: ReactNode;
  }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
  SettingRow: ({
    name,
    desc,
    children,
  }: {
    name: string;
    desc: string;
    children?: ReactNode;
  }) => (
    <div>
      <span>{name}</span>
      <p>{desc}</p>
      {children}
    </div>
  ),
}));

vi.mock('@notesgraph/core/modules/cloud', () => ({
  FetchService: FetchServiceToken,
}));

vi.mock('@notesgraph/infra', async importOriginal => {
  const actual = await importOriginal<typeof Infra>();
  return {
    ...actual,
    useService: () => ({
      fetchRaw: async (_path: string, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body));
          server.puts.push(body.policy);
          server.policy = body.policy;
          return new Response(JSON.stringify({ policy: body.policy }));
        }
        if (server.status !== 200) {
          return new Response('{"message":"nope"}', { status: server.status });
        }
        return new Response(JSON.stringify({ policy: server.policy }));
      },
    }),
  };
});

import { parseLimit, PhoneNotificationSettings } from './phone';

afterEach(() => {
  cleanup();
  server.status = 200;
  server.policy = {};
  server.puts = [];
  notifyError.mockReset();
});

describe('phone notification settings', () => {
  test('a server with no registry shows nothing', async () => {
    server.status = 404;
    const { container } = render(<PhoneNotificationSettings />);
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  test('a failed load says so', async () => {
    server.status = 500;
    render(<PhoneNotificationSettings />);
    await screen.findByText(
      /Couldn't load your phone notification settings: nope/
    );
  });

  test('turning quiet hours on saves 22:00 to 07:00 in the browser zone', async () => {
    render(<PhoneNotificationSettings />);
    const toggle = await screen.findByLabelText(
      'notification-quiet-hours-trigger'
    );
    await waitFor(() =>
      expect((toggle as HTMLInputElement).disabled).toBe(false)
    );
    fireEvent.click(toggle);
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({
      quietHours: {
        start: '22:00',
        end: '07:00',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    const end = await screen.findByLabelText('Quiet hours end');
    expect((end as HTMLInputElement).value).toBe('07:00');
    await screen.findByText(/Pushes wait until 07:00/);
  });

  test('changing the end time saves it', async () => {
    server.policy = {
      quietHours: { start: '22:00', end: '07:00', timeZone: 'Etc/UTC' },
    };
    render(<PhoneNotificationSettings />);
    const end = await screen.findByLabelText('Quiet hours end');
    await waitFor(() => expect((end as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(end, { target: { value: '06:30' } });
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toMatchObject({
      quietHours: { start: '22:00', end: '06:30' },
    });
  });

  test('a daily limit saves on Enter; a bad one is refused', async () => {
    server.policy = { dailyLimit: 0 };
    render(<PhoneNotificationSettings />);
    const limit = await screen.findByLabelText('Daily push limit');
    await waitFor(() =>
      expect((limit as HTMLInputElement).disabled).toBe(false)
    );
    fireEvent.change(limit, { target: { value: '6' } });
    fireEvent.keyDown(limit, { key: 'Enter' });
    await waitFor(() => expect(server.puts).toEqual([{ dailyLimit: 6 }]));

    fireEvent.change(limit, { target: { value: '2.5' } });
    fireEvent.blur(limit);
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(server.puts).toHaveLength(1);
  });

  test('pushes about wf sessions are on until turned off, each on its own', async () => {
    server.policy = { dailyLimit: 3 };
    render(<PhoneNotificationSettings />);
    const waiting = (await screen.findByLabelText(
      'notification-session-needs-input-trigger'
    )) as HTMLInputElement;
    const done = (await screen.findByLabelText(
      'notification-session-done-trigger'
    )) as HTMLInputElement;
    await waitFor(() => expect(waiting.disabled).toBe(false));
    expect(waiting.checked).toBe(true);
    expect(done.checked).toBe(true);
    fireEvent.click(done);
    await waitFor(() => expect(server.puts).toHaveLength(1));
    expect(server.puts[0]).toEqual({
      dailyLimit: 3,
      agentSessions: { done: false },
    });
    await waitFor(() => expect(done.checked).toBe(false));
    expect(waiting.checked).toBe(true);
  });

  test('parseLimit takes whole numbers from 0 to 1000', () => {
    expect(parseLimit(' 6 ')).toBe(6);
    expect(parseLimit('0')).toBe(0);
    expect(parseLimit('1001')).toBeNull();
    expect(parseLimit('-1')).toBeNull();
    expect(parseLimit('')).toBeNull();
  });
});
