import {
  BookPanelIcon,
  ComputerPanelIcon,
  NotificationIcon,
  PublishIcon,
  SettingsIcon,
} from '@blocksuite/icons/rc';
import {
  IconButton,
  Menu,
  SafeArea,
  startScopedViewTransition,
} from '@notesgraph/component';
import { NotificationList } from '@notesgraph/core/components/notification/list';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { NotificationCountService } from '@notesgraph/core/modules/notification';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { cssVarV2 } from '@toeverything/theme/v2';
import clsx from 'clsx';
import { useCallback, useRef, useState } from 'react';

import { SearchInput, WorkspaceSelector } from '../../components';
import { searchVTScope } from '../../components/search-input/style.css';
import { useGlobalEvent } from '../../hooks/use-global-events';
import * as styles from './styles.css';

/**
 * Contains `Setting`, `Workspace Selector`, `Search`
 * When scrolled:
 *   - combine Setting and Workspace Selector
 *   - hide Search
 */
export const HomeHeader = () => {
  const workspaceDialogService = useService(WorkspaceDialogService);

  const workspaceCardRef = useRef<HTMLDivElement>(null);
  const floatWorkspaceCardRef = useRef<HTMLDivElement>(null);
  const t = useI18n();
  const workbench = useService(WorkbenchService).workbench;
  const notificationCountService = useService(NotificationCountService);
  const notificationCount = useLiveData(notificationCountService.count$);

  const navSearch = useCallback(() => {
    startScopedViewTransition(searchVTScope, () => {
      workbench.open('/search');
    });
  }, [workbench]);

  const [dense, setDense] = useState(false);

  useGlobalEvent(
    'scroll',
    useCallback(() => {
      if (!workspaceCardRef.current || !floatWorkspaceCardRef.current) return;
      const inFlowTop = workspaceCardRef.current.getBoundingClientRect().top;
      const floatTop =
        floatWorkspaceCardRef.current.getBoundingClientRect().top;
      setDense(inFlowTop <= floatTop);
    }, [])
  );

  const openSetting = useCallback(() => {
    workspaceDialogService.open('setting', {
      activeTab: 'appearance',
    });
  }, [workspaceDialogService]);

  const openDeployments = useCallback(() => {
    workbench.open('/deployments');
  }, [workbench]);

  const openMonitoring = useCallback(() => {
    workbench.open('/monitoring');
  }, [workbench]);

  const specsEnabled = useLiveData(
    useService(FeatureFlagService).flags.enable_specs_page.$
  );
  const openSpecs = useCallback(() => {
    workbench.open('/specs');
  }, [workbench]);

  return (
    <>
      <SafeArea top className={styles.root}>
        <div className={styles.headerSettingRow} />
        <div className={styles.wsSelectorAndSearch}>
          <WorkspaceSelector ref={workspaceCardRef} />
          <SearchInput placeholder={t['Quick search']()} onClick={navSearch} />
        </div>
      </SafeArea>
      {/* float */}
      <SafeArea top className={clsx(styles.root, styles.float, { dense })}>
        <WorkspaceSelector
          className={styles.floatWsSelector}
          ref={floatWorkspaceCardRef}
        />
        <Menu items={<NotificationList />}>
          <div
            style={{
              position: 'relative',
              lineHeight: 0,
              color: cssVarV2.icon.primary,
            }}
          >
            <NotificationIcon width={28} height={28} />
            {notificationCount > 0 && (
              <div
                className={styles.notificationBadge}
                style={{
                  fontSize: notificationCount > 99 ? '8px' : '12px',
                }}
              >
                {notificationCount > 99 ? '99+' : notificationCount}
              </div>
            )}
          </div>
        </Menu>
        <IconButton
          style={{ transition: 'none' }}
          onClick={openDeployments}
          size={28}
          icon={<PublishIcon />}
          aria-label="Deployments"
          data-testid="deployments-button"
        />
        <IconButton
          style={{ transition: 'none' }}
          onClick={openMonitoring}
          size={28}
          icon={<ComputerPanelIcon />}
          aria-label="Monitoring"
          data-testid="monitoring-button"
        />
        {specsEnabled ? (
          <IconButton
            style={{ transition: 'none' }}
            onClick={openSpecs}
            size={28}
            icon={<BookPanelIcon />}
            aria-label="Specs"
            data-testid="specs-button"
          />
        ) : null}
        <IconButton
          style={{ transition: 'none' }}
          onClick={openSetting}
          size={28}
          icon={<SettingsIcon />}
          data-testid="settings-button"
        />
      </SafeArea>
    </>
  );
};
