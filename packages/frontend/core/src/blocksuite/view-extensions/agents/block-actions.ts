import {
  AiIcon,
  FlashPanelIcon,
  NoNetworkIcon,
  PlusIcon,
} from '@blocksuite/icons/lit';
import {
  menu,
  popMenu,
  popupTargetFromElement,
} from '@blocksuite/notesgraph/components/context-menu';
import { focusTextModel } from '@blocksuite/notesgraph/rich-text';
import { NotificationProvider } from '@blocksuite/notesgraph/shared/services';
import type { BlockStdScope } from '@blocksuite/notesgraph/std';
import type { BlockModel } from '@blocksuite/notesgraph/store';
import { IconType, notify } from '@notesgraph/component';
import {
  type Agent,
  AGENT_DOWN_TITLE,
  AgentExecutorService,
  AgentRunSessionService,
  AgentsService,
  type AgentTarget,
  type Automation,
  automationHandOffInput,
  automationRunsByHand,
  AutomationsService,
  FleetService,
  LinkedRunsService,
  modelTextWithLinks,
  onDownDevice,
  planCostText,
  planDevice,
  PlansService,
  type PlanTemplate,
} from '@notesgraph/core/modules/agents';
import { downMark as downMarkClass } from '@notesgraph/core/modules/agents/views/agent-down-mark.css';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import type { FrameworkProvider } from '@notesgraph/infra';
import { html } from 'lit';

import { addRowAfter } from './add-row';
import { assignProjectMenu, projectsLoaded } from './assign-project';

/**
 * What a line offers from the assign-to-agent pill and, on a phone, the
 * keyboard toolbar: hand the block to an agent, or add a row after it.
 */

/** Longest the menu waits for the machines' health before opening. */
const FLEET_WAIT_MS = 800;

/**
 * The agent's own icon for the menu: its emoji or generated image. Built-in
 * named icons have no lit renderer here, so those keep the generic one.
 */
const agentMenuIcon = (agent: Agent) => {
  const icon = agent.icon;
  if (icon?.type === IconType.Emoji && icon.unicode) {
    return html`<span>${icon.unicode}</span>`;
  }
  if (icon?.type === IconType.Blob && icon.url) {
    return html`<img
      src=${icon.url}
      alt=""
      style="width:1em;height:1em;border-radius:0.15em;object-fit:cover"
    />`;
  }
  return agent.emoji ? html`<span>${agent.emoji}</span>` : AiIcon();
};

/** After an agent whose machine monitoring reports down; see AgentDownMark. */
const downMark = html`<span class=${downMarkClass} title=${AGENT_DOWN_TITLE}
  >${NoNetworkIcon()} Offline</span
>`;

export function blockTarget(
  std: BlockStdScope,
  model: BlockModel
): AgentTarget {
  return { kind: 'block', docId: std.store.id, blockId: model.id };
}

/**
 * The side panel is where a run shows its progress; the phone has none, and
 * there the line's runs chip and the task's QUEUED chip say it was taken.
 */
function showRunsPanel(framework: FrameworkProvider) {
  if (BUILD_CONFIG.isMobileEdition) return;
  const workbench = framework.get(WorkbenchService).workbench;
  workbench.openSidebar();
  workbench.activeView$.value.activeSidebarTab('agents');
}

export function assignBlockToAgent(
  framework: FrameworkProvider,
  target: AgentTarget,
  agent: Agent
) {
  showRunsPanel(framework);
  framework
    .get(AgentRunSessionService)
    .start(agent, target)
    .catch(console.error);
}

/** The first line of a block's text, to name the run started on it. */
const lineTitle = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .find(Boolean);

/** Says which rows of the menu are automations, not agents. */
const automationMark = html`<span style="opacity:0.6;font-size:12px"
  >Automation</span
>`;

/**
 * Run an automation on a line: its input is the note, the block and the
 * block's text and links, as from the Cmd/Ctrl+K palette. Its run is
 * recorded and shown as an agent's is.
 */
export function runAutomationOnBlock(
  framework: FrameworkProvider,
  std: BlockStdScope,
  model: BlockModel,
  automation: Automation
) {
  const text = modelTextWithLinks(model);
  showRunsPanel(framework);
  framework
    .get(LinkedRunsService)
    .startAutomation(
      automation,
      automationHandOffInput('line', std.store.id, [model.id], text),
      blockTarget(std, model),
      lineTitle(text)
    )
    .catch(err => {
      console.error(err);
      notify.error({
        title: "Couldn't start the automation",
        message: err instanceof Error ? err.message : String(err),
      });
    });
}

/** Says which rows of the menu are plans: several agents, not one. */
const planMark = html`<span style="opacity:0.6;font-size:12px">Plan</span>`;

/**
 * Before a plan starts, what a run of it is likely to cost, with Start and
 * Cancel. True to start. With the flag off, or no dialog to show it in, the
 * plan starts as it did before.
 */
async function confirmPlanCost(
  framework: FrameworkProvider,
  std: BlockStdScope,
  template: PlanTemplate
): Promise<boolean> {
  if (!framework.get(FeatureFlagService).flags.enable_plan_cost_estimate.value)
    return true;
  const dialog = std.getOptional(NotificationProvider);
  if (!dialog) return true;
  const message = await framework
    .get(PlansService)
    .estimate({ template: template.id })
    .then(planCostText)
    .catch(
      (err: unknown) =>
        `Couldn't estimate what it costs: ${err instanceof Error ? err.message : String(err)}`
    );
  return dialog.confirm({
    title: `Start ${template.name}?`,
    message,
    confirmText: 'Start',
    cancelText: 'Cancel',
  });
}

/**
 * Start a plan on a line: the line's text and links are the task. Each of
 * its agents shows on the line as a run of its own, to ask about and carry
 * on like any; its documents go under the line. It runs in the cloud when
 * that runner is up, else on the first machine that is, unless the plan's
 * roles say where.
 */
export function startPlanOnBlock(
  framework: FrameworkProvider,
  std: BlockStdScope,
  model: BlockModel,
  template: PlanTemplate
) {
  const goal = modelTextWithLinks(model).trim();
  if (!goal) {
    notify.error({
      title: 'Nothing to plan',
      message: 'Write the task on the line first.',
    });
    return;
  }
  const fleet = framework.get(FleetService);
  const deviceKey = planDevice(fleet.devices$.value, fleet.downKeysNow());
  if (!deviceKey) {
    notify.error({
      title: `Couldn't start ${template.name}`,
      message: 'No machine is set up to run agents.',
    });
    return;
  }
  confirmPlanCost(framework, std, template)
    .then(async go => {
      if (!go) return;
      showRunsPanel(framework);
      // The plan run is kept on the server; its steps are jobs there, each
      // taken on as an agent's run on this line. Take on the first now
      // rather than at the next pass a minute from now.
      await framework.get(PlansService).start({
        goal,
        deviceKey,
        template: template.id,
        docId: std.store.id,
        blockId: model.id,
      });
      await framework
        .get(AgentExecutorService)
        .adoptRemoteRuns()
        .catch(() => {});
    })
    .catch(err => {
      console.error(err);
      notify.error({
        title: `Couldn't start ${template.name}`,
        message: err instanceof Error ? err.message : String(err),
      });
    });
}

/**
 * Open the "Assign to agent" menu at `anchor` for `model`: the agents that
 * take a block (machines reported down last), the automations that can be
 * run by hand, a new agent, or a monitor.
 * `onClose` runs once the menu is gone, chosen from or dismissed.
 */
export function openAssignToAgentMenu({
  framework,
  std,
  model,
  anchor,
  onClose,
}: {
  framework: FrameworkProvider;
  std: BlockStdScope;
  model: BlockModel;
  anchor: HTMLElement;
  onClose?: () => void;
}) {
  const target = blockTarget(std, model);
  const assign = (agent: Agent) => assignBlockToAgent(framework, target, agent);

  // Nothing may have fetched the machines or the projects yet this session;
  // wait a moment for them, but open without rather than keep the menu
  // waiting.
  const fleet = framework.get(FleetService);
  const automationsService = framework.get(AutomationsService);
  const automationsOn =
    framework.get(FeatureFlagService).flags.enable_automation_hand_off.value;
  const plansService = framework.get(PlansService);
  const plansOn = framework.get(FeatureFlagService).flags.enable_plans.value;
  Promise.race([
    Promise.all([
      fleet.ensureLoaded(),
      projectsLoaded(framework).catch(() => {}),
      // One just deployed should be there. A local workspace, or a member
      // who can't manage automations, gets none.
      automationsOn ? automationsService.revalidate().catch(() => {}) : null,
      // The server's plans change only with a deploy: read them once.
      plansOn && plansService.templates$.value.length === 0
        ? plansService.loadTemplates().catch(() => {})
        : null,
    ]),
    new Promise(resolve => setTimeout(resolve, FLEET_WAIT_MS)),
  ])
    .then(() => {
      if (!anchor.isConnected) {
        onClose?.();
        return;
      }
      const agents = fleet.downLastNow(
        framework.get(AgentsService).agentsFor$('block').value
      );
      const down = fleet.downKeysNow();
      const project = assignProjectMenu(framework, std, model);
      const automations = automationsOn
        ? automationsService.automations$.value.filter(automationRunsByHand)
        : [];
      const plans = plansOn ? plansService.templates$.value : [];
      popMenu(popupTargetFromElement(anchor), {
        options: {
          title: { text: 'Assign to agent' },
          search: { placeholder: 'Search agents' },
          onClose,
          items: [
            ...(project ? [menu.group({ items: [project] })] : []),
            menu.group({
              items: agents.map(agent =>
                menu.action({
                  name: agent.name,
                  prefix: agentMenuIcon(agent),
                  postfix: onDownDevice(agent, down) ? downMark : undefined,
                  select: () => assign(agent),
                })
              ),
            }),
            ...(automations.length
              ? [
                  menu.group({
                    items: automations.map(automation =>
                      menu.action({
                        name: automation.name,
                        prefix: FlashPanelIcon(),
                        postfix: automationMark,
                        select: () =>
                          runAutomationOnBlock(
                            framework,
                            std,
                            model,
                            automation
                          ),
                      })
                    ),
                  }),
                ]
              : []),
            ...(plans.length
              ? [
                  menu.group({
                    items: plans.map(template =>
                      menu.action({
                        name: template.name,
                        prefix: html`<span>🏭</span>`,
                        postfix: planMark,
                        select: () =>
                          startPlanOnBlock(framework, std, model, template),
                      })
                    ),
                  }),
                ]
              : []),
            menu.group({
              items: [
                menu.action({
                  name: 'New agent…',
                  prefix: PlusIcon(),
                  select: () => {
                    framework
                      .get(WorkspaceDialogService)
                      .open('agent-editor', {}, agent => {
                        if (agent) assign(agent);
                      });
                  },
                }),
                menu.action({
                  name: 'Monitor…',
                  prefix: html`<span>📡</span>`,
                  select: () => {
                    framework
                      .get(WorkspaceDialogService)
                      .open('monitor-editor', {
                        docId: std.store.id,
                        blockId: model.id,
                        text: model.text?.toString() ?? '',
                      });
                  },
                }),
              ],
            }),
          ],
        },
      });
    })
    .catch(err => {
      onClose?.();
      console.error(err);
    });
}

/** Add an empty row of the same kind after `model` and put the caret in it. */
export function addRowAfterAndFocus(std: BlockStdScope, model: BlockModel) {
  if (std.store.readonly) return;
  const id = addRowAfter(std.store, model);
  if (!id) return;
  const text = std.store.getBlock(id)?.model.text;
  focusTextModel(std, id, text?.length ?? 0);
}
