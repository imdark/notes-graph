import { FlashPanelIcon } from '@blocksuite/icons/rc';
import { Button, Checkbox, notify } from '@notesgraph/component';
import {
  AgentDownMark,
  AgentIcon,
  AgentRunSessionService,
  AgentsService,
  automationHandOffInput,
  automationRunsByHand,
  AutomationsService,
  useAgentsDownLast,
  useDownDeviceKeys,
} from '@notesgraph/core/modules/agents';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useState } from 'react';

import * as styles from './capture.css';

/**
 * The agents and automations picked last time, so the next capture goes to
 * them in one tap. An automation is kept as "automation:<id>".
 */
const LAST_PICKED_KEY = 'capture:hand-off-agents';

const automationKey = (id: string) => `automation:${id}`;

/** Who a capture was handed to, for the line that says so. */
export interface HandOffTaker {
  name: string;
  kind: 'agent' | 'automation';
}

const readLastPicked = (): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_PICKED_KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
};

/**
 * Picks who a capture is handed to. First the agents, from the same list the
 * agent pill in a note offers (every enabled agent that works on a block or
 * the whole note), with the same "New agent…" way out. An agent that works on
 * a whole note runs on the note; one that only works on blocks runs on each
 * bullet. The Agents panel opens so the run can be followed, as from the pill.
 * Then the automations that can be run by hand: each gets the note, its
 * bullets and the captured text as its input.
 */
export const CaptureHandOff = ({
  docId,
  getBlockIds,
  getText,
  onBeforeHandOff,
  onHandedOff,
  onCancel,
}: {
  docId: string;
  /** The capture's bullets, read after it has been written. */
  getBlockIds: () => string[];
  /** The captured text, read after it has been written. */
  getText: () => string;
  /** Writes what is on screen, so the agents read all of it. */
  onBeforeHandOff: () => void;
  onHandedOff: (takers: HandOffTaker[]) => void;
  onCancel: () => void;
}) => {
  const agentsService = useService(AgentsService);
  const automationsService = useService(AutomationsService);
  const sessions = useService(AgentRunSessionService);
  const workbench = useService(WorkbenchService).workbench;
  const dialogs = useService(WorkspaceDialogService);
  const blockAgents = useAgentsDownLast(
    useMemo(() => agentsService.agentsFor$('block'), [agentsService])
  );
  const docAgents = useAgentsDownLast(
    useMemo(() => agentsService.agentsFor$('doc'), [agentsService])
  );
  const agents = useMemo(
    () => [
      ...blockAgents,
      ...docAgents.filter(doc => !blockAgents.some(a => a.id === doc.id)),
    ],
    [blockAgents, docAgents]
  );
  const down = useDownDeviceKeys();

  const automationsEnabled = useLiveData(
    useService(FeatureFlagService).flags.enable_automation_hand_off.$
  );
  const allAutomations = useLiveData(automationsService.automations$);
  const automations = useMemo(
    () =>
      automationsEnabled ? allAutomations.filter(automationRunsByHand) : [],
    [automationsEnabled, allAutomations]
  );
  // A local workspace, or a member who can't manage automations, has none.
  useEffect(() => {
    if (automationsEnabled) automationsService.revalidate().catch(() => {});
  }, [automationsEnabled, automationsService]);

  const [picked, setPicked] = useState<string[]>(readLastPicked);
  const pickedAgents = useMemo(
    () => agents.filter(agent => picked.includes(agent.id)),
    [agents, picked]
  );
  const pickedAutomations = useMemo(
    () => automations.filter(a => picked.includes(automationKey(a.id))),
    [automations, picked]
  );
  const pickedCount = pickedAgents.length + pickedAutomations.length;

  const toggle = useCallback((id: string) => {
    setPicked(prev =>
      prev.includes(id) ? prev.filter(other => other !== id) : [...prev, id]
    );
  }, []);

  const handOff = useCallback(() => {
    if (!pickedAgents.length && !pickedAutomations.length) return;
    localStorage.setItem(
      LAST_PICKED_KEY,
      JSON.stringify([
        ...pickedAgents.map(agent => agent.id),
        ...pickedAutomations.map(a => automationKey(a.id)),
      ])
    );
    onBeforeHandOff();
    const blockIds = getBlockIds();
    if (pickedAgents.length && !BUILD_CONFIG.isMobileEdition) {
      workbench.openSidebar();
      workbench.activeView$.value.activeSidebarTab('agents');
    }
    const fail = (err: unknown) => {
      console.error(err);
      notify.error({
        title: "Couldn't start the agent",
        message: err instanceof Error ? err.message : String(err),
      });
    };
    for (const agent of pickedAgents) {
      if (agent.targets.includes('doc') || !blockIds.length) {
        sessions.start(agent, { kind: 'doc', docId }).catch(fail);
        continue;
      }
      for (const blockId of blockIds) {
        sessions.start(agent, { kind: 'block', docId, blockId }).catch(fail);
      }
    }
    if (pickedAutomations.length) {
      const input = automationHandOffInput(
        'capture',
        docId,
        blockIds,
        getText()
      );
      for (const automation of pickedAutomations) {
        automationsService.runNow(automation.id, input).catch(err => {
          console.error(err);
          notify.error({
            title: `Couldn't start ${automation.name}`,
            message: err instanceof Error ? err.message : String(err),
          });
        });
      }
    }
    onHandedOff([
      ...pickedAgents.map(a => ({ name: a.name, kind: 'agent' as const })),
      ...pickedAutomations.map(a => ({
        name: a.name,
        kind: 'automation' as const,
      })),
    ]);
  }, [
    automationsService,
    docId,
    getBlockIds,
    getText,
    onBeforeHandOff,
    onHandedOff,
    pickedAgents,
    pickedAutomations,
    sessions,
    workbench,
  ]);

  const newAgent = useCallback(() => {
    dialogs.open('agent-editor', {}, agent => {
      if (agent) setPicked(prev => [...prev, agent.id]);
    });
  }, [dialogs]);

  if (!agents.length && !automations.length) {
    return (
      <div className={styles.handOff} data-testid="capture-hand-off">
        <span className={styles.handOffHint}>
          No agent is set up yet. Set one up to hand captures to it.
        </span>
        <div className={styles.handOffActions}>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={() => workbench.open('/agents')}>
            Set up agents
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={styles.handOff}
      role="group"
      aria-label={
        automations.length
          ? 'Agents and automations to hand this capture to'
          : 'Agents to hand this capture to'
      }
      data-testid="capture-hand-off"
    >
      <span className={styles.handOffLabel}>
        {automations.length
          ? 'Which agents or automations take this on?'
          : 'Which agents take this on?'}
      </span>
      <div className={styles.handOffList}>
        {agents.map(agent => (
          <label key={agent.id} className={styles.handOffAgent}>
            <Checkbox
              checked={picked.includes(agent.id)}
              onChange={() => toggle(agent.id)}
              data-testid={`capture-hand-off-${agent.id}`}
            />
            <span className={styles.handOffIcon}>
              <AgentIcon agent={agent} />
            </span>
            <span className={styles.handOffName}>{agent.name}</span>
            <AgentDownMark agent={agent} down={down} />
          </label>
        ))}
        {automations.map(automation => (
          <label key={automation.id} className={styles.handOffAgent}>
            <Checkbox
              checked={picked.includes(automationKey(automation.id))}
              onChange={() => toggle(automationKey(automation.id))}
              data-testid={`capture-hand-off-automation-${automation.id}`}
            />
            <span className={styles.handOffIcon}>
              <FlashPanelIcon />
            </span>
            <span className={styles.handOffName}>{automation.name}</span>
          </label>
        ))}
      </div>
      <div className={styles.handOffActions}>
        <Button onClick={newAgent}>New agent…</Button>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!pickedCount}
          onClick={handOff}
          data-testid="capture-hand-off-start"
        >
          {pickedCount <= 1
            ? 'Hand off'
            : pickedAutomations.length
              ? `Hand off to ${pickedCount}`
              : `Hand off to ${pickedCount} agents`}
        </Button>
      </div>
    </div>
  );
};
