import { notify } from '@notesgraph/component';
import {
  type AgentRun,
  AgentRunSessionService,
  AgentRunsStore,
  AgentsService,
  type AgentTarget,
  agentTargetBlockIds,
} from '@notesgraph/core/modules/agents';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useService } from '@notesgraph/infra';
import { useCallback } from 'react';

/**
 * Run-again and delete for a run in a list.
 *
 * Run again starts the same agent on the same target. From the run's own note
 * (`showPanel`) it opens the Agents panel, which shows the run's output. A page
 * that lists runs itself stays where it is, and a toast says the run started.
 */
export const useRunActions = ({ showPanel }: { showPanel: boolean }) => {
  const agentsService = useService(AgentsService);
  const sessionService = useService(AgentRunSessionService);
  const runsStore = useService(AgentRunsStore);
  const workbench = useService(WorkbenchService).workbench;

  const retry = useCallback(
    (run: AgentRun) => {
      const agent = agentsService.agents$.value.find(
        ({ id }) => id === run.agentId
      );
      if (!agent) {
        notify.error({
          title: "Can't run it again",
          message: `${run.agentName} has been deleted.`,
        });
        return;
      }
      const target = runsStore.targetOf(run);
      if (!target) {
        notify.error({
          title: "Can't run it again",
          message:
            "Which blocks it ran on wasn't recorded. Select them and run the agent with Ctrl/⌘ K.",
        });
        return;
      }
      if (showPanel) {
        workbench.openSidebar();
        workbench.activeView$.value.activeSidebarTab('agents');
      } else {
        // Asked before it starts, which would itself make the device busy.
        const queued =
          sessionService.queues(agent) && sessionService.onDeviceBusy;
        notify.success({
          title: queued
            ? `${agent.name} is queued`
            : `Running ${agent.name} again`,
          message: queued
            ? 'It starts when the run going on this device ends.'
            : undefined,
        });
      }
      sessionService.start(agent, target).catch(console.error);
    },
    [agentsService, runsStore, sessionService, showPanel, workbench]
  );

  const remove = useCallback(
    (run: AgentRun) => runsStore.delete([run.id]),
    [runsStore]
  );

  /**
   * Scroll the editor to the blocks a run is on and select them — so while
   * an agent works down a list, you can see which line it's on.
   */
  const showTarget = useCallback(
    (target: AgentTarget) => {
      const blockIds = agentTargetBlockIds(target);
      if (blockIds.length === 0) return;
      workbench.openDoc(
        {
          docId: target.docId,
          mode: 'page',
          blockIds,
          // Without it a second click is the same URL, and nothing scrolls.
          refreshKey: 'agent-' + Date.now(),
        },
        { at: 'active' }
      );
    },
    [workbench]
  );

  const showRunTarget = useCallback(
    (run: AgentRun) => {
      const target = runsStore.targetOf(run);
      if (target) showTarget(target);
    },
    [runsStore, showTarget]
  );

  return { retry, remove, showTarget, showRunTarget };
};
