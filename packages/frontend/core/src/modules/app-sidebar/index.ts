import { type Framework } from '@notesgraph/infra';

import { WorkspaceDBService } from '../db';
import { FeatureFlagService } from '../feature-flag';
import { GlobalState } from '../storage';
import { WorkspaceScope } from '../workspace';
import { AppSidebar } from './entities/app-sidebar';
import { AppSidebarStateImpl } from './impls/storage';
import { AppSidebarState } from './providers/storage';
import { AppSidebarService } from './services/app-sidebar';
import { SidebarLayoutService } from './services/sidebar-layout';
import { SidebarLayoutStore } from './stores/sidebar-layout';

export {
  OPERATIONS_BUTTONS,
  SIDEBAR_BUTTONS,
  type SidebarButton,
} from './entities/app-sidebar';
export * from './layout';
export * from './services/app-sidebar';
export { SidebarLayoutService } from './services/sidebar-layout';

export function configureAppSidebarModule(framework: Framework) {
  framework
    .service(AppSidebarService)
    .entity(AppSidebar, [AppSidebarState])
    .impl(AppSidebarState, AppSidebarStateImpl, [GlobalState]);
  framework
    .scope(WorkspaceScope)
    .store(SidebarLayoutStore, [WorkspaceDBService])
    .service(SidebarLayoutService, [
      SidebarLayoutStore,
      AppSidebarService,
      FeatureFlagService,
    ]);
}
