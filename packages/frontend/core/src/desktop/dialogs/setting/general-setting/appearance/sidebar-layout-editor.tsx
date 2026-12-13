import {
  ArrowDownSmallIcon,
  ArrowUpSmallIcon,
  CloseIcon,
  ComputerPanelIcon,
  FlashPanelIcon,
  LinkIcon,
  LockIcon,
  PageIcon,
  PlanetPanelIcon,
  PlusIcon,
  PublishIcon,
  TodayIcon,
  ToolIcon,
} from '@blocksuite/icons/rc';
import {
  Button,
  DropIndicator,
  IconButton,
  Input,
  Menu,
  MenuItem,
  useDraggable,
  useDropTarget,
} from '@notesgraph/component';
import { NotesGraphLogoIcon } from '@notesgraph/component/brand';
import { SettingWrapper } from '@notesgraph/component/setting-components';
import {
  addCustomSection,
  addLink,
  addPanel,
  hiddenLinks,
  hiddenPanels,
  type ItemContainer,
  landingIndex,
  moveItem,
  moveSection,
  removeItem,
  removeSection,
  renameSection,
  setSectionDocs,
  type SidebarButton,
  type SidebarItem,
  type SidebarLayout,
  SidebarLayoutService,
  type SidebarPanel,
  type SidebarSection,
  TOP_LINKS,
} from '@notesgraph/core/modules/app-sidebar';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { DocsService } from '@notesgraph/core/modules/doc';
import { DocDisplayMetaService } from '@notesgraph/core/modules/doc-display-meta';
import type { NotesGraphDNDData } from '@notesgraph/core/types/dnd';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { nanoid } from 'nanoid';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

import * as styles from './sidebar-layout-editor.css';

const LINK_ICONS: Record<SidebarButton, ComponentType> = {
  graph: NotesGraphLogoIcon,
  discover: PlanetPanelIcon,
  journals: TodayIcon,
  agents: ToolIcon,
  automations: FlashPanelIcon,
  deployments: PublishIcon,
  monitoring: ComputerPanelIcon,
  secrets: LockIcon,
};

interface EditorContext {
  layout: SidebarLayout;
  update: (change: (layout: SidebarLayout) => SidebarLayout) => void;
  linkLabels: Record<SidebarButton, string>;
  panelLabels: Record<SidebarPanel, string>;
}

const EditorContext = createContext<EditorContext | null>(null);

const useEditor = () => {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('outside SidebarLayoutEditor');
  return ctx;
};

const FROM = { at: 'setting:sidebar-layout' } as const;

/** Where a drop at `edge` of entry `index` puts the dragged entry. */
const slotAt = (index: number, edge: string | null) =>
  edge === 'bottom' ? index + 1 : index;

const DocLabel = ({ docId }: { docId: string }) => {
  const t = useI18n();
  const displayMeta = useService(DocDisplayMetaService);
  const record = useLiveData(useService(DocsService).list.doc$(docId));
  const Icon = useLiveData(displayMeta.icon$(docId));
  const title = useLiveData(displayMeta.title$(docId));
  if (!record) {
    return (
      <>
        <span className={styles.rowIcon}>
          <PageIcon />
        </span>
        <span className={`${styles.rowLabel} ${styles.missing}`}>
          {t['com.notesgraph.appearanceSettings.sidebarLayout.missingPage']()}
        </span>
      </>
    );
  }
  return (
    <>
      <span className={styles.rowIcon}>
        <Icon />
      </span>
      <span className={styles.rowLabel}>{title}</span>
    </>
  );
};

const ItemRow = ({
  item,
  container,
  index,
  count,
}: {
  item: SidebarItem;
  container: ItemContainer;
  index: number;
  count: number;
}) => {
  const t = useI18n();
  const { update, linkLabels } = useEditor();

  const { dragRef, dragHandleRef } = useDraggable<NotesGraphDNDData>(
    () => ({
      data: {
        entity: { type: 'sidebar-item', id: item.id, container, index },
        from: FROM,
      },
    }),
    [item.id, container, index]
  );
  const { dropTargetRef, closestEdge } = useDropTarget<NotesGraphDNDData>(
    () => ({
      canDrop: data =>
        data.source.data.entity?.type === 'sidebar-item' &&
        !(
          data.source.data.entity.container === container &&
          data.source.data.entity.index === index
        ),
      closestEdge: { allowedEdges: ['top', 'bottom'] },
      isSticky: true,
      onDrop: data => {
        const source = data.source.data.entity;
        if (source?.type !== 'sidebar-item') return;
        const slot = slotAt(index, data.closestEdge);
        update(layout =>
          moveItem(
            layout,
            { container: source.container, index: source.index },
            {
              container,
              index: landingIndex(
                source.container === container,
                source.index,
                slot
              ),
            }
          )
        );
      },
    }),
    [container, index, update]
  );

  const step = (by: number) =>
    update(layout =>
      moveItem(layout, { container, index }, { container, index: index + by })
    );

  const Icon = item.type === 'link' ? LINK_ICONS[item.id] : null;

  return (
    <div
      className={styles.row}
      ref={el => {
        dragRef.current = el;
        dropTargetRef.current = el;
      }}
      data-testid="sidebar-layout-item"
    >
      <span
        className={styles.grip}
        ref={dragHandleRef}
        title={t['com.notesgraph.appearanceSettings.sidebarLayout.drag']()}
      />
      {item.type === 'link' && Icon ? (
        <>
          <span className={styles.rowIcon}>
            <Icon />
          </span>
          <span className={styles.rowLabel}>{linkLabels[item.id]}</span>
        </>
      ) : (
        <DocLabel docId={item.id} />
      )}
      <span className={styles.rowActions}>
        <IconButton
          size="16"
          disabled={index === 0}
          onClick={() => step(-1)}
          aria-label={t[
            'com.notesgraph.appearanceSettings.sidebarLayout.moveUp'
          ]()}
        >
          <ArrowUpSmallIcon />
        </IconButton>
        <IconButton
          size="16"
          disabled={index === count - 1}
          onClick={() => step(1)}
          aria-label={t[
            'com.notesgraph.appearanceSettings.sidebarLayout.moveDown'
          ]()}
        >
          <ArrowDownSmallIcon />
        </IconButton>
        <IconButton
          size="16"
          onClick={() => update(layout => removeItem(layout, container, index))}
          aria-label={t[
            'com.notesgraph.appearanceSettings.sidebarLayout.removeItem'
          ]()}
          data-testid="sidebar-layout-remove-item"
        >
          <CloseIcon />
        </IconButton>
      </span>
      <DropIndicator edge={closestEdge} noTerminal />
    </div>
  );
};

/** The gap after the last row (or the whole list when it is empty). */
const ListEnd = ({
  container,
  count,
}: {
  container: ItemContainer;
  count: number;
}) => {
  const t = useI18n();
  const { update } = useEditor();
  const { dropTargetRef, closestEdge } = useDropTarget<NotesGraphDNDData>(
    () => ({
      canDrop: data => data.source.data.entity?.type === 'sidebar-item',
      closestEdge: { allowedEdges: ['top'] },
      onDrop: data => {
        const source = data.source.data.entity;
        if (source?.type !== 'sidebar-item') return;
        update(layout =>
          moveItem(
            layout,
            { container: source.container, index: source.index },
            {
              container,
              index: landingIndex(
                source.container === container,
                source.index,
                count
              ),
            }
          )
        );
      },
    }),
    [container, count, update]
  );
  return (
    <div
      ref={dropTargetRef}
      className={count === 0 ? styles.emptyDrop : styles.tail}
    >
      {count === 0
        ? t['com.notesgraph.appearanceSettings.sidebarLayout.empty']()
        : null}
      <DropIndicator edge={closestEdge} noTerminal />
    </div>
  );
};

const ItemList = ({
  container,
  items,
}: {
  container: ItemContainer;
  items: SidebarItem[];
}) => {
  const t = useI18n();
  const { layout, update, linkLabels } = useEditor();
  const workspaceDialogService = useService(WorkspaceDialogService);
  const hidden = hiddenLinks(layout);

  const choosePages = useCallback(() => {
    const current = items.filter(i => i.type === 'doc').map(i => i.id);
    workspaceDialogService.open('doc-selector', { init: current }, ids => {
      if (!ids) return;
      update(layout => setSectionDocs(layout, container, ids));
    });
  }, [container, items, update, workspaceDialogService]);

  return (
    <>
      <div className={styles.list}>
        {items.map((item, index) => (
          <ItemRow
            key={`${item.type}:${item.id}`}
            item={item}
            container={container}
            index={index}
            count={items.length}
          />
        ))}
        <ListEnd container={container} count={items.length} />
      </div>
      <div className={styles.listActions}>
        <Button
          variant="secondary"
          prefix={<PageIcon />}
          onClick={choosePages}
          data-testid="sidebar-layout-choose-pages"
        >
          {t['com.notesgraph.appearanceSettings.sidebarLayout.choosePages']()}
        </Button>
        {hidden.length > 0 ? (
          <Menu
            items={hidden.map(button => (
              <MenuItem
                key={button}
                onSelect={() =>
                  update(layout => addLink(layout, container, button))
                }
              >
                {linkLabels[button]}
              </MenuItem>
            ))}
          >
            <Button variant="secondary" prefix={<LinkIcon />}>
              {t['com.notesgraph.appearanceSettings.sidebarLayout.addLink']()}
            </Button>
          </Menu>
        ) : null}
      </div>
    </>
  );
};

const SectionTitle = ({ id, title }: { id: string; title: string }) => {
  const t = useI18n();
  const { update } = useEditor();
  const [draft, setDraft] = useState(title);
  const commit = (value: string) => {
    const next = value.trim();
    if (next && next !== title) {
      update(layout => renameSection(layout, id, next));
    } else {
      setDraft(title);
    }
  };
  return (
    <Input
      className={styles.titleInput}
      value={draft}
      onChange={setDraft}
      onEnter={commit}
      onBlur={e => commit(e.currentTarget.value)}
      aria-label={t[
        'com.notesgraph.appearanceSettings.sidebarLayout.sectionName'
      ]()}
      data-testid="sidebar-layout-section-title"
    />
  );
};

const SectionCard = ({
  section,
  index,
  count,
}: {
  section: SidebarSection;
  index: number;
  count: number;
}) => {
  const t = useI18n();
  const { update, panelLabels } = useEditor();

  const { dragRef, dragHandleRef } = useDraggable<NotesGraphDNDData>(
    () => ({
      data: {
        entity: { type: 'sidebar-section', id: section.id, index },
        from: FROM,
      },
    }),
    [section.id, index]
  );
  const { dropTargetRef, closestEdge } = useDropTarget<NotesGraphDNDData>(
    () => ({
      canDrop: data =>
        data.source.data.entity?.type === 'sidebar-section' &&
        data.source.data.entity.index !== index,
      closestEdge: { allowedEdges: ['top', 'bottom'] },
      isSticky: true,
      onDrop: data => {
        const source = data.source.data.entity;
        if (source?.type !== 'sidebar-section') return;
        const slot = slotAt(index, data.closestEdge);
        update(layout =>
          moveSection(
            layout,
            source.index,
            landingIndex(true, source.index, slot)
          )
        );
      },
    }),
    [index, update]
  );

  return (
    <div
      className={styles.card}
      ref={el => {
        dragRef.current = el;
        dropTargetRef.current = el;
      }}
      data-testid={`sidebar-layout-section-${section.id}`}
    >
      <div className={styles.cardHeader}>
        <span
          className={styles.grip}
          ref={dragHandleRef}
          title={t['com.notesgraph.appearanceSettings.sidebarLayout.drag']()}
        />
        {section.kind === 'custom' ? (
          <SectionTitle
            key={section.title}
            id={section.id}
            title={section.title}
          />
        ) : (
          <span className={styles.cardTitle}>
            {panelLabels[section.id]}
            <span className={styles.builtIn}>
              {t['com.notesgraph.appearanceSettings.sidebarLayout.builtIn']()}
            </span>
          </span>
        )}
        <span className={styles.rowActions}>
          <IconButton
            size="16"
            disabled={index === 0}
            onClick={() =>
              update(layout => moveSection(layout, index, index - 1))
            }
            aria-label={t[
              'com.notesgraph.appearanceSettings.sidebarLayout.moveUp'
            ]()}
          >
            <ArrowUpSmallIcon />
          </IconButton>
          <IconButton
            size="16"
            disabled={index === count - 1}
            onClick={() =>
              update(layout => moveSection(layout, index, index + 1))
            }
            aria-label={t[
              'com.notesgraph.appearanceSettings.sidebarLayout.moveDown'
            ]()}
          >
            <ArrowDownSmallIcon />
          </IconButton>
          <IconButton
            size="16"
            onClick={() => update(layout => removeSection(layout, section.id))}
            aria-label={t[
              'com.notesgraph.appearanceSettings.sidebarLayout.removeSection'
            ]()}
            data-testid="sidebar-layout-remove-section"
          >
            <CloseIcon />
          </IconButton>
        </span>
      </div>
      {section.kind === 'custom' ? (
        <ItemList container={section.id} items={section.items} />
      ) : null}
      <DropIndicator edge={closestEdge} noTerminal />
    </div>
  );
};

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className={styles.card} data-testid="sidebar-layout-top-links">
    <div className={styles.cardHeader}>
      <span className={styles.cardTitle}>{title}</span>
    </div>
    {children}
  </div>
);

/**
 * Settings → Appearance editor for the sidebar: drag sections and their rows
 * into order, make sections of your own with the pages and links you want,
 * and take out what you don't use.
 */
export const SidebarLayoutEditor = () => {
  const t = useI18n();
  const service = useService(SidebarLayoutService);
  const layout = useLiveData(service.layout$);
  const customized = useLiveData(service.customized$);

  const update = useCallback(
    (change: (layout: SidebarLayout) => SidebarLayout) =>
      service.update(change),
    [service]
  );

  const linkLabels = useMemo<Record<SidebarButton, string>>(
    () => ({
      graph: t['com.notesgraph.workspaceSubPath.graph'](),
      discover: t['com.notesgraph.discover.title'](),
      journals: t['com.notesgraph.journal.app-sidebar-title'](),
      // These have no translations in the sidebar either.
      agents: 'Agents',
      automations: 'Automations',
      deployments: 'Deployments',
      monitoring: 'Monitoring',
      secrets: 'Secrets',
    }),
    [t]
  );
  const panelLabels = useMemo<Record<SidebarPanel, string>>(
    () => ({
      notes: t['com.notesgraph.appearanceSettings.sidebarNotes.title'](),
      favorites:
        t['com.notesgraph.appearanceSettings.sidebarFavorites.title'](),
      tags: t['com.notesgraph.appearanceSettings.sidebarTags.title'](),
      collections:
        t['com.notesgraph.appearanceSettings.sidebarCollections.title'](),
      projects: t['com.notesgraph.appearanceSettings.sidebarProjects.title'](),
    }),
    [t]
  );

  const ctx = useMemo(
    () => ({ layout, update, linkLabels, panelLabels }),
    [layout, update, linkLabels, panelLabels]
  );
  const panels = hiddenPanels(layout);

  return (
    <EditorContext.Provider value={ctx}>
      <SettingWrapper
        title={t['com.notesgraph.appearanceSettings.sidebarLayout.title']()}
      >
        <div data-testid="sidebar-layout-editor">
          <p className={styles.description}>
            {t['com.notesgraph.appearanceSettings.sidebarLayout.description']()}
          </p>
          <div className={styles.sections}>
            <Group
              title={t[
                'com.notesgraph.appearanceSettings.sidebarLayout.topLinks'
              ]()}
            >
              <ItemList container={TOP_LINKS} items={layout.links} />
            </Group>
            {layout.sections.map((section, index) => (
              <SectionCard
                key={section.id}
                section={section}
                index={index}
                count={layout.sections.length}
              />
            ))}
          </div>
          <div className={styles.footer}>
            <Button
              variant="primary"
              prefix={<PlusIcon />}
              onClick={() =>
                update(layout =>
                  addCustomSection(
                    layout,
                    nanoid(),
                    t[
                      'com.notesgraph.appearanceSettings.sidebarLayout.untitled'
                    ]()
                  )
                )
              }
              data-testid="sidebar-layout-new-section"
            >
              {t[
                'com.notesgraph.appearanceSettings.sidebarLayout.newSection'
              ]()}
            </Button>
            {panels.length > 0 ? (
              <Menu
                items={panels.map(panel => (
                  <MenuItem
                    key={panel}
                    onSelect={() => update(layout => addPanel(layout, panel))}
                  >
                    {panelLabels[panel]}
                  </MenuItem>
                ))}
              >
                <Button
                  variant="secondary"
                  data-testid="sidebar-layout-show-panel"
                >
                  {t[
                    'com.notesgraph.appearanceSettings.sidebarLayout.showSection'
                  ]()}
                </Button>
              </Menu>
            ) : null}
            {customized ? (
              <Button variant="plain" onClick={() => service.reset()}>
                {t['com.notesgraph.appearanceSettings.sidebarLayout.reset']()}
              </Button>
            ) : null}
          </div>
        </div>
      </SettingWrapper>
    </EditorContext.Provider>
  );
};
