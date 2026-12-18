import { CodeBlockIcon, PlusIcon, ToolIcon } from '@blocksuite/icons/rc';
import { IconButton } from '@notesgraph/component';
import {
  AgentRunsStore,
  AiSessionsService,
  currentSessions,
  FleetService,
  groupSessions,
  type SessionRow,
  TerminalService,
} from '@notesgraph/core/modules/agents';
import { MenuItem } from '@notesgraph/core/modules/app-sidebar/views';
import { NavigationPanelService } from '@notesgraph/core/modules/navigation-panel';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { CollapsibleSection } from '../../layouts/collapsible-section';
import { NavigationPanelEmptySection } from '../../layouts/empty-section';
import { NewSessionDialog } from './new-session-dialog';
import * as styles from './styles.css';

/** A row's tooltip: all of what it shows, and where it runs. */
const rowTip = (row: SessionRow) =>
  [
    row.title,
    row.detail,
    row.kind === 'ai'
      ? `running in a terminal${row.session.cwd ? ` in ${row.session.cwd}` : ''}; click to see it`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * What is going on the workspace's machines now, under the machine each is
 * on: agent runs and terminal sessions, each a click from its log or its
 * screen on the Agents page, the `wf ai` sessions running in people's own
 * terminals (their screens too, over a direct channel to the machine), and
 * "+" to start another.
 * A new sidebar section starts collapsed (see
 * NavigationPanelService.collapsed$), which is what this one wants: the
 * lists are only asked for while it is open.
 */
export const NavigationPanelSessions = () => {
  const navigationPanelService = useService(NavigationPanelService);
  const agentRunsStore = useService(AgentRunsStore);
  const terminalService = useService(TerminalService);
  const aiSessionsService = useService(AiSessionsService);
  const fleet = useService(FleetService);
  const workbench = useService(WorkbenchService).workbench;
  const path = useMemo(() => ['sessions'], []);
  const collapsed = useLiveData(navigationPanelService.collapsed$(path));
  const [starting, setStarting] = useState(false);

  const runs = useLiveData(
    useMemo(() => agentRunsStore.watchRuns(), [agentRunsStore])
  );
  const terminals = useLiveData(terminalService.sessions$);
  const aiSessions = useLiveData(aiSessionsService.sessions$);
  const devices = useLiveData(fleet.devices$);
  useEffect(() => {
    if (collapsed) return;
    // The machines' names, for the groups.
    fleet.ensureLoaded().catch(() => {});
    const stops = [terminalService.follow(), aiSessionsService.follow()];
    return () => stops.forEach(stop => stop());
  }, [aiSessionsService, collapsed, fleet, terminalService]);
  const groups = useMemo(
    () => groupSessions(currentSessions(runs, terminals, aiSessions), devices),
    [aiSessions, devices, runs, terminals]
  );

  const open = useCallback(
    (row: SessionRow) => {
      if (row.kind === 'run') {
        // An automation's run has no log of its own here.
        workbench.open(
          row.run.kind === 'automation'
            ? '/automations'
            : `/agents?job=${encodeURIComponent(row.run.id)}`
        );
      } else if (row.kind === 'terminal') {
        // The terminal on the Agents page attaches to it.
        terminalService.wanted$.setValue(row.session);
        workbench.open('/agents');
      } else {
        // The same terminal reaches it on its own machine.
        terminalService.wantedAi$.setValue(row.session);
        workbench.open('/agents');
      }
    },
    [terminalService, workbench]
  );

  return (
    <CollapsibleSection
      path={path}
      testId="navigation-panel-sessions"
      title="Sessions"
      actions={
        <>
          <IconButton
            data-testid="navigation-panel-bar-add-session-button"
            onClick={() => setStarting(true)}
            size="16"
            tooltip="Start new session"
            aria-label="Start new session"
          >
            <PlusIcon />
          </IconButton>
          {/* Here, not in the content: that is unmounted while collapsed. */}
          {starting ? (
            <NewSessionDialog onClose={() => setStarting(false)} />
          ) : null}
        </>
      }
      contentStyle={{ padding: '6px 8px 0 8px' }}
    >
      {groups.length === 0 ? (
        <NavigationPanelEmptySection
          icon={ToolIcon}
          message="No sessions are running"
          messageTestId="navigation-panel-sessions-empty"
          actionText="Start new session"
          onActionClick={() => setStarting(true)}
        />
      ) : (
        groups.map(group => (
          <div
            key={group.key}
            role="group"
            aria-label={group.name}
            data-testid="navigation-panel-session-group"
          >
            <div className={styles.group}>{group.name}</div>
            {group.rows.map(row => (
              <MenuItem
                key={row.id}
                icon={row.kind === 'run' ? <ToolIcon /> : <CodeBlockIcon />}
                onClick={() => open(row)}
                data-testid={`navigation-panel-session-${row.kind}`}
                title={rowTip(row)}
              >
                <span className={styles.row}>
                  <span className={styles.title}>{row.title}</span>
                  {row.detail ? (
                    <span className={styles.detail}>{row.detail}</span>
                  ) : null}
                </span>
              </MenuItem>
            ))}
          </div>
        ))
      )}
    </CollapsibleSection>
  );
};
