import { Module } from '@nestjs/common';

import { DocStorageModule } from '../../core/doc';
import { PermissionModule } from '../../core/permission';
import { RegistryModule } from '../registry';
import {
  AutomationController,
  AutomationWebhookController,
} from './controller';
import { AutomationCronJobs } from './cron';
import { AutomationService } from './service';
import { TextTriggerWatcher } from './text-triggers';

/**
 * Automations: code that runs on a device when a schedule, a workspace event,
 * text added to a note, a webhook or a click says so. The device's runner executes it as a
 * registry job of kind 'automation'.
 */
@Module({
  imports: [PermissionModule, RegistryModule, DocStorageModule],
  providers: [AutomationService, AutomationCronJobs, TextTriggerWatcher],
  controllers: [AutomationController, AutomationWebhookController],
  exports: [AutomationService],
})
export class AutomationsModule {}
