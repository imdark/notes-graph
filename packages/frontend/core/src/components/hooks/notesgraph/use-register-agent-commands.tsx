import { FlashPanelIcon, ToolIcon } from '@blocksuite/icons/rc';
import { getSelectedModelsCommand } from '@blocksuite/notesgraph/shared/commands';
import {
  BlockSelection,
  type BlockStdScope,
  TextSelection,
} from '@blocksuite/notesgraph/std';
import { notify } from '@notesgraph/component';
import { registerNotesGraphCommand } from '@notesgraph/core/commands';
import {
  AgentRunSessionService,
  AgentsService,
  type AgentTarget,
  automationHandOffInput,
  automationRunsByHand,
  AutomationsService,
  blockTextWithLinks,
  useAgentsDownLast,
} from '@notesgraph/core/modules/agents';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import type { Editor } from '@notesgraph/core/modules/editor';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { QuickSearchService } from '@notesgraph/core/modules/quicksearch';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import { useEffect, useMemo } from 'react';

/**
 * The blocks the palette should run an agent on, captured when it opens —
 * the palette's input steals focus and collapses the caret. Unlike the
 * selection-edit commands, a collapsed caret counts: it names its block,
 * the same way the `/` menu does.
 */
let paletteTarget: { blockIds: string[] } = { blockIds: [] };

const targetBlockIds = (s: BlockStdScope): string[] => {
  const text = s.selection.find(TextSelection);
  if (text?.isCollapsed()) return [text.from.blockId];
  if (!text && s.selection.filter(BlockSelection).length === 0) return [];
  const [, ctx] = s.command
    .chain()
    .pipe(getSelectedModelsCommand, { types: ['block', 'text'] })
    .run();
  return ctx.selectedModels?.map(model => model.id) ?? [];
};

/**
 * Every agent that runs on a block, offered in the Cmd/Ctrl+K palette
 * ("Run agent: …") while the caret or a selection is in the page editor,
 * and "Monitor this block…" to set a monitor up on it: the palette
 * counterparts of the agents and the monitor in the `/` menu.
 */
export function useRegisterAgentCommands(editor: Editor, active: boolean) {
  const quickSearch = useService(QuickSearchService).quickSearch;
  const agentsService = useService(AgentsService);
  const sessions = useService(AgentRunSessionService);
  const workbench = useService(WorkbenchService).workbench;
  const dialogs = useService(WorkspaceDialogService);
  // Agents on a machine monitoring reports down are listed last.
  const agents = useAgentsDownLast(
    useMemo(() => agentsService.agentsFor$('block'), [agentsService])
  );

  useEffect(() => {
    if (!active) return;

    const showSubscription = quickSearch.show$.subscribe(show => {
      if (!show) return;
      const s = editor.editorContainer$.value?.host?.std;
      paletteTarget = { blockIds: s ? targetBlockIds(s) : [] };
    });

    const unsubs: Array<() => void> = [() => showSubscription.unsubscribe()];

    for (const agent of agents) {
      unsubs.push(
        registerNotesGraphCommand({
          id: `editor:selection-run-agent-${agent.id}`,
          preconditionStrategy: () => paletteTarget.blockIds.length > 0,
          category: 'editor:selection',
          icon: agent.emoji ? <span>{agent.emoji}</span> : <ToolIcon />,
          label: `Run agent: ${agent.name}`,
          run: () => {
            const docId = editor.doc.id;
            const [first, ...rest] = paletteTarget.blockIds;
            if (!first) return;
            const target: AgentTarget =
              rest.length > 0
                ? {
                    kind: 'selection',
                    docId,
                    blockIds: paletteTarget.blockIds,
                  }
                : { kind: 'block', docId, blockId: first };
            workbench.openSidebar();
            workbench.activeView$.value.activeSidebarTab('agents');
            sessions.start(agent, target).catch(console.error);
          },
        })
      );
    }

    // Registered after the agents: the palette lists commands in the order
    // they were registered, and the monitor belongs under "Run agent: …".
    unsubs.push(
      registerNotesGraphCommand({
        id: 'editor:selection-monitor-block',
        preconditionStrategy: () => paletteTarget.blockIds.length > 0,
        category: 'editor:selection',
        icon: <span>📡</span>,
        label: {
          title: 'Monitor this block…',
          // Searched too: "monitor agent", "watch", "track a price".
          subTitle:
            'Keep it up to date from a website, a command or an agent: watch, track, alert',
        },
        run: () => {
          const [blockId] = paletteTarget.blockIds;
          if (!blockId) return;
          const store = editor.editorContainer$.value?.host?.std.store;
          dialogs.open('monitor-editor', {
            docId: editor.doc.id,
            blockId,
            text: store?.getBlock(blockId)?.model.text?.toString() ?? '',
          });
        },
      })
    );

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [editor, active, agents, quickSearch, sessions, workbench, dialogs]);

  useRegisterAutomationCommands(editor, active);
}

/**
 * Every automation that can be run by hand, offered in the palette under
 * the agents ("Run automation: …") while a note is open. It needs no block:
 * its input is the note, plus the blocks under the caret or selection and
 * their text when there are any.
 */
function useRegisterAutomationCommands(editor: Editor, active: boolean) {
  const quickSearch = useService(QuickSearchService).quickSearch;
  const automationsService = useService(AutomationsService);
  const workbench = useService(WorkbenchService).workbench;
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_automation_hand_off.$
  );
  const all = useLiveData(automationsService.automations$);
  const automations = useMemo(() => all.filter(automationRunsByHand), [all]);

  // Read when the note opens, and again each time the palette does, so one
  // just deployed is there. A local workspace or a member who can't manage
  // automations gets none.
  useEffect(() => {
    if (!active || !enabled) return;
    automationsService.revalidate().catch(() => {});
    const subscription = quickSearch.show$.subscribe(show => {
      if (show) automationsService.revalidate().catch(() => {});
    });
    return () => subscription.unsubscribe();
  }, [active, enabled, automationsService, quickSearch]);

  useEffect(() => {
    if (!active || !enabled) return;
    const unsubs = automations.map(automation =>
      registerNotesGraphCommand({
        id: `editor:run-automation-${automation.id}`,
        category: 'editor:selection',
        icon: <FlashPanelIcon />,
        label: `Run automation: ${automation.name}`,
        run: () => {
          const store = editor.editorContainer$.value?.host?.std.store;
          const blockIds = paletteTarget.blockIds;
          const text = blockIds
            .map(id => {
              const model = store?.getBlock(id)?.model;
              if (!model) return '';
              const props = model.props as { url?: unknown };
              return blockTextWithLinks({
                text: model.text?.toString(),
                linkTargets: [
                  ...(model.text?.toDelta() ?? []).map(op => {
                    const link = (op.attributes as { link?: unknown })?.link;
                    return typeof link === 'string' ? link : null;
                  }),
                  typeof props?.url === 'string' ? props.url : null,
                ],
              });
            })
            .filter(Boolean)
            .join('\n');
          automationsService
            .runNow(
              automation.id,
              automationHandOffInput('palette', editor.doc.id, blockIds, text)
            )
            .then(() => {
              notify.success({
                title: `Started ${automation.name}`,
                actions: [
                  {
                    key: 'open',
                    label: 'Open Automations',
                    onClick: () => workbench.open('/automations'),
                  },
                ],
              });
            })
            .catch(err => {
              console.error(err);
              notify.error({
                title: "Couldn't start the automation",
                message: err instanceof Error ? err.message : String(err),
              });
            });
        },
      })
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [editor, active, enabled, automations, automationsService, workbench]);
}
