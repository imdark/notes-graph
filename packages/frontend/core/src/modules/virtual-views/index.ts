export { VirtualViews } from './entities/virtual-views';
export { VirtualViewsService } from './services/virtual-views';
export type { VirtualItem, VirtualView } from './stores/virtual-views';
export {
  WHATSAPP_REFRESH_MS,
  WHATSAPP_VIEW_TYPE,
  type WhatsAppMessage,
  type WhatsAppMessages,
} from './whatsapp';

import { type Framework } from '@notesgraph/infra';

import { AutomationsService } from '../agents';
import { WorkspaceDBService } from '../db';
import { WorkspaceScope } from '../workspace';
import { VirtualViews } from './entities/virtual-views';
import { VirtualViewsService } from './services/virtual-views';
import { VirtualViewsStore } from './stores/virtual-views';

export function configureVirtualViewsModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(VirtualViewsService, [VirtualViewsStore, AutomationsService])
    .store(VirtualViewsStore, [WorkspaceDBService])
    .entity(VirtualViews, [VirtualViewsStore]);
}
