import {
  OPERATIONS_BUTTONS,
  SIDEBAR_BUTTONS,
  type SidebarButton,
} from './entities/app-sidebar';

/**
 * The sidebar's sections a user arranges in Settings → Appearance: the links
 * at the top (under All docs) and, below them, an ordered list of sections.
 * A built-in panel (Notes, Tags, ...) shows when it is in the list; a custom
 * section holds app links and pages the user picked. The top links can hold
 * sections of their own too, among the links, in the part of the sidebar
 * that doesn't scroll; those hold links and pages but no further sections.
 * Anything left out of the layout is hidden, and can be added back from the
 * editor. A link the app got after the layout was saved is not hidden: it is
 * shown beside its neighbour (`fromStored`).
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

/** A section among the top links: a titled, collapsible group of items. */
export interface SidebarTopSection {
  type: 'section';
  id: string;
  title: string;
  items: SidebarItem[];
}

export type SidebarTopEntry = SidebarItem | SidebarTopSection;

export interface SidebarLayout {
  links: SidebarTopEntry[];
  sections: SidebarSection[];
}

/**
 * Where an item lives: the top links, a section among them, or a custom
 * section below them, by id.
 */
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
  const seenSections = new Set<string>([TOP_LINKS]);
  // A page is listed once per list; the top links' runs between sections
  // count as one list.
  const items = (
    list: unknown,
    seenDocs = new Set<string>()
  ): SidebarItem[] => {
    if (!Array.isArray(list)) return [];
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

  const links: SidebarTopEntry[] = [];
  const topDocs = new Set<string>();
  const loose: unknown[] = [];
  const flush = () => {
    links.push(...items(loose.splice(0), topDocs));
  };
  for (const entry of raw.links) {
    if (!isRecord(entry) || entry.type !== 'section') {
      loose.push(entry);
      continue;
    }
    flush();
    if (typeof entry.id !== 'string' || seenSections.has(entry.id)) continue;
    seenSections.add(entry.id);
    links.push({
      type: 'section',
      id: entry.id,
      title: typeof entry.title === 'string' ? entry.title : '',
      items: items(entry.items),
    });
  }
  flush();

  const sections: SidebarSection[] = [];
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
  const collect = (items: SidebarTopEntry[]) => {
    for (const item of items) {
      if (item.type === 'link') out.add(item.id);
      else if (item.type === 'section') collect(item.items);
    }
  };
  collect(layout.links);
  for (const section of layout.sections) {
    if (section.kind === 'custom') collect(section.items);
  }
  return out;
}

/** A layout as it is saved: with the links the app had at the time. */
export interface StoredSidebarLayout extends SidebarLayout {
  known: SidebarButton[];
}

export function toStored(layout: SidebarLayout): StoredSidebarLayout {
  return { ...layout, known: [...SIDEBAR_BUTTONS] };
}

/** The links the app had until layouts were saved with `known`. */
const LINKS_BEFORE_KNOWN: readonly unknown[] = [
  'graph',
  'discover',
  'journals',
  'agents',
  'automations',
  'deployments',
  'monitoring',
  'secrets',
];

/**
 * The layout a stored value holds, plus the links the app got since it was
 * saved. A link that was there to choose and is not in the layout was taken
 * out, and stays out. Null when the value is not a layout.
 */
export function fromStored(raw: unknown): SidebarLayout | null {
  const layout = normalizeLayout(raw);
  if (!layout) return null;
  const known =
    isRecord(raw) && Array.isArray(raw.known) ? raw.known : LINKS_BEFORE_KNOWN;
  return SIDEBAR_BUTTONS.filter(b => !known.includes(b)).reduce(
    addNewLink,
    layout
  );
}

/**
 * Shows a link next to the nearest link of its group (operations or not), in
 * the app's own order, wherever that one was moved to.
 */
function addNewLink(
  layout: SidebarLayout,
  button: SidebarButton
): SidebarLayout {
  if (shownLinks(layout).has(button)) return layout;
  const isOperation = OPERATIONS_BUTTONS.includes(button);
  const group = SIDEBAR_BUTTONS.filter(
    b => OPERATIONS_BUTTONS.includes(b) === isOperation
  );
  const at = group.indexOf(button);
  const neighbours = [
    ...group
      .slice(0, at)
      .reverse()
      .map(id => ({ id, offset: 1 })),
    ...group.slice(at + 1).map(id => ({ id, offset: 0 })),
  ];
  const containers: ItemContainer[] = [
    TOP_LINKS,
    ...layout.links.filter(e => e.type === 'section').map(e => e.id),
    ...layout.sections.filter(s => s.kind === 'custom').map(s => s.id),
  ];
  for (const { id, offset } of neighbours) {
    for (const container of containers) {
      const items = itemsOf(layout, container) ?? [];
      const index = items.findIndex(i => i.type === 'link' && i.id === id);
      if (index < 0) continue;
      const next = [...items];
      next.splice(index + offset, 0, { type: 'link', id: button });
      return withItems(layout, container, next);
    }
  }
  return addLink(layout, TOP_LINKS, button);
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

const topSection = (layout: SidebarLayout, id: string) =>
  layout.links.find(
    (e): e is SidebarTopSection => e.type === 'section' && e.id === id
  );

/** Whether an id names the top links or any section, at the top or below. */
const isContainerId = (layout: SidebarLayout, id: string) =>
  id === TOP_LINKS ||
  !!topSection(layout, id) ||
  layout.sections.some(s => s.id === id);

/**
 * The entries of a list. Only the top links' own list holds sections; a
 * section's list (at the top or below) holds links and pages.
 */
export function itemsOf(
  layout: SidebarLayout,
  container: ItemContainer
): SidebarTopEntry[] | null {
  if (container === TOP_LINKS) return layout.links;
  const top = topSection(layout, container);
  if (top) return top.items;
  const section = layout.sections.find(s => s.id === container);
  return section?.kind === 'custom' ? section.items : null;
}

const notSection = (e: SidebarTopEntry): e is SidebarItem =>
  e.type !== 'section';

function withItems(
  layout: SidebarLayout,
  container: ItemContainer,
  items: SidebarTopEntry[]
): SidebarLayout {
  if (container === TOP_LINKS) return { ...layout, links: items };
  // Sections don't nest: whatever else asks, a section's list keeps none.
  const plain = items.filter(notSection);
  if (topSection(layout, container)) {
    return {
      ...layout,
      links: layout.links.map(e =>
        e.type === 'section' && e.id === container ? { ...e, items: plain } : e
      ),
    };
  }
  return {
    ...layout,
    sections: layout.sections.map(s =>
      s.id === container && s.kind === 'custom' ? { ...s, items: plain } : s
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
  // A section moves only among the top links, never into another section.
  if (item.type === 'section' && to.container !== TOP_LINKS) return layout;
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

/**
 * Moves a custom section from below into the top links, landing at `toIndex`
 * among them. A built-in panel stays below.
 */
export function moveSectionToTop(
  layout: SidebarLayout,
  sectionId: string,
  toIndex: number
): SidebarLayout {
  const section = layout.sections.find(s => s.id === sectionId);
  if (section?.kind !== 'custom') return layout;
  const links = [...layout.links];
  links.splice(Math.max(0, Math.min(toIndex, links.length)), 0, {
    type: 'section',
    id: section.id,
    title: section.title,
    items: section.items,
  });
  return {
    links,
    sections: layout.sections.filter(s => s.id !== sectionId),
  };
}

/**
 * Moves a section out of the top links into the sections below, landing at
 * `toIndex` among them.
 */
export function moveSectionFromTop(
  layout: SidebarLayout,
  sectionId: string,
  toIndex: number
): SidebarLayout {
  const section = topSection(layout, sectionId);
  if (!section) return layout;
  const sections = [...layout.sections];
  sections.splice(Math.max(0, Math.min(toIndex, sections.length)), 0, {
    kind: 'custom',
    id: section.id,
    title: section.title,
    items: section.items,
  });
  return {
    links: layout.links.filter(e => e !== section),
    sections,
  };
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
  const kept = items.filter(i => i.type !== 'doc' || wanted.has(i.id));
  const present = new Set(kept.filter(i => i.type === 'doc').map(i => i.id));
  const added: SidebarTopEntry[] = [...wanted]
    .filter(id => !present.has(id))
    .map(id => ({ type: 'doc', id }));
  return withItems(layout, container, [...kept, ...added]);
}

export function addCustomSection(
  layout: SidebarLayout,
  id: string,
  title: string
): SidebarLayout {
  if (isContainerId(layout, id)) return layout;
  return {
    ...layout,
    sections: [...layout.sections, { kind: 'custom', id, title, items: [] }],
  };
}

/** Adds an empty section at the end of the top links. */
export function addTopSection(
  layout: SidebarLayout,
  id: string,
  title: string
): SidebarLayout {
  if (isContainerId(layout, id)) return layout;
  return {
    ...layout,
    links: [...layout.links, { type: 'section', id, title, items: [] }],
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
    links: layout.links.map(e =>
      e.type === 'section' && e.id === sectionId ? { ...e, title } : e
    ),
    sections: layout.sections.map(s =>
      s.id === sectionId && s.kind === 'custom' ? { ...s, title } : s
    ),
  };
}

/**
 * Takes a section out of the sidebar. A panel can be added back later; a
 * custom section, below or among the top links, is gone, and the app links
 * in it become hidden.
 */
export function removeSection(
  layout: SidebarLayout,
  sectionId: string
): SidebarLayout {
  return {
    ...layout,
    links: layout.links.filter(
      e => !(e.type === 'section' && e.id === sectionId)
    ),
    sections: layout.sections.filter(s => s.id !== sectionId),
  };
}
