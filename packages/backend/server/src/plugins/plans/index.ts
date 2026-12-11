import { Module } from '@nestjs/common';

import { DocStorageModule } from '../../core/doc';
import { PermissionModule } from '../../core/permission';
import { RegistryModule } from '../registry';
import { PlanController } from './controller';
import { PlanService } from './service';

/**
 * Plans: several agents working one task in the order, and under the rules,
 * a plan gives. The conductor queues each step as a registry job and stops
 * at each gate for the person.
 */
@Module({
  imports: [DocStorageModule, PermissionModule, RegistryModule],
  providers: [PlanService],
  controllers: [PlanController],
  exports: [PlanService],
})
export class PlansModule {}
