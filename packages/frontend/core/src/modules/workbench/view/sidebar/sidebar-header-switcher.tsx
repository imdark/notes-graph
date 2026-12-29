import { RadioGroup } from '@notesgraph/component';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback } from 'react';

import { ViewService } from '../../services/view';
import { ViewSidebarTabIconTarget } from '../view-islands';
import * as styles from './sidebar-header-switcher.css';

const TAB_WIDTH = 24;
const PADDING = 4;
/** What the narrowest side panel (320px) leaves beside its close button. */
const MIN_ROOM = 228;

/** The gap between tabs: 8px, less when that would push the button out. */
const tabGap = (tabs: number) => {
  const room = MIN_ROOM - 2 * PADDING - tabs * TAB_WIDTH;
  return Math.min(8, Math.max(0, Math.floor(room / Math.max(1, tabs - 1))));
};

// provide a switcher for active extensions
// will be used in global top header (MacOS) or sidebar (Windows)
export const SidebarHeaderSwitcher = () => {
  const view = useService(ViewService).view;
  const tabs = useLiveData(view.sidebarTabs$);
  const activeTab = useLiveData(view.activeSidebarTab$);

  const tabItems = tabs.map(tab => ({
    value: tab.id,
    label: (
      <ViewSidebarTabIconTarget
        className={styles.iconContainer}
        viewId={view.id}
        tabId={tab.id}
      />
    ),
    testId: `sidebar-tab-${tab.id}`,
    style: { padding: 0, fontSize: 20, width: TAB_WIDTH },
  }));

  const handleActiveTabChange = useCallback(
    (tabId: string) => {
      view.activeSidebarTab(tabId);
    },
    [view]
  );

  return tabItems.length ? (
    <RadioGroup
      iconMode
      borderRadius={8}
      itemHeight={24}
      padding={PADDING}
      gap={tabGap(tabItems.length)}
      items={tabItems}
      value={activeTab?.id}
      onChange={handleActiveTabChange}
    />
  ) : null;
};
