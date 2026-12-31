export {
  WEB_SEARCH_REFRESH_MS,
  WEB_SEARCH_VIEW_TYPE,
  webSearchQuery,
} from './crawlers/web-search';
export { VirtualViews } from './entities/virtual-views';
export { VirtualViewsService } from './services/virtual-views';
export { whatsAppNotesOf } from './services/whatsapp-notes';
export type { VirtualItem, VirtualView } from './stores/virtual-views';
export {
  WHATSAPP_REFRESH_MS,
  WHATSAPP_VIEW_TYPE,
  type WhatsAppMessage,
  type WhatsAppMessages,
} from './whatsapp';

import { type Framework } from '@notesgraph/infra';

import { AutomationsService } from '../agents';
import { WorkspaceServerService } from '../cloud';
import { WorkspaceDBService } from '../db';
import { DocsService } from '../doc';
import { FeatureFlagService } from '../feature-flag';
import { WorkspaceScope, WorkspaceService } from '../workspace';
import { VirtualViews } from './entities/virtual-views';
import { VirtualViewsService } from './services/virtual-views';
import { VirtualViewsStore } from './stores/virtual-views';

export function configureVirtualViewsModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(VirtualViewsService, [
      VirtualViewsStore,
      AutomationsService,
      WorkspaceServerService,
      FeatureFlagService,
      DocsService,
      WorkspaceService,
    ])
    .store(VirtualViewsStore, [WorkspaceDBService])
    .entity(VirtualViews, [VirtualViewsStore]);
}
