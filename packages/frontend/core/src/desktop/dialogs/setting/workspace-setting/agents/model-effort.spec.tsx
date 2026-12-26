/**
 * @vitest-environment happy-dom
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const fetchRaw = vi.hoisted(() => vi.fn());
const fetchService = vi.hoisted(() => ({ fetchRaw }));
const notifyError = vi.hoisted(() => vi.fn());

vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    tooltip: _tooltip,
    variant: _variant,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & {
    children: ReactNode;
    tooltip?: string;
    variant?: string;
  }) => <button {...props}>{children}</button>,
  // The menu's items are rendered beside its trigger, always open.
  Menu: ({ items, children }: { items: ReactNode; children: ReactNode }) => (
    <div>
      {children}
      {items}
    </div>
  ),
  MenuItem: ({
    children,
    onSelect,
  }: {
    children: ReactNode;
    onSelect?: () => void;
  }) => <button onClick={onSelect}>{children}</button>,
  MenuTrigger: ({
    children,
    className: _className,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement>) => (
    <span {...props}>{children}</span>
  ),
  notify: { error: notifyError },
}));
vi.mock('@notesgraph/core/modules/cloud', () => ({
  FetchService: class FetchService {},
}));
vi.mock('@notesgraph/infra', () => ({
  useService: () => fetchService,
}));

import { ModelAndEffort, withChoice } from './model-effort';

const table = (saved: Record<string, { model: string; effort: string }>) => ({
  models: ['haiku', 'sonnet', 'opus', 'fable'],
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  routes: [
    {
      kind: 'code',
      default: { model: 'opus', effort: 'medium' },
      saved: saved.code ?? null,
    },
    {
      kind: 'notes',
      default: { model: 'sonnet', effort: 'medium' },
      saved: saved.notes ?? null,
    },
  ],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('ModelAndEffort', () => {
  beforeEach(() => {
    fetchRaw.mockReset();
    notifyError.mockReset();
  });
  afterEach(cleanup);

  test('shows each kind with its default and saves a changed effort', async () => {
    fetchRaw.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'PUT'
          ? json(table(JSON.parse(String(init.body)).saved))
          : json(table({}))
      )
    );
    render(<ModelAndEffort />);

    const row = await screen.findByTestId('agent-route-code');
    expect(row.textContent).toContain('Code task');
    expect(screen.getByTestId('agent-route-code-effort').textContent).toBe(
      'medium'
    );
    expect(
      (screen.getByTestId('agent-route-code-reset') as HTMLButtonElement)
        .disabled
    ).toBe(true);

    // The effort menu's "low", in the code row.
    const lows = screen.getAllByText('low');
    fireEvent.click(lows[0]);

    await waitFor(() =>
      expect(screen.getByTestId('agent-route-code-effort').textContent).toBe(
        'low'
      )
    );
    const put = fetchRaw.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      saved: { code: { model: 'opus', effort: 'low' } },
    });
    expect(
      (screen.getByTestId('agent-route-code-reset') as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  test('stays hidden when the server has no agent registry', async () => {
    fetchRaw.mockResolvedValue(new Response('', { status: 404 }));
    const { container } = render(<ModelAndEffort />);
    await waitFor(() => expect(fetchRaw).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  test('a refused save says why', async () => {
    fetchRaw.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'PUT'
          ? json({ message: 'saved: unknown kind' }, 400)
          : json(table({}))
      )
    );
    render(<ModelAndEffort />);
    await screen.findByTestId('agent-route-code');
    fireEvent.click(screen.getAllByText('haiku')[0]);
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'saved: unknown kind' })
      )
    );
  });
});

describe('withChoice', () => {
  test('changes one kind and keeps the others saved', () => {
    const rows = table({ notes: { model: 'opus', effort: 'low' } }).routes;
    expect(
      withChoice(rows, 'code', { model: 'sonnet', effort: 'low' })
    ).toEqual({
      code: { model: 'sonnet', effort: 'low' },
      notes: { model: 'opus', effort: 'low' },
    });
    expect(withChoice(rows, 'notes', null)).toEqual({});
  });
});
