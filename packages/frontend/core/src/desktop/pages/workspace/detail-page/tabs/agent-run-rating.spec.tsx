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
import type { ReactNode } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

const RunnerToken = vi.hoisted(() => class RemoteAgentRunnerService {});
const WorkspaceToken = vi.hoisted(() => class WorkspaceService {});
const notifyError = vi.hoisted(() => vi.fn());
const calls = vi.hoisted(() => ({
  rate: [] as unknown[][],
  fail: false,
}));

vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    'data-testid'?: string;
  }) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
  notify: { error: notifyError },
}));

vi.mock('@notesgraph/core/modules/agents', () => ({
  RemoteAgentRunnerService: RunnerToken,
}));
vi.mock('@notesgraph/core/modules/workspace', () => ({
  WorkspaceService: WorkspaceToken,
}));

vi.mock('@notesgraph/infra', async importOriginal => {
  const actual = await importOriginal<typeof Infra>();
  return {
    ...actual,
    useService: (token: unknown) =>
      token === WorkspaceToken
        ? { workspace: { id: 'ws' } }
        : {
            rate: async (...args: unknown[]) => {
              calls.rate.push(args);
              if (calls.fail) throw new Error('only the starter can rate it');
              const [, , value, note] = args as [
                string,
                string,
                'up' | 'down' | null,
                string | undefined,
              ];
              return {
                rating: value
                  ? { value, note: note?.trim() || null, at: 1 }
                  : null,
              };
            },
          },
  };
});

import { AgentRunRating } from './agent-run-rating';

afterEach(() => {
  cleanup();
  calls.rate = [];
  calls.fail = false;
  notifyError.mockReset();
});

describe('run rating', () => {
  test('Good saves at once and says so; Undo takes it back', async () => {
    render(<AgentRunRating jobId="job-1" rating={null} />);
    fireEvent.click(screen.getByTestId('agent-run-rating-up'));
    await screen.findByText('You marked this run good.');
    expect(calls.rate[0]).toEqual(['ws', 'job-1', 'up', undefined]);
    fireEvent.click(screen.getByTestId('agent-run-rating-undo'));
    await screen.findByText('How did this run go?');
    expect(calls.rate[1]).toEqual(['ws', 'job-1', null, undefined]);
  });

  test('Not right asks what was wrong, then saves it with the note', async () => {
    render(<AgentRunRating jobId="job-1" rating={null} />);
    fireEvent.click(screen.getByTestId('agent-run-rating-down'));
    const note = await screen.findByLabelText(/What was wrong\?/);
    fireEvent.change(note, { target: { value: 'Opened the PR against main' } });
    fireEvent.click(screen.getByTestId('agent-run-rating-save'));
    await screen.findByText(
      'You marked this run not right: Opened the PR against main'
    );
    expect(calls.rate[0]).toEqual([
      'ws',
      'job-1',
      'down',
      'Opened the PR against main',
    ]);
  });

  test('Escape or Cancel leaves the note without saving', async () => {
    render(<AgentRunRating jobId="job-1" rating={null} />);
    fireEvent.click(screen.getByTestId('agent-run-rating-down'));
    const note = await screen.findByLabelText(/What was wrong\?/);
    fireEvent.keyDown(note, { key: 'Escape' });
    await screen.findByText('How did this run go?');
    expect(calls.rate).toHaveLength(0);
  });

  test('a saved rating shows as it is', () => {
    render(
      <AgentRunRating
        jobId="job-1"
        rating={{ value: 'down', note: null, at: 1 }}
      />
    );
    expect(screen.getByText('You marked this run not right.')).toBeTruthy();
  });

  test('a refused save says why and keeps the buttons', async () => {
    calls.fail = true;
    render(<AgentRunRating jobId="job-1" rating={null} />);
    fireEvent.click(screen.getByTestId('agent-run-rating-up'));
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(notifyError.mock.calls[0][0].message).toBe(
      'only the starter can rate it'
    );
    expect(screen.getByText('How did this run go?')).toBeTruthy();
  });
});
