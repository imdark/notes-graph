import {
  ChatPanelIcon,
  EmailIcon,
  FileIconRssIcon,
  FolderIcon,
  GoogleIcon,
  PlusIcon,
  TagsIcon,
  WebIcon,
  YoutubeIcon,
} from '@blocksuite/icons/rc';
import { IconButton, Menu, MenuItem, notify } from '@notesgraph/component';
import { RenameModal } from '@notesgraph/component/rename-modal';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { NavigationPanelService } from '@notesgraph/core/modules/navigation-panel';
import {
  VirtualViewsService,
  WEB_SEARCH_VIEW_TYPE,
  WHATSAPP_REFRESH_MS,
  WHATSAPP_VIEW_TYPE,
} from '@notesgraph/core/modules/virtual-views';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useServices } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { CollapsibleSection } from '../../layouts/collapsible-section';
import { NavigationPanelVirtualViewNode } from '../../nodes/virtual-view';
import { NavigationPanelTreeRoot } from '../../tree';
import { EmailAddModal } from './email-add-modal';
import { TrackerAddModal } from './tracker-add-modal';
import { WhatsAppAddModal } from './whatsapp-add-modal';
import { WhatsAppChatModal } from './whatsapp-chat-modal';

/** How often an open app looks for saved web searches that are due. */
const WEB_SEARCH_CHECK_MS = 30 * 60 * 1000;

export const NavigationPanelVirtualViews = () => {
  const t = useI18n();
  const { virtualViewsService, navigationPanelService, featureFlagService } =
    useServices({
      VirtualViewsService,
      NavigationPanelService,
      FeatureFlagService,
    });
  const whatsAppEnabled = useLiveData(
    featureFlagService.flags.enable_whatsapp_view.$
  );
  const webSearchEnabled = useLiveData(
    featureFlagService.flags.enable_web_search_view.$
  );
  const [whatsAppOpen, setWhatsAppOpen] = useState(false);
  const openChat = useLiveData(virtualViewsService.openChat$);
  const path = useMemo(() => ['virtual-views'], []);
  const collapsed = useLiveData(navigationPanelService.collapsed$(path));
  // Which source type we're adding, or null when not adding.
  const [addingType, setAddingType] = useState<
    'youtube' | 'rss' | 'slack' | typeof WEB_SEARCH_VIEW_TYPE | null
  >(null);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [emailMode, setEmailMode] = useState<
    'imap' | 'gmail' | 'gdrive' | null
  >(null);
  const views = useLiveData(virtualViewsService.views.views$);

  const handleAdd = useCallback(
    (input: string) => {
      const type = addingType;
      if (!type || !input.trim()) return;
      virtualViewsService.addView(type, input.trim()).catch(error => {
        console.error(error);
        notify.error({
          title: t['com.notesgraph.virtualViews.add-error'](),
          message: error instanceof Error ? error.message : undefined,
        });
      });
      navigationPanelService.setCollapsed(path, false);
    },
    [addingType, navigationPanelService, path, t, virtualViewsService]
  );

  useEffect(() => {
    if (collapsed) setAddingType(null);
  }, [collapsed]);

  // Keep channels fresh: crawl any view not synced recently when the sidebar
  // section first mounts (the "live" part).
  useEffect(() => {
    virtualViewsService.refreshStale().catch(console.error);
  }, [virtualViewsService]);

  // WhatsApp changes by the minute: while the sidebar shows a WhatsApp view,
  // read it again every couple of minutes (refreshStale skips fresh ones).
  const hasWhatsApp = (views ?? []).some(
    view => view.type === WHATSAPP_VIEW_TYPE
  );
  const hasWebSearch = (views ?? []).some(
    view => view.type === WEB_SEARCH_VIEW_TYPE
  );
  useEffect(() => {
    if (!hasWebSearch) return;
    const timer = setInterval(() => {
      virtualViewsService.refreshWebSearches().catch(console.error);
    }, WEB_SEARCH_CHECK_MS);
    return () => clearInterval(timer);
  }, [hasWebSearch, virtualViewsService]);

  useEffect(() => {
    if (!hasWhatsApp) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      virtualViewsService.refreshStale().catch(console.error);
    }, WHATSAPP_REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasWhatsApp, virtualViewsService]);

  return (
    <CollapsibleSection
      path={path}
      testId="navigation-panel-virtual-views"
      title={t['com.notesgraph.virtualViews.title']()}
      actions={
        <>
          <Menu
            items={
              <>
                <MenuItem
                  prefixIcon={<YoutubeIcon />}
                  onClick={() => setAddingType('youtube')}
                >
                  {t['com.notesgraph.virtualViews.add-youtube']()}
                </MenuItem>
                <MenuItem
                  prefixIcon={<FileIconRssIcon />}
                  onClick={() => setAddingType('rss')}
                >
                  {t['com.notesgraph.virtualViews.add-rss']()}
                </MenuItem>
                <MenuItem
                  prefixIcon={<ChatPanelIcon />}
                  onClick={() => setAddingType('slack')}
                >
                  {t['com.notesgraph.virtualViews.add-slack']()}
                </MenuItem>
                {webSearchEnabled ? (
                  <MenuItem
                    prefixIcon={<WebIcon />}
                    onClick={() => setAddingType(WEB_SEARCH_VIEW_TYPE)}
                    data-testid="virtual-views-add-web-search"
                  >
                    {t['com.notesgraph.virtualViews.add-web-search']()}
                  </MenuItem>
                ) : null}
                {whatsAppEnabled ? (
                  <MenuItem
                    prefixIcon={<ChatPanelIcon />}
                    onClick={() => setWhatsAppOpen(true)}
                    data-testid="virtual-views-add-whatsapp"
                  >
                    {t['com.notesgraph.virtualViews.add-whatsapp']()}
                  </MenuItem>
                ) : null}
                <MenuItem
                  prefixIcon={<TagsIcon />}
                  onClick={() => setTrackerOpen(true)}
                >
                  {t['com.notesgraph.virtualViews.add-tracker']()}
                </MenuItem>
                <MenuItem
                  prefixIcon={<EmailIcon />}
                  onClick={() => setEmailMode('imap')}
                >
                  {t['com.notesgraph.virtualViews.add-imap']()}
                </MenuItem>
                <MenuItem
                  prefixIcon={<GoogleIcon />}
                  onClick={() => setEmailMode('gmail')}
                >
                  {t['com.notesgraph.virtualViews.add-gmail']()}
                </MenuItem>
                <MenuItem
                  prefixIcon={<FolderIcon />}
                  onClick={() => setEmailMode('gdrive')}
                >
                  {t['com.notesgraph.virtualViews.add-gdrive']()}
                </MenuItem>
              </>
            }
          >
            <IconButton
              data-testid="navigation-panel-bar-add-virtual-view-button"
              size="16"
              tooltip={t['com.notesgraph.virtualViews.add-tooltip']()}
            >
              <PlusIcon />
            </IconButton>
          </Menu>
          {addingType && (
            <RenameModal
              open
              onOpenChange={open => {
                if (!open) setAddingType(null);
              }}
              onRename={handleAdd}
              currentName=""
            />
          )}
          <TrackerAddModal open={trackerOpen} onOpenChange={setTrackerOpen} />
          {openChat && (
            <WhatsAppChatModal
              key={`${openChat.viewId}:${openChat.jid}`}
              viewId={openChat.viewId}
              jid={openChat.jid}
              name={openChat.name}
              onClose={() => virtualViewsService.openChat$.setValue(null)}
            />
          )}
          {whatsAppOpen && (
            <WhatsAppAddModal
              open
              onOpenChange={open => {
                setWhatsAppOpen(open);
                if (!open) navigationPanelService.setCollapsed(path, false);
              }}
            />
          )}
          {emailMode && (
            <EmailAddModal
              mode={emailMode}
              open
              onOpenChange={open => {
                if (!open) setEmailMode(null);
              }}
            />
          )}
        </>
      }
    >
      <NavigationPanelTreeRoot
        placeholder={
          <div style={{ fontSize: 12, opacity: 0.6, padding: '4px 8px' }}>
            {t['com.notesgraph.virtualViews.empty']()}
          </div>
        }
      >
        {(views ?? []).map(view => (
          <NavigationPanelVirtualViewNode
            key={view.id}
            viewId={view.id}
            reorderable={false}
            parentPath={path}
          />
        ))}
      </NavigationPanelTreeRoot>
    </CollapsibleSection>
  );
};
