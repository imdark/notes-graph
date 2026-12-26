/**
 * @vitest-environment happy-dom
 */
import type * as Component from '@notesgraph/component';
import { RemoteAgentRunnerService } from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { ViewService } from '@notesgraph/core/modules/workbench';
import { createNavigableHistory } from '@notesgraph/core/utils/navigable-history';
import type * as Infra from '@notesgraph/infra';
import { LiveData } from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { To } from 'history';
import { type ReactNode, useEffect, useState } from 'react';
import { Router } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const services = vi.hoisted(() => new Map<unknown, unknown>());
const workspace = vi.hoisted(() => ({ workspace: { id: 'ws' } }));

vi.mock('@notesgraph/infra', async importOriginal => ({
  ...(await importOriginal<typeof Infra>()),
  useService: (token: unknown) => services.get(token) ?? workspace,
}));
// The real one mounts in a custom element happy-dom can't construct.
vi.mock('@notesgraph/component', async importOriginal => ({
  ...(await importOriginal<typeof Component>()),
  Modal: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
}));
// The chat needs an editor's worth of services; that it is open is enough.
vi.mock('./agent-question-fork', () => ({
  AgentQuestionFork: ({ jobId }: { jobId: string }) => (
    <div data-testid="fork">{jobId}</div>
  ),
}));

import { AgentAskDialog, useAskLink } from './agent-ask-dialog';

const permission = {
  id: 'q1',
  kind: 'permission',
  text: 'Allow Bash?',
  detail: null,
  options: [],
  attachments: [],
  answer: null,
  allowed: null,
  createdAt: 0,
  answeredAt: null as number | null,
};
const job = {
  id: 'job-1',
  status: 'running',
  title: 'Fix the toolbar',
  agentName: 'Claude Code',
  questions: [permission],
};

const get = vi.fn();
const answer = vi.fn(async () => {});

const Page = () => <AgentAskDialog ask={useAskLink()} />;

// As in ViewRoot: a page's router follows its view's address, and what the
// page does to that router alone goes nowhere.
const history = createNavigableHistory();
const ViewPage = () => {
  const [location, setLocation] = useState(history.location);
  useEffect(() => history.listen(next => setLocation(next.location)), []);
  const navigator = { ...history, push: vi.fn(), replace: vi.fn() };
  return (
    <Router location={location} navigator={navigator}>
      <Page />
    </Router>
  );
};
const open = (url: string, enabled = true) => {
  services.set(FeatureFlagService, {
    flags: {
      enable_ask_from_notification: { $: new LiveData(enabled) },
    },
  });
  history.push(url);
  render(<ViewPage />);
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(job);
  answer.mockClear();
  services.set(RemoteAgentRunnerService, { get, answer });
  services.set(ViewService, {
    view: { history, replace: (to: To) => history.replace(to) },
  });
});
afterEach(() => {
  cleanup();
  services.clear();
});

test('an Ask link opens the question with its chat, and answers it', async () => {
  open('/agents?job=job-1&ask=q1');
  expect((await screen.findByTestId('fork')).textContent).toBe('job-1');
  expect(get).toHaveBeenCalledWith('ws', 'job-1');
  expect(screen.getByText('Fix the toolbar · Claude Code')).toBeTruthy();
  fireEvent.click(screen.getByTestId('agent-question-allow'));
  await waitFor(() =>
    expect(answer).toHaveBeenCalledWith('ws', 'job-1', 'q1', {
      allowed: true,
      answer: undefined,
    })
  );
});

test('a question answered meanwhile says so; closing leaves the page', async () => {
  get.mockResolvedValue({
    ...job,
    questions: [{ ...permission, answeredAt: 5 }],
  });
  open('/agents?job=job-1&ask=q1&keep=1');
  const closed = await screen.findByTestId('agent-ask-closed');
  expect(closed.textContent).toContain('already been answered');
  expect(screen.queryByTestId('fork')).toBeNull();
  fireEvent.click(screen.getByText('Close'));
  await waitFor(() => expect(history.location.search).toBe('?keep=1'));
  expect(history.location.pathname).toBe('/agents');
  expect(screen.queryByTestId('agent-ask-closed')).toBeNull();
});

test('a run that ended is not asked about', async () => {
  get.mockResolvedValue({ ...job, status: 'cancelled' });
  open('/agents?job=job-1&ask=q1');
  const closed = await screen.findByTestId('agent-ask-closed');
  expect(closed.textContent).toContain('no longer waiting');
});

test('a question that could not be read can be tried again', async () => {
  get.mockRejectedValueOnce(new Error('offline'));
  open('/agents?job=job-1&ask=q1');
  const failed = await screen.findByTestId('agent-ask-failed');
  expect(failed.textContent).toContain('offline');
  fireEvent.click(screen.getByText('Try again'));
  await screen.findByTestId('fork');
});

test('nothing opens for a job alone, or with the feature off', () => {
  open('/agents?job=job-1');
  open('/agents?job=job-1&ask=q1', false);
  expect(get).not.toHaveBeenCalled();
});
