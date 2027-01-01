import { describe, expect, test } from 'vitest';

import {
  addCustomSection,
  addLink,
  addPanel,
  addTopSection,
  fromStored,
  hiddenLinks,
  hiddenPanels,
  landingIndex,
  layoutFromLegacy,
  type LegacySidebarFlags,
  moveItem,
  moveSection,
  moveSectionFromTop,
  moveSectionToTop,
  normalizeLayout,
  OPERATIONS_SECTION_ID,
  removeItem,
  removeSection,
  renameSection,
  setSectionDocs,
  type SidebarLayout,
  type SidebarTopEntry,
  TOP_LINKS,
  toStored,
} from '../layout';

const defaults: LegacySidebarFlags = {
  showNotes: true,
  showFavorites: false,
  showTags: false,
  showCollections: false,
  showProjects: true,
  showOperations: true,
  hiddenButtons: [],
};

const ids = (layout: SidebarLayout) => layout.sections.map(s => s.id);
const linkIds = (layout: SidebarLayout) => layout.links.map(l => l.id);

describe('layoutFromLegacy', () => {
  test('default switches give the sidebar as it always was', () => {
    const layout = layoutFromLegacy(defaults, 'Operations');
    expect(linkIds(layout)).toEqual(['graph', 'discover', 'journals']);
    expect(ids(layout)).toEqual([OPERATIONS_SECTION_ID, 'notes', 'projects']);
    const operations = layout.sections[0];
    expect(operations.kind === 'custom' && operations.title).toBe('Operations');
    expect(
      operations.kind === 'custom' && operations.items.map(i => i.id)
    ).toEqual([
      'agents',
      'automations',
      'deployments',
      'specs',
      'monitoring',
      'secrets',
    ]);
  });

  test('keeps hidden buttons hidden and operations in the top list when off', () => {
    const layout = layoutFromLegacy(
      {
        ...defaults,
        showOperations: false,
        showTags: true,
        showNotes: false,
        hiddenButtons: ['discover', 'secrets'],
      },
      'Operations'
    );
    expect(linkIds(layout)).toEqual([
      'graph',
      'journals',
      'agents',
      'automations',
      'deployments',
      'specs',
      'monitoring',
    ]);
    expect(ids(layout)).toEqual(['tags', 'projects']);
    expect(hiddenLinks(layout)).toEqual(['discover', 'secrets']);
    expect(hiddenPanels(layout)).toEqual(['notes', 'favorites', 'collections']);
  });

  test('no Operations section when every operations button is hidden', () => {
    const layout = layoutFromLegacy(
      {
        ...defaults,
        hiddenButtons: [
          'agents',
          'automations',
          'deployments',
          'specs',
          'monitoring',
          'secrets',
        ],
      },
      'Operations'
    );
    expect(ids(layout)).toEqual(['notes', 'projects']);
  });
});

describe('a link the app got after the layout was saved', () => {
  const link = (id: string) => ({ type: 'link', id });
  const operations = (...items: string[]) => ({
    type: 'section',
    id: OPERATIONS_SECTION_ID,
    title: 'Operations',
    items: items.map(link),
  });
  const topIds = (raw: unknown) =>
    fromStored(raw)?.links.map(l =>
      l.type === 'section' ? l.items.map(i => i.id) : l.id
    );

  test('is shown after its neighbour, wherever that was moved', () => {
    // As saved before layouts recorded the links they knew.
    const old = {
      links: [
        link('graph'),
        operations('agents', 'automations', 'deployments', 'monitoring'),
      ],
      sections: [{ kind: 'panel', id: 'notes' }],
    };
    expect(topIds(old)).toEqual([
      'graph',
      ['agents', 'automations', 'deployments', 'specs', 'monitoring'],
    ]);
    expect(ids(fromStored(old)!)).toEqual(['notes']);
  });

  test('is shown before the next one when none comes before it', () => {
    expect(
      topIds({ links: [operations('secrets', 'monitoring')], sections: [] })
    ).toEqual([['secrets', 'specs', 'monitoring']]);
  });

  test('goes at the end of the top links when its group is all hidden', () => {
    expect(topIds({ links: [link('graph')], sections: [] })).toEqual([
      'graph',
      'specs',
    ]);
  });

  test('leaves links that were taken out hidden', () => {
    const layout = fromStored({ links: [link('agents')], sections: [] })!;
    expect(hiddenLinks(layout)).toEqual([
      'graph',
      'discover',
      'journals',
      'automations',
      'deployments',
      'monitoring',
      'secrets',
    ]);
  });

  test('stays out once it is removed and the layout saved', () => {
    const shown = fromStored({ links: [link('deployments')], sections: [] })!;
    expect(linkIds(shown)).toEqual(['deployments', 'specs']);
    const saved = toStored(removeItem(shown, TOP_LINKS, 1));
    expect(linkIds(fromStored(saved)!)).toEqual(['deployments']);
  });

  test('is not listed twice when the layout already has it', () => {
    expect(
      topIds({ links: [link('specs'), link('deployments')], sections: [] })
    ).toEqual(['specs', 'deployments']);
  });
});

describe('normalizeLayout', () => {
  test('rejects what is not a layout', () => {
    expect(normalizeLayout(undefined)).toBeNull();
    expect(normalizeLayout({ links: [] })).toBeNull();
    expect(normalizeLayout('x')).toBeNull();
  });

  test('drops unknown entries and repeats', () => {
    const layout = normalizeLayout({
      links: [
        { type: 'link', id: 'graph' },
        { type: 'link', id: 'nope' },
        { type: 'link', id: 'graph' },
        { type: 'doc', id: 'd1' },
        { type: 'doc', id: 'd1' },
      ],
      sections: [
        { kind: 'panel', id: 'notes' },
        { kind: 'panel', id: 'notes' },
        { kind: 'panel', id: 'bogus' },
        {
          kind: 'custom',
          id: 's1',
          title: 'Reading',
          items: [
            { type: 'link', id: 'graph' },
            { type: 'link', id: 'agents' },
            { type: 'doc', id: 'd1' },
          ],
        },
        { kind: 'custom', id: 'top', title: 'clash', items: [] },
      ],
    });
    expect(layout).toEqual({
      links: [
        { type: 'link', id: 'graph' },
        { type: 'doc', id: 'd1' },
      ],
      sections: [
        { kind: 'panel', id: 'notes' },
        {
          kind: 'custom',
          id: 's1',
          title: 'Reading',
          items: [
            { type: 'link', id: 'agents' },
            { type: 'doc', id: 'd1' },
          ],
        },
      ],
    });
  });
});

describe('editing', () => {
  const base = () => layoutFromLegacy(defaults, 'Operations');

  test('moveSection reorders', () => {
    const layout = moveSection(base(), 0, 2);
    expect(ids(layout)).toEqual(['notes', 'projects', OPERATIONS_SECTION_ID]);
    expect(moveSection(layout, 5, 0)).toBe(layout);
  });

  test('moveItem within a list and across lists', () => {
    let layout = moveItem(
      base(),
      { container: TOP_LINKS, index: 2 },
      { container: TOP_LINKS, index: 0 }
    );
    expect(linkIds(layout)).toEqual(['journals', 'graph', 'discover']);

    layout = moveItem(
      layout,
      { container: OPERATIONS_SECTION_ID, index: 0 },
      { container: TOP_LINKS, index: 1 }
    );
    expect(linkIds(layout)).toEqual([
      'journals',
      'agents',
      'graph',
      'discover',
    ]);
    const operations = layout.sections[0];
    expect(
      operations.kind === 'custom' && operations.items.map(i => i.id)
    ).toEqual(['automations', 'deployments', 'specs', 'monitoring', 'secrets']);
  });

  test('moveItem will not put the same page twice in a section', () => {
    let layout = addCustomSection(base(), 's1', 'Reading');
    layout = setSectionDocs(layout, 's1', ['d1']);
    layout = setSectionDocs(layout, OPERATIONS_SECTION_ID, ['d1']);
    const before = layout;
    layout = moveItem(
      layout,
      { container: OPERATIONS_SECTION_ID, index: 6 },
      { container: 's1', index: 0 }
    );
    expect(layout).toBe(before);
  });

  test('custom sections: add, rename, pages, remove', () => {
    let layout = addCustomSection(base(), 's1', 'Reading');
    expect(ids(layout)).toEqual([
      OPERATIONS_SECTION_ID,
      'notes',
      'projects',
      's1',
    ]);
    layout = renameSection(layout, 's1', 'To read');
    layout = setSectionDocs(layout, 's1', ['a', 'b']);
    layout = addLink(removeItem(layout, TOP_LINKS, 0), 's1', 'graph');
    layout = setSectionDocs(layout, 's1', ['b', 'c']);
    const section = layout.sections[3];
    expect(section).toEqual({
      kind: 'custom',
      id: 's1',
      title: 'To read',
      items: [
        { type: 'doc', id: 'b' },
        { type: 'link', id: 'graph' },
        { type: 'doc', id: 'c' },
      ],
    });
    layout = removeSection(layout, 's1');
    expect(hiddenLinks(layout)).toEqual(['graph']);
  });

  test('addLink does not show a link twice', () => {
    const layout = base();
    expect(addLink(layout, 's-missing', 'secrets')).toBe(layout);
    expect(addLink(layout, TOP_LINKS, 'agents')).toBe(layout);
  });

  test('landingIndex accounts for the dragged entry leaving its place', () => {
    // dragging the first of three below the last: gap 3 → index 2
    expect(landingIndex(true, 0, 3)).toBe(2);
    // dragging the last above the first: gap 0 → index 0
    expect(landingIndex(true, 2, 0)).toBe(0);
    // into another list, the gap is the index
    expect(landingIndex(false, 0, 3)).toBe(3);
    const layout = moveSection(base(), 0, landingIndex(true, 0, 3));
    expect(ids(layout)).toEqual(['notes', 'projects', OPERATIONS_SECTION_ID]);
  });

  test('pages can go in the top links too', () => {
    const layout = setSectionDocs(base(), TOP_LINKS, ['d1']);
    expect(layout.links.at(-1)).toEqual({ type: 'doc', id: 'd1' });
  });

  test('a removed panel can be added back at the end', () => {
    let layout = removeSection(base(), 'notes');
    expect(hiddenPanels(layout)).toContain('notes');
    layout = addPanel(layout, 'notes');
    expect(ids(layout)).toEqual([OPERATIONS_SECTION_ID, 'projects', 'notes']);
    expect(addPanel(layout, 'notes')).toBe(layout);
  });
});

describe('sections inside the top links', () => {
  const base = () => layoutFromLegacy(defaults, 'Operations');
  const top = (layout: SidebarLayout, id: string) =>
    layout.links.find(
      (e): e is Extract<SidebarTopEntry, { type: 'section' }> =>
        e.type === 'section' && e.id === id
    );

  test('add one, fill it from the top links, rename and remove it', () => {
    let layout = addTopSection(base(), 't1', 'Daily');
    expect(linkIds(layout)).toEqual(['graph', 'discover', 'journals', 't1']);
    // journals (index 2) into the section
    layout = moveItem(
      layout,
      { container: TOP_LINKS, index: 2 },
      { container: 't1', index: 0 }
    );
    layout = setSectionDocs(layout, 't1', ['d1']);
    layout = renameSection(layout, 't1', 'Today');
    expect(top(layout, 't1')).toEqual({
      type: 'section',
      id: 't1',
      title: 'Today',
      items: [
        { type: 'link', id: 'journals' },
        { type: 'doc', id: 'd1' },
      ],
    });
    expect(hiddenLinks(layout)).not.toContain('journals');

    layout = removeSection(layout, 't1');
    expect(linkIds(layout)).toEqual(['graph', 'discover']);
    expect(hiddenLinks(layout)).toContain('journals');
  });

  test('a section moves among the top links but never into a section', () => {
    let layout = addTopSection(base(), 't1', 'Daily');
    layout = addTopSection(layout, 't2', 'Work');
    layout = moveItem(
      layout,
      { container: TOP_LINKS, index: 3 },
      { container: TOP_LINKS, index: 0 }
    );
    expect(linkIds(layout)).toEqual([
      't1',
      'graph',
      'discover',
      'journals',
      't2',
    ]);
    const before = layout;
    expect(
      moveItem(
        layout,
        { container: TOP_LINKS, index: 0 },
        { container: 't2', index: 0 }
      )
    ).toBe(before);
    expect(
      moveItem(
        layout,
        { container: TOP_LINKS, index: 0 },
        { container: OPERATIONS_SECTION_ID, index: 0 }
      )
    ).toBe(before);
  });

  test('items move between a top section and a section below', () => {
    let layout = addTopSection(base(), 't1', 'Ops');
    layout = moveItem(
      layout,
      { container: OPERATIONS_SECTION_ID, index: 0 },
      { container: 't1', index: 0 }
    );
    expect(top(layout, 't1')?.items).toEqual([{ type: 'link', id: 'agents' }]);
    layout = moveItem(
      layout,
      { container: 't1', index: 0 },
      { container: OPERATIONS_SECTION_ID, index: 0 }
    );
    expect(top(layout, 't1')?.items).toEqual([]);
  });

  test('a custom section moves between the top links and below, with its items', () => {
    let layout = moveSectionToTop(base(), OPERATIONS_SECTION_ID, 1);
    expect(linkIds(layout)).toEqual([
      'graph',
      OPERATIONS_SECTION_ID,
      'discover',
      'journals',
    ]);
    expect(top(layout, OPERATIONS_SECTION_ID)).toEqual({
      type: 'section',
      id: OPERATIONS_SECTION_ID,
      title: 'Operations',
      items: [
        { type: 'link', id: 'agents' },
        { type: 'link', id: 'automations' },
        { type: 'link', id: 'deployments' },
        { type: 'link', id: 'specs' },
        { type: 'link', id: 'monitoring' },
        { type: 'link', id: 'secrets' },
      ],
    });
    expect(ids(layout)).toEqual(['notes', 'projects']);
    expect(hiddenLinks(layout)).toEqual([]);

    layout = moveSectionFromTop(layout, OPERATIONS_SECTION_ID, 1);
    expect(linkIds(layout)).toEqual(['graph', 'discover', 'journals']);
    expect(ids(layout)).toEqual(['notes', OPERATIONS_SECTION_ID, 'projects']);
    expect(layout.sections[1]).toEqual({
      kind: 'custom',
      id: OPERATIONS_SECTION_ID,
      title: 'Operations',
      items: expect.arrayContaining([{ type: 'link', id: 'agents' }]),
    });
  });

  test('a built-in panel stays below; an unknown id changes nothing', () => {
    const layout = base();
    expect(moveSectionToTop(layout, 'notes', 0)).toBe(layout);
    expect(moveSectionToTop(layout, 'nope', 0)).toBe(layout);
    expect(moveSectionFromTop(layout, OPERATIONS_SECTION_ID, 0)).toBe(layout);
  });

  test('picking pages for the top links keeps its sections', () => {
    let layout = addTopSection(base(), 't1', 'Daily');
    layout = setSectionDocs(layout, TOP_LINKS, ['d1']);
    expect(linkIds(layout)).toEqual([
      'graph',
      'discover',
      'journals',
      't1',
      'd1',
    ]);
  });

  test('ids are unique across the top and the sections below', () => {
    const layout = addTopSection(base(), 't1', 'Daily');
    expect(addTopSection(layout, 't1', 'Again')).toBe(layout);
    expect(addTopSection(layout, OPERATIONS_SECTION_ID, 'x')).toBe(layout);
    expect(addTopSection(layout, TOP_LINKS, 'x')).toBe(layout);
    expect(addCustomSection(layout, 't1', 'x')).toBe(layout);
  });

  test('normalizeLayout keeps top sections and drops what is wrong in them', () => {
    const layout = normalizeLayout({
      links: [
        { type: 'link', id: 'graph' },
        { type: 'doc', id: 'd1' },
        {
          type: 'section',
          id: 't1',
          title: 'Daily',
          items: [
            { type: 'link', id: 'graph' },
            { type: 'link', id: 'journals' },
            { type: 'section', id: 'nested', title: 'x', items: [] },
            { type: 'doc', id: 'd1' },
          ],
        },
        { type: 'doc', id: 'd1' },
        { type: 'section', id: 't1', title: 'Twice', items: [] },
        { type: 'section', id: 7, title: 'Bad id', items: [] },
      ],
      sections: [{ kind: 'custom', id: 't1', title: 'Clash', items: [] }],
    });
    expect(layout).toEqual({
      links: [
        { type: 'link', id: 'graph' },
        { type: 'doc', id: 'd1' },
        {
          type: 'section',
          id: 't1',
          title: 'Daily',
          items: [
            { type: 'link', id: 'journals' },
            { type: 'doc', id: 'd1' },
          ],
        },
      ],
      sections: [],
    });
  });
});
