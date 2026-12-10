/**
 * @vitest-environment happy-dom
 */
/* eslint-disable rxjs/finnish -- fakes of the services, whose LiveData fields end in $ */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const tokens = vi.hoisted(() => ({
  AgentsService: class AgentsService {},
  AutomationsService: class AutomationsService {},
  AgentRunSessionService: class AgentRunSessionService {},
  WorkspaceDialogService: class WorkspaceDialogService {},
  FeatureFlagService: class FeatureFlagService {},
  WorkbenchService: class WorkbenchService {},
}));
const services = vi.hoisted(() => new Map<unknown, unknown>());
const notifyError = vi.hoisted(() => vi.fn());

vi.mock('@notesgraph/infra', () => ({
  useService: (token: unknown) => services.get(token),
  useLiveData: (live: { value: unknown }) => live.value,
}));
vi.mock('@blocksuite/icons/rc', () => ({ FlashPanelIcon: () => null }));
vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    variant: _variant,
    ...rest
  }: any) => (
    <button onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
  Checkbox: ({ checked, onChange, ...rest }: any) => (
    <input type="checkbox" checked={checked} onChange={onChange} {...rest} />
  ),
  notify: { error: notifyError },
}));
vi.mock('@notesgraph/core/modules/agents', async () => ({
  ...tokens,
  ...(await import('../../modules/agents/services/automation-hand-off')),
  AgentDownMark: () => null,
  AgentIcon: () => null,
  useAgentsDownLast: (live: { value: unknown }) => live.value,
  useDownDeviceKeys: () => new Set(),
}));
vi.mock('@notesgraph/core/modules/dialogs', () => ({
  WorkspaceDialogService: tokens.WorkspaceDialogService,
}));
vi.mock('@notesgraph/core/modules/feature-flag', () => ({
  FeatureFlagService: tokens.FeatureFlagService,
}));
vi.mock('@notesgraph/core/modules/workbench', () => ({
  WorkbenchService: tokens.WorkbenchService,
}));
vi.mock('./capture.css', () => ({
  handOff: 'handOff',
  handOffHint: 'handOffHint',
  handOffActions: 'handOffActions',
  handOffLabel: 'handOffLabel',
  handOffList: 'handOffList',
  handOffAgent: 'handOffAgent',
  handOffIcon: 'handOffIcon',
  handOffName: 'handOffName',
}));

import { CaptureHandOff } from './hand-off';

const agent = { id: 'ag1', name: 'Researcher', targets: ['doc'] };
const automation = (id: string, changes: object = {}) => ({
  id,
  name: `Automation ${id}`,
  enabled: true,
  triggers: [{ type: 'webhook' }],
  deployments: [{ target: 'mac', versionId: 'v1', deployedAt: 1 }],
  ...changes,
});

function setup({
  agents = [agent],
  automations = [automation('yt')],
  flag = true,
}: {
  agents?: object[];
  automations?: object[];
  flag?: boolean;
} = {}) {
  const runNow = vi.fn().mockResolvedValue({ id: 'run1' });
  const revalidate = vi.fn().mockResolvedValue([]);
  const start = vi.fn().mockResolvedValue(undefined);
  const openSidebar = vi.fn();
  const onHandedOff = vi.fn();
  services.set(tokens.AgentsService, {
    agentsFor$: (target: string) => ({
      value: target === 'doc' ? agents : [],
    }),
  });
  services.set(tokens.AutomationsService, {
    automations$: { value: automations },
    revalidate,
    runNow,
  });
  services.set(tokens.AgentRunSessionService, { start });
  services.set(tokens.WorkspaceDialogService, { open: vi.fn() });
  services.set(tokens.FeatureFlagService, {
    flags: { enable_automation_hand_off: { $: { value: flag } } },
  });
  services.set(tokens.WorkbenchService, {
    workbench: {
      openSidebar,
      open: vi.fn(),
      activeView$: { value: { activeSidebarTab: vi.fn() } },
    },
  });
  render(
    <CaptureHandOff
      docId="doc1"
      getBlockIds={() => ['b1']}
      getText={() => 'watch https://youtu.be/dQw4w9WgXcQ'}
      onBeforeHandOff={vi.fn()}
      onHandedOff={onHandedOff}
      onCancel={vi.fn()}
    />
  );
  return { runNow, revalidate, start, openSidebar, onHandedOff };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('BUILD_CONFIG', { isMobileEdition: false });
});
afterEach(() => {
  cleanup();
  services.clear();
  notifyError.mockClear();
  vi.unstubAllGlobals();
});

test('an automation picked is run with the capture as its input', () => {
  const { runNow, start, openSidebar, onHandedOff, revalidate } = setup();
  expect(revalidate).toHaveBeenCalled();
  expect(screen.getByText('Automation yt')).toBeTruthy();
  fireEvent.click(screen.getByTestId('capture-hand-off-automation-yt'));
  fireEvent.click(screen.getByTestId('capture-hand-off-start'));

  expect(runNow).toHaveBeenCalledWith('yt', {
    source: 'capture',
    docId: 'doc1',
    blockIds: ['b1'],
    text: 'watch https://youtu.be/dQw4w9WgXcQ',
    url: 'https://youtu.be/dQw4w9WgXcQ',
  });
  // No agent was picked: no run, and the Agents panel stays shut.
  expect(start).not.toHaveBeenCalled();
  expect(openSidebar).not.toHaveBeenCalled();
  expect(onHandedOff).toHaveBeenCalledWith([
    { name: 'Automation yt', kind: 'automation' },
  ]);
  expect(JSON.parse(localStorage.getItem('capture:hand-off-agents')!)).toEqual([
    'automation:yt',
  ]);
});

test('an agent and an automation can be handed the same capture', () => {
  const { runNow, start, onHandedOff } = setup();
  fireEvent.click(screen.getByTestId('capture-hand-off-ag1'));
  fireEvent.click(screen.getByTestId('capture-hand-off-automation-yt'));
  expect(screen.getByTestId('capture-hand-off-start').textContent).toBe(
    'Hand off to 2'
  );
  fireEvent.click(screen.getByTestId('capture-hand-off-start'));
  expect(start).toHaveBeenCalledWith(agent, { kind: 'doc', docId: 'doc1' });
  expect(runNow).toHaveBeenCalledTimes(1);
  expect(onHandedOff).toHaveBeenCalledWith([
    { name: 'Researcher', kind: 'agent' },
    { name: 'Automation yt', kind: 'automation' },
  ]);
});

test('only automations that can be run by hand are listed', () => {
  setup({
    automations: [
      automation('yt'),
      automation('off', { enabled: false }),
      automation('undeployed', { deployments: [] }),
      automation('hook', { triggers: [{ type: 'hook', hook: 'end' }] }),
    ],
  });
  expect(screen.queryByTestId('capture-hand-off-automation-yt')).toBeTruthy();
  for (const id of ['off', 'undeployed', 'hook']) {
    expect(
      screen.queryByTestId(`capture-hand-off-automation-${id}`)
    ).toBeNull();
  }
});

test('with the flag off the list is the agents alone', () => {
  const { revalidate } = setup({ flag: false });
  expect(revalidate).not.toHaveBeenCalled();
  expect(screen.queryByTestId('capture-hand-off-automation-yt')).toBeNull();
  expect(screen.getByText('Which agents take this on?')).toBeTruthy();
});

test('automations alone are enough to hand a capture off', () => {
  setup({ agents: [] });
  expect(screen.queryByText(/No agent is set up yet/)).toBeNull();
  expect(screen.getByTestId('capture-hand-off-automation-yt')).toBeTruthy();
});

test('a run that could not start says which automation', async () => {
  const { runNow } = setup();
  runNow.mockRejectedValue(new Error('"Automation yt" isn\'t deployed to mac'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fireEvent.click(screen.getByTestId('capture-hand-off-automation-yt'));
  fireEvent.click(screen.getByTestId('capture-hand-off-start'));
  await waitFor(() =>
    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't start Automation yt",
      message: '"Automation yt" isn\'t deployed to mac',
    })
  );
});
