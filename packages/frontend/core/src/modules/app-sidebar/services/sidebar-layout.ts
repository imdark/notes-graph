import { I18n } from '@notesgraph/i18n';
import { LiveData, Service } from '@notesgraph/infra';

import type { FeatureFlagService } from '../../feature-flag';
import {
  layoutFromLegacy,
  normalizeLayout,
  type SidebarLayout,
} from '../layout';
import type { SidebarLayoutStore } from '../stores/sidebar-layout';
import type { AppSidebarService } from './app-sidebar';

/**
 * The sidebar's sections and links for this workspace. Until the user saves
 * a layout in the editor, it is the one their old per-section switches
 * describe, so nothing moves for anyone who never opens the editor. With
 * the editor's flag off, a saved layout is ignored.
 */
export class SidebarLayoutService extends Service {
  constructor(
    private readonly store: SidebarLayoutStore,
    private readonly appSidebarService: AppSidebarService,
    private readonly featureFlagService: FeatureFlagService
  ) {
    super();
  }

  private readonly raw$ = this.store.watchRaw();

  readonly editorEnabled$ =
    this.featureFlagService.flags.enable_sidebar_layout_editor.$;

  readonly layout$: LiveData<SidebarLayout> = LiveData.computed(get => {
    const saved = get(this.editorEnabled$)
      ? normalizeLayout(get(this.raw$))
      : null;
    if (saved) return saved;
    const sidebar = this.appSidebarService.sidebar;
    return layoutFromLegacy(
      {
        showNotes: get(sidebar.showNotes$),
        showFavorites: get(sidebar.showFavorites$),
        showTags: get(sidebar.showTags$),
        showCollections: get(sidebar.showCollections$),
        showProjects: get(sidebar.showProjects$),
        showOperations: get(sidebar.showOperations$),
        hiddenButtons: get(sidebar.hiddenButtons$),
      },
      I18n['com.notesgraph.rootAppSidebar.operations']()
    );
  });

  /** Whether a layout was saved, rather than derived from the old switches. */
  readonly customized$ = this.raw$.map(raw => normalizeLayout(raw) !== null);

  update(change: (layout: SidebarLayout) => SidebarLayout) {
    const before = this.layout$.value;
    const after = change(before);
    if (after !== before) this.store.save(after);
  }

  /** Back to the layout the old switches describe. */
  reset() {
    this.store.clear();
  }
}
