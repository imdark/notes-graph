import {
  OPERATIONS_BUTTONS,
  SIDEBAR_BUTTONS,
  type SidebarButton,
} from './entities/app-sidebar';

/**
 * The sidebar's sections a user arranges in Settings → Appearance: the links
 * at the top (under All docs) and, below them, an ordered list of sections.
 * A built-in panel (Notes, Tags, ...) shows when it is in the list; a custom
 * section holds app links and pages the user picked. Anything left out of
 * the layout is hidden, and can be added back from the editor.
 */

export const SIDEBAR_PANELS = [
  'notes',
  'favorites',
  'tags',
  'collections',
  'projects',
] as const;
export type SidebarPanel = (typeof SIDEBAR_PANELS)[number];

export type SidebarItem =
  | { type: 'link'; id: SidebarButton }
  | { type: 'doc'; id: string };

export type SidebarSection =
  | { kind: 'panel'; id: SidebarPanel }
  | { kind: 'custom'; id: string; title: string; items: SidebarItem[] };

export interface SidebarLayout {
  links: SidebarItem[];
  sections: SidebarSection[];
}

/** Where an item lives: the top links, or a custom section by id. */
export const TOP_LINKS = 'top';
export type ItemContainer = typeof TOP_LINKS | string;

export const OPERATIONS_SECTION_ID = 'operations';

/** The switches the sidebar had before the layout editor. */
export interface LegacySidebarFlags {
  showNotes: boolean;
  showFavorites: boolean;
  showTags: boolean;
  showCollections: boolean;
  showProjects: boolean;
  showOperations: boolean;
  hiddenButtons: readonly SidebarButton[];
}

/**
 * The layout someone who never opened the editor sees: what their old
 * switches showed, in the order the sidebar always had.
 */
export function layoutFromLegacy(
  flags: LegacySidebarFlags,
  operationsTitle: string
): SidebarLayout {
  const shown = (button: SidebarButton) =>
    !flags.hiddenButtons.includes(button);
  const link = (id: SidebarButton): SidebarItem => ({ type: 'link', id });
  const topButtons = SIDEBAR_BUTTONS.filter(
    b => !OPERATIONS_BUTTONS.includes(b)
  ).filter(shown);
  const operations = OPERATIONS_BUTTONS.filter(shown);

  const links = [
    ...topButtons,
    ...(flags.showOperations ? [] : operations),
  ].map(link);

  const sections: SidebarSection[] = [];
  if (flags.showOperations && operations.length > 0) {
    sections.push({
      kind: 'custom',
      id: OPERATIONS_SECTION_ID,
      title: operationsTitle,
      items: operations.map(link),
    });
  }
  const panelShown: Record<SidebarPanel, boolean> = {
    notes: flags.showNotes,
    favorites: flags.showFavorites,
    tags: flags.showTags,
    collections: flags.showCollections,
    projects: flags.showProjects,
  };
  for (const panel of SIDEBAR_PANELS) {
    if (panelShown[panel]) sections.push({ kind: 'panel', id: panel });
  }
  return { links, sections };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * A stored layout, checked: unknown links and panels are dropped, and a link,
 * page or panel listed twice keeps only its first place. Null when the value
 * is not a layout at all.
 */
export function normalizeLayout(raw: unknown): SidebarLayout | null {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.links) ||
    !Array.isArray(raw.sections)
  ) {
    return null;
  }
  const seenLinks = new Set<string>();
  const items = (list: unknown): SidebarItem[] => {
    if (!Array.isArray(list)) return [];
    const seenDocs = new Set<string>();
    const out: SidebarItem[] = [];
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== 'string') continue;
      if (item.type === 'link') {
        const id = item.id as SidebarButton;
        if (!SIDEBAR_BUTTONS.includes(id) || seenLinks.has(id)) continue;
        seenLinks.add(id);
        out.push({ type: 'link', id });
      } else if (item.type === 'doc') {
        if (seenDocs.has(item.id)) continue;
        seenDocs.add(item.id);
        out.push({ type: 'doc', id: item.id });
      }
    }
    return out;
  };

  const links = items(raw.links);
  const sections: SidebarSection[] = [];
  const seenSections = new Set<string>([TOP_LINKS]);
  for (const section of raw.sections) {
    if (!isRecord(section) || typeof section.id !== 'string') continue;
    if (seenSections.has(section.id)) continue;
    if (section.kind === 'panel') {
      const id = section.id as SidebarPanel;
      if (!SIDEBAR_PANELS.includes(id)) continue;
      seenSections.add(id);
      sections.push({ kind: 'panel', id });
    } else if (section.kind === 'custom') {
      seenSections.add(section.id);
      sections.push({
        kind: 'custom',
        id: section.id,
        title: typeof section.title === 'string' ? section.title : '',
        items: items(section.items),
      });
    }
  }
  return { links, sections };
}

/** Every link the layout shows, wherever it is. */
export function shownLinks(layout: SidebarLayout): Set<SidebarButton> {
  const out = new Set<SidebarButton>();
  const collect = (items: SidebarItem[]) => {
    for (const item of items) if (item.type === 'link') out.add(item.id);
  };
  collect(layout.links);
  for (const section of layout.sections) {
    if (section.kind === 'custom') collect(section.items);
  }
  return out;
}

/** App links the layout leaves out, which the editor offers to add back. */
export function hiddenLinks(layout: SidebarLayout): SidebarButton[] {
  const shown = shownLinks(layout);
  return SIDEBAR_BUTTONS.filter(b => !shown.has(b));
}

/** Built-in panels the layout leaves out. */
export function hiddenPanels(layout: SidebarLayout): SidebarPanel[] {
  const shown = new Set(
    layout.sections.filter(s => s.kind === 'panel').map(s => s.id)
  );
  return SIDEBAR_PANELS.filter(p => !shown.has(p));
}

export function itemsOf(
  layout: SidebarLayout,
  container: ItemContainer
): SidebarItem[] | null {
  if (container === TOP_LINKS) return layout.links;
  const section = layout.sections.find(s => s.id === container);
  return section?.kind === 'custom' ? section.items : null;
}

function withItems(
  layout: SidebarLayout,
  container: ItemContainer,
  items: SidebarItem[]
): SidebarLayout {
  if (container === TOP_LINKS) return { ...layout, links: items };
  return {
    ...layout,
    sections: layout.sections.map(s =>
      s.id === container && s.kind === 'custom' ? { ...s, items } : s
    ),
  };
}

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [moved] = out.splice(from, 1);
  out.splice(to, 0, moved);
  return out;
}

/**
 * Where a dragged entry lands when dropped into gap `slot` (0 is before the
 * first entry, length is after the last): within its own list, taking it out
 * first shifts the gaps after it up by one.
 */
export function landingIndex(
  sameList: boolean,
  from: number,
  slot: number
): number {
  return sameList && from < slot ? slot - 1 : slot;
}

/**
 * Moves the section at `from` so it ends at `to` (indexes into the list as it
 * is before the move).
 */
export function moveSection(
  layout: SidebarLayout,
  from: number,
  to: number
): SidebarLayout {
  const n = layout.sections.length;
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return layout;
  return { ...layout, sections: move(layout.sections, from, to) };
}

/**
 * Moves an item within its list or into another one. `toIndex` is where it
 * lands in the target list once it has left its old place.
 */
export function moveItem(
  layout: SidebarLayout,
  from: { container: ItemContainer; index: number },
  to: { container: ItemContainer; index: number }
): SidebarLayout {
  const source = itemsOf(layout, from.container);
  const item = source?.[from.index];
  if (!source || !item) return layout;
  const remaining = source.filter((_, i) => i !== from.index);
  const after = withItems(layout, from.container, remaining);
  const target = itemsOf(after, to.container);
  if (!target) return layout;
  if (
    item.type === 'doc' &&
    from.container !== to.container &&
    target.some(i => i.type === 'doc' && i.id === item.id)
  ) {
    return layout;
  }
  const index = Math.max(0, Math.min(to.index, target.length));
  const next = [...target];
  next.splice(index, 0, item);
  return withItems(after, to.container, next);
}

export function removeItem(
  layout: SidebarLayout,
  container: ItemContainer,
  index: number
): SidebarLayout {
  const items = itemsOf(layout, container);
  if (!items) return layout;
  return withItems(
    layout,
    container,
    items.filter((_, i) => i !== index)
  );
}

/** Adds a hidden app link at the end of a list; a shown one stays put. */
export function addLink(
  layout: SidebarLayout,
  container: ItemContainer,
  button: SidebarButton
): SidebarLayout {
  const items = itemsOf(layout, container);
  if (!items || shownLinks(layout).has(button)) return layout;
  return withItems(layout, container, [...items, { type: 'link', id: button }]);
}

/**
 * Sets which pages a list holds (the top links or a custom section): pages it
 * keeps stay where they are, dropped ones go, new ones are added at the end.
 * Links are untouched.
 */
export function setSectionDocs(
  layout: SidebarLayout,
  container: ItemContainer,
  docIds: readonly string[]
): SidebarLayout {
  const items = itemsOf(layout, container);
  if (!items) return layout;
  const wanted = new Set(docIds);
  const kept = items.filter(i => i.type === 'link' || wanted.has(i.id));
  const present = new Set(kept.filter(i => i.type === 'doc').map(i => i.id));
  const added: SidebarItem[] = [...wanted]
    .filter(id => !present.has(id))
    .map(id => ({ type: 'doc', id }));
  return withItems(layout, container, [...kept, ...added]);
}

export function addCustomSection(
  layout: SidebarLayout,
  id: string,
  title: string
): SidebarLayout {
  if (id === TOP_LINKS || layout.sections.some(s => s.id === id)) {
    return layout;
  }
  return {
    ...layout,
    sections: [...layout.sections, { kind: 'custom', id, title, items: [] }],
  };
}

export function addPanel(
  layout: SidebarLayout,
  panel: SidebarPanel
): SidebarLayout {
  if (layout.sections.some(s => s.id === panel)) return layout;
  return {
    ...layout,
    sections: [...layout.sections, { kind: 'panel', id: panel }],
  };
}

export function renameSection(
  layout: SidebarLayout,
  sectionId: string,
  title: string
): SidebarLayout {
  return {
    ...layout,
    sections: layout.sections.map(s =>
      s.id === sectionId && s.kind === 'custom' ? { ...s, title } : s
    ),
  };
}

/**
 * Takes a section out of the sidebar. A panel can be added back later; a
 * custom section is gone, and the app links in it become hidden.
 */
export function removeSection(
  layout: SidebarLayout,
  sectionId: string
): SidebarLayout {
  return {
    ...layout,
    sections: layout.sections.filter(s => s.id !== sectionId),
  };
}
