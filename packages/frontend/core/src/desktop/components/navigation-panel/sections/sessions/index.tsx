import { CodeBlockIcon, PlusIcon, ToolIcon } from '@blocksuite/icons/rc';
import { IconButton } from '@notesgraph/component';
import {
  AgentRunsStore,
  currentSessions,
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

/**
 * What is going on the workspace's machines now: agent runs and terminal
 * sessions, each a click from its log or its screen on the Agents page, and
 * "+" to start another. A new sidebar section starts collapsed (see
 * NavigationPanelService.collapsed$), which is what this one wants: the
 * terminal list is only asked for while it is open.
 */
export const NavigationPanelSessions = () => {
  const navigationPanelService = useService(NavigationPanelService);
  const agentRunsStore = useService(AgentRunsStore);
  const terminalService = useService(TerminalService);
  const workbench = useService(WorkbenchService).workbench;
  const path = useMemo(() => ['sessions'], []);
  const collapsed = useLiveData(navigationPanelService.collapsed$(path));
  const [starting, setStarting] = useState(false);

  const runs = useLiveData(
    useMemo(() => agentRunsStore.watchRuns(), [agentRunsStore])
  );
  const terminals = useLiveData(terminalService.sessions$);
  useEffect(
    () => (collapsed ? undefined : terminalService.follow()),
    [collapsed, terminalService]
  );
  const rows = useMemo(
    () => currentSessions(runs, terminals),
    [runs, terminals]
  );

  const open = useCallback(
    (row: SessionRow) => {
      if (row.kind === 'run') {
        workbench.open(`/agents?job=${encodeURIComponent(row.run.id)}`);
      } else {
        // The terminal on the Agents page attaches to it.
        terminalService.wanted$.setValue(row.session);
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
      {rows.length === 0 ? (
        <NavigationPanelEmptySection
          icon={ToolIcon}
          message="No sessions are running"
          messageTestId="navigation-panel-sessions-empty"
          actionText="Start new session"
          onActionClick={() => setStarting(true)}
        />
      ) : (
        rows.map(row => (
          <MenuItem
            key={row.id}
            icon={row.kind === 'run' ? <ToolIcon /> : <CodeBlockIcon />}
            onClick={() => open(row)}
            data-testid={`navigation-panel-session-${row.kind}`}
            title={row.detail ? `${row.title} · ${row.detail}` : row.title}
          >
            <span className={styles.row}>
              <span className={styles.title}>{row.title}</span>
              {row.detail ? (
                <span className={styles.detail}>{row.detail}</span>
              ) : null}
            </span>
          </MenuItem>
        ))
      )}
    </CollapsibleSection>
  );
};
