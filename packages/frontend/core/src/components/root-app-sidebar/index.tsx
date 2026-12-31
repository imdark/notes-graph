// Import is already correct, no changes needed
import {
  AiOutlineIcon,
  AllDocsIcon,
  BookPanelIcon,
  ComputerPanelIcon,
  DuplicateIcon,
  ExportIcon,
  FlashPanelIcon,
  ImportIcon,
  JournalIcon,
  LockIcon,
  PlanetPanelIcon,
  PublishIcon,
  SettingsIcon,
  ToolIcon,
} from '@blocksuite/icons/rc';
import type { Store } from '@blocksuite/notesgraph/store';
import { ZipTransformer } from '@blocksuite/notesgraph/widgets/linked-doc';
import { notify } from '@notesgraph/component';
import { NotesGraphLogoIcon } from '@notesgraph/component/brand';
import { useAsyncCallback } from '@notesgraph/core/components/hooks/notesgraph-async-hooks';
import {
  AgentExecutorService,
  AgentRunsStore,
  LinkedRunsService,
} from '@notesgraph/core/modules/agents';
import {
  OPERATIONS_SECTION_ID,
  shownLinks,
  type SidebarButton,
  SidebarLayoutService,
  type SidebarPanel,
  type SidebarSection,
  type SidebarTopEntry,
} from '@notesgraph/core/modules/app-sidebar';
import {
  AddPageButton,
  AppDownloadButton,
  AppSidebar,
  MenuItem,
  MenuLinkItem,
  QuickSearchInput,
  SidebarContainer,
  SidebarScrollableContainer,
} from '@notesgraph/core/modules/app-sidebar/views';
import { ExternalMenuLinkItem } from '@notesgraph/core/modules/app-sidebar/views/menu-item/external-menu-link-item';
import { ServerService } from '@notesgraph/core/modules/cloud';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import {
  getNotesGraphWorkspaceSchema,
  type Workspace,
  WorkspaceService,
} from '@notesgraph/core/modules/workspace';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService, useServices } from '@notesgraph/infra';
import { track } from '@notesgraph/track';
import { cssVarV2 } from '@toeverything/theme/v2';
import type { ComponentType, ReactElement } from 'react';
import { memo, useCallback, useEffect, useMemo } from 'react';

import {
  CollapsibleSection,
  NavigationPanelCollections,
  NavigationPanelFavorites,
  NavigationPanelMigrationFavorites,
  NavigationPanelNotes,
  NavigationPanelProjects,
  NavigationPanelSessions,
  NavigationPanelTags,
  NavigationPanelVirtualViews,
} from '../../desktop/components/navigation-panel';
import { useDuplicateGroups } from '../../desktop/pages/workspace/duplicates/use-duplicate-groups';
import { CMDKQuickSearchService } from '../../modules/quicksearch/services/cmdk';
import { WorkbenchService } from '../../modules/workbench';
import { WorkspaceNavigator } from '../workspace-selector';
import { SidebarDocLink } from './doc-link';
import {
  bottomContainer,
  pinnedSection as pinnedSectionStyle,
  quickSearch,
  quickSearchAndNewPage,
  workspaceAndUserWrapper,
  workspaceWrapper,
} from './index.css';
import { InviteMembersButton } from './invite-members-button';
import { AppSidebarJournalButton } from './journal-button';
import { NetworkStatus } from './network-status';
import { SidebarAudioPlayer } from './sidebar-audio-player';
import { TemplateDocEntrance } from './template-doc-entrance';
import { TrashButton } from './trash-button';
import { UpdaterButton } from './updater-button';
import UserInfo from './user-info';

export type RootAppSidebarProps = {
  isPublicWorkspace: boolean;
  onOpenSettingModal: () => void;
  currentWorkspace: Workspace;
  openPage: (pageId: string) => void;
  createPage: () => Store;
  paths: {
    all: (workspaceId: string) => string;
    trash: (workspaceId: string) => string;
    shared: (workspaceId: string) => string;
  };
};

const AllDocsButton = () => {
  const t = useI18n();
  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const allPageActive = useLiveData(
    workbench.location$.selector(location => location.pathname === '/all')
  );

  return (
    <MenuLinkItem icon={<AllDocsIcon />} active={allPageActive} to={'/all'}>
      <span data-testid="all-pages">
        {t['com.notesgraph.workspaceSubPath.all']()}
      </span>
    </MenuLinkItem>
  );
};

const GraphButton = () => {
  const t = useI18n();
  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const graphActive = useLiveData(
    workbench.location$.selector(location => location.pathname === '/graph')
  );

  return (
    <MenuLinkItem
      icon={<NotesGraphLogoIcon />}
      active={graphActive}
      to={'/graph'}
    >
      <span data-testid="graph">
        {t['com.notesgraph.workspaceSubPath.graph']()}
      </span>
    </MenuLinkItem>
  );
};

const DiscoverButton = () => {
  const t = useI18n();
  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const discoverActive = useLiveData(
    workbench.location$.selector(location => location.pathname === '/discover')
  );

  return (
    <MenuLinkItem
      icon={<PlanetPanelIcon />}
      active={discoverActive}
      to={'/discover'}
    >
      <span data-testid="discover">{t['com.notesgraph.discover.title']()}</span>
    </MenuLinkItem>
  );
};

const DuplicatesButton = () => {
  const t = useI18n();
  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const duplicatesActive = useLiveData(
    workbench.location$.selector(
      location => location.pathname === '/duplicates'
    )
  );
  const count = useDuplicateGroups().length;

  // A background job: only surface the entry when there's something to dedup.
  if (count === 0) return null;

  return (
    <MenuLinkItem
      icon={<DuplicateIcon />}
      active={duplicatesActive}
      to={'/duplicates'}
    >
      <span
        data-testid="duplicates"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
        }}
      >
        {t['com.notesgraph.duplicates.title']()}
        <span
          style={{
            marginLeft: 'auto',
            minWidth: 18,
            height: 18,
            padding: '0 6px',
            borderRadius: 999,
            fontSize: 11,
            lineHeight: '18px',
            textAlign: 'center',
            background: cssVarV2('button/primary'),
            color: cssVarV2('button/pureWhiteText'),
          }}
        >
          {count}
        </span>
      </span>
    </MenuLinkItem>
  );
};

/** How often to check runs that say running against how they really ended. */
const RECONCILE_RUNS_MS = 30_000;

const useRunningCount = () => {
  const runsStore = useService(AgentRunsStore);
  return useLiveData(
    useMemo(
      () =>
        runsStore
          .watchRuns()
          .map(runs => runs.filter(run => run.status === 'running').length),
      [runsStore]
    )
  );
};

/** How often the device jobs this browser has no run for are looked for. */
const ADOPT_RUNS_MS = 60_000;

/**
 * Runs this browser didn't start (an agent's subtask, another device's run,
 * an automation's) and ones whose start went unanswered: take them on, so
 * they and their questions show on the Agents page. See adoptRemoteRuns.
 */
const RunAdopter = () => {
  const executor = useService(AgentExecutorService);
  useEffect(() => {
    const adopt = () => {
      executor.adoptRemoteRuns().catch(() => {
        // Best effort: the next pass tries again.
      });
    };
    adopt();
    const id = setInterval(adopt, ADOPT_RUNS_MS);
    return () => clearInterval(id);
  }, [executor]);
  return null;
};

/**
 * A run whose tab closed mid-way would say running forever; while any do,
 * check now and then whether they have in fact ended. Mounted on its own so
 * it keeps going when the Agents button is hidden or its section collapsed.
 */
const RunReconciler = () => {
  const running = useRunningCount();
  const executor = useService(AgentExecutorService);
  const linkedRuns = useService(LinkedRunsService);
  useEffect(() => {
    if (running === 0) return;
    const reconcile = () => {
      // Best effort both: the next pass tries again.
      executor.reconcileRuns().catch(() => {});
      // Plans and automations started on a line: settled from the server.
      linkedRuns.reconcile().catch(() => {});
    };
    reconcile();
    const id = setInterval(reconcile, RECONCILE_RUNS_MS);
    return () => clearInterval(id);
  }, [executor, linkedRuns, running]);

  return null;
};

const AgentsButton = () => {
  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const agentsActive = useLiveData(
    workbench.location$.selector(location => location.pathname === '/agents')
  );
  const running = useRunningCount();

  return (
    <MenuLinkItem icon={<ToolIcon />} active={agentsActive} to={'/agents'}>
      <span
        data-testid="agents"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
        }}
      >
        Agents
        {running > 0 ? (
          <span
            title={`${running} running`}
            style={{
              marginLeft: 'auto',
              minWidth: 18,
              height: 18,
              padding: '0 6px',
              borderRadius: 999,
              fontSize: 11,
              lineHeight: '18px',
              textAlign: 'center',
              background: cssVarV2('button/primary'),
              color: cssVarV2('button/pureWhiteText'),
            }}
          >
            {running}
          </span>
        ) : null}
      </span>
    </MenuLinkItem>
  );
};

/** Features ready to merge and deploy; see DeploymentsView. */
const DeploymentsButton = () => {
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(
      location => location.pathname === '/deployments'
    )
  );
  return (
    <MenuLinkItem icon={<PublishIcon />} active={active} to={'/deployments'}>
      <span data-testid="deployments">Deployments</span>
    </MenuLinkItem>
  );
};

/** What the running release does, spec by spec; see SpecsView. */
const SpecsButton = () => {
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_specs_page.$
  );
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(
      location =>
        location.pathname === '/specs' ||
        location.pathname.startsWith('/specs/')
    )
  );
  if (!enabled) return null;
  return (
    <MenuLinkItem icon={<BookPanelIcon />} active={active} to={'/specs'}>
      <span data-testid="specs">Specs</span>
    </MenuLinkItem>
  );
};

/** Registry machines' health and monitors; see MonitoringView. */
const MonitoringButton = () => {
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(
      location => location.pathname === '/monitoring'
    )
  );
  return (
    <MenuLinkItem
      icon={<ComputerPanelIcon />}
      active={active}
      to={'/monitoring'}
    >
      <span data-testid="monitoring">Monitoring</span>
    </MenuLinkItem>
  );
};

/** Code that runs on triggers and around agent runs; see AutomationsView. */
const AutomationsButton = () => {
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(
      location => location.pathname === '/automations'
    )
  );
  return (
    <MenuLinkItem icon={<FlashPanelIcon />} active={active} to={'/automations'}>
      <span data-testid="automations">Automations</span>
    </MenuLinkItem>
  );
};

/** The workspace's API keys and tokens; see SecretsView. */
const SecretsButton = () => {
  const workbench = useService(WorkbenchService).workbench;
  const active = useLiveData(
    workbench.location$.selector(location => location.pathname === '/secrets')
  );
  return (
    <MenuLinkItem icon={<LockIcon />} active={active} to={'/secrets'}>
      <span data-testid="secrets">Secrets</span>
    </MenuLinkItem>
  );
};

const AIChatButton = () => {
  const t = useI18n();
  const featureFlagService = useService(FeatureFlagService);
  const serverService = useService(ServerService);
  const serverFeatures = useLiveData(serverService.server.features$);
  const enableAI = useLiveData(featureFlagService.flags.enable_ai.$);

  const { workbenchService } = useServices({
    WorkbenchService,
  });
  const workbench = workbenchService.workbench;
  const aiChatActive = useLiveData(
    workbench.location$.selector(location => location.pathname === '/chat')
  );

  if (!enableAI || !serverFeatures?.copilot) {
    return null;
  }

  return (
    <MenuLinkItem icon={<AiOutlineIcon />} active={aiChatActive} to={'/chat'}>
      <span data-testid="ai-chat">
        {t['com.notesgraph.workspaceSubPath.chat']()}
      </span>
    </MenuLinkItem>
  );
};

const LINK_BUTTONS: Record<SidebarButton, ComponentType> = {
  graph: GraphButton,
  discover: DiscoverButton,
  journals: AppSidebarJournalButton,
  agents: AgentsButton,
  automations: AutomationsButton,
  deployments: DeploymentsButton,
  specs: SpecsButton,
  monitoring: MonitoringButton,
  secrets: SecretsButton,
};

const FavoritesPanel = () => (
  <>
    <NavigationPanelFavorites />
    <NavigationPanelMigrationFavorites />
  </>
);

const PANELS: Record<SidebarPanel, ComponentType> = {
  notes: NavigationPanelNotes,
  favorites: FavoritesPanel,
  tags: NavigationPanelTags,
  collections: NavigationPanelCollections,
  projects: NavigationPanelProjects,
};

const SidebarItems = ({ items }: { items: SidebarTopEntry[] }) =>
  items.map(item => {
    if (item.type === 'section') {
      return (
        <CollapsibleSection
          key={`section:${item.id}`}
          path={['top-section', item.id]}
          defaultCollapsed={false}
          title={item.title}
          testId={`sidebar-top-section-${item.id}`}
          className={pinnedSectionStyle}
          contentStyle={{ padding: '6px 6px 0 6px' }}
        >
          <SidebarItems items={item.items} />
        </CollapsibleSection>
      );
    }
    if (item.type === 'doc') {
      return <SidebarDocLink key={`doc:${item.id}`} docId={item.id} />;
    }
    const Button = LINK_BUTTONS[item.id];
    return <Button key={`link:${item.id}`} />;
  });

const SidebarSectionView = ({
  section,
  pinned,
}: {
  section: SidebarSection;
  /** Shown in the top area, which doesn't scroll, rather than below it. */
  pinned?: boolean;
}) => {
  if (section.kind === 'panel') {
    const Panel = PANELS[section.id];
    return <Panel />;
  }
  return (
    <CollapsibleSection
      path={
        section.id === OPERATIONS_SECTION_ID
          ? ['operations']
          : ['custom-section', section.id]
      }
      defaultCollapsed={false}
      title={section.title}
      testId={`sidebar-section-${section.id}`}
      className={pinned ? pinnedSectionStyle : undefined}
      contentStyle={{ padding: pinned ? '6px 6px 0 6px' : '6px 8px 0 8px' }}
    >
      <SidebarItems items={section.items} />
    </CollapsibleSection>
  );
};

/**
 * This is for the whole notesgraph app sidebar.
 * This component wraps the app sidebar in `@notesgraph/component` with logic and data.
 *
 */
export const RootAppSidebar = memo((): ReactElement => {
  const { workbenchService } = useServices({
    WorkbenchService,
  });

  const t = useI18n();
  const sidebarLayoutService = useService(SidebarLayoutService);
  const layout = useLiveData(sidebarLayoutService.layout$);
  const editorEnabled = useLiveData(sidebarLayoutService.editorEnabled$);
  const agentsShown = useMemo(() => shownLinks(layout).has('agents'), [layout]);
  // Without the layout editor, Operations keeps its old place up top, in
  // reach however far the notes tree is scrolled.
  const pinnedSection = editorEnabled
    ? undefined
    : layout.sections.find(s => s.id === OPERATIONS_SECTION_ID);
  const scrollingSections = layout.sections.filter(s => s !== pinnedSection);
  const showSessions = useLiveData(
    useService(FeatureFlagService).flags.enable_sidebar_sessions.$
  );
  const workspaceDialogService = useService(WorkspaceDialogService);
  const workspace = useService(WorkspaceService).workspace;
  const workbench = workbenchService.workbench;
  const workspaceSelectorOpen = useLiveData(workbench.workspaceSelectorOpen$);

  const onWorkspaceSelectorOpenChange = useCallback(
    (open: boolean) => {
      workbench.setWorkspaceSelectorOpen(open);
    },
    [workbench]
  );

  const showSearch = useLiveData(
    useService(FeatureFlagService).flags.enable_sidebar_search.$
  );
  const cmdkQuickSearchService = useService(CMDKQuickSearchService);
  const onOpenQuickSearchModal = useCallback(() => {
    cmdkQuickSearchService.toggle();
    track.$.navigationPanel.$.quickSearch();
  }, [cmdkQuickSearchService]);

  const onOpenSettingModal = useCallback(() => {
    workspaceDialogService.open('setting', {
      activeTab: 'appearance',
    });
    track.$.navigationPanel.$.openSettings();
  }, [workspaceDialogService]);

  const handleOpenDocs = useCallback(
    (result: {
      docIds: string[];
      entryId?: string;
      isWorkspaceFile?: boolean;
    }) => {
      const { docIds, entryId, isWorkspaceFile } = result;
      // If the imported file is a workspace file, open the entry page.
      if (isWorkspaceFile && entryId) {
        workbench.openDoc(entryId);
      } else if (!docIds.length) {
        return;
      }
      // Open all the docs when there are multiple docs imported.
      if (docIds.length > 1) {
        workbench.openAll();
      } else {
        // Otherwise, open the only doc.
        workbench.openDoc(docIds[0]);
      }
    },
    [workbench]
  );

  const onOpenImportModal = useCallback(() => {
    track.$.navigationPanel.importModal.open();
    workspaceDialogService.open('import', undefined, payload => {
      if (!payload) {
        return;
      }
      handleOpenDocs(payload);
    });
  }, [workspaceDialogService, handleOpenDocs]);

  const handleExportWorkspace = useAsyncCallback(async () => {
    try {
      const collection = workspace.docCollection;
      const allDocs = Array.from(collection.docs.values());
      await Promise.all(
        allDocs.map(doc => {
          doc.load();
          return workspace.engine.doc.waitForDocLoaded(doc.id);
        })
      );
      const docs = allDocs.map(doc => doc.getStore());
      await ZipTransformer.exportDocs(
        collection,
        getNotesGraphWorkspaceSchema(),
        docs
      );
      notify.success({ title: t['Export success']() });
    } catch (err) {
      notify.error({
        title: t['Export failed'](),
        message: err instanceof Error ? err.message : undefined,
      });
    }
  }, [workspace, t]);

  return (
    <AppSidebar>
      <SidebarContainer>
        <div className={workspaceAndUserWrapper}>
          <div className={workspaceWrapper}>
            <WorkspaceNavigator
              showEnableCloudButton
              showSyncStatus
              open={workspaceSelectorOpen}
              onOpenChange={onWorkspaceSelectorOpenChange}
              dense
            />
          </div>
          <UserInfo />
        </div>
        <div className={quickSearchAndNewPage}>
          {showSearch ? (
            <QuickSearchInput
              className={quickSearch}
              data-testid="slider-bar-quick-search-button"
              onClick={onOpenQuickSearchModal}
            />
          ) : null}
          <AddPageButton />
        </div>
        <RunReconciler />
        <RunAdopter />
        <AllDocsButton />
        <SidebarItems items={layout.links} />
        <DuplicatesButton />
        <MenuItem
          data-testid="slider-bar-workspace-setting-button"
          icon={<SettingsIcon />}
          onClick={onOpenSettingModal}
        >
          <span data-testid="settings-modal-trigger">
            {t['com.notesgraph.settingSidebar.title']()}
          </span>
        </MenuItem>
        {pinnedSection ? (
          <SidebarSectionView section={pinnedSection} pinned />
        ) : null}
      </SidebarContainer>
      <SidebarScrollableContainer>
        {showSessions && agentsShown && <NavigationPanelSessions />}
        {scrollingSections.map(section => (
          <SidebarSectionView key={section.id} section={section} />
        ))}
        <NavigationPanelVirtualViews />
        <CollapsibleSection
          path={['others']}
          title={t['com.notesgraph.rootAppSidebar.others']()}
          contentStyle={{ padding: '6px 8px 0 8px' }}
        >
          <AIChatButton />
          <TrashButton />
          <MenuItem
            data-testid="slider-bar-import-button"
            icon={<ImportIcon />}
            onClick={onOpenImportModal}
          >
            <span data-testid="import-modal-trigger">{t['Import']()}</span>
          </MenuItem>
          <MenuItem
            data-testid="slider-bar-export-workspace-button"
            icon={<ExportIcon />}
            onClick={handleExportWorkspace}
          >
            <span data-testid="export-workspace-trigger">{t['Export']()}</span>
          </MenuItem>
          <InviteMembersButton />
          <TemplateDocEntrance />
          <ExternalMenuLinkItem
            href="https://notesgraph.com/blog?tag=Release+Note"
            icon={<JournalIcon />}
            label={t['com.notesgraph.app-sidebar.learn-more']()}
          />
        </CollapsibleSection>
      </SidebarScrollableContainer>
      <SidebarContainer className={bottomContainer}>
        <SidebarAudioPlayer />
        <NetworkStatus />
        {BUILD_CONFIG.isElectron ? <UpdaterButton /> : <AppDownloadButton />}
      </SidebarContainer>
    </AppSidebar>
  );
});

RootAppSidebar.displayName = 'memo(RootAppSidebar)';
