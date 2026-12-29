import { Module } from '@nestjs/common';

import { DocStorageModule } from '../../core/doc';
import { PermissionModule } from '../../core/permission';
import { IndexerModule } from '../indexer';
import { LivingAnswerController } from './controller';
import { LivingAnswerService } from './service';

/**
 * Living answers: notes whose first line is a standing question, kept
 * answered from the workspace's other notes by an automation.
 */
@Module({
  imports: [DocStorageModule, IndexerModule, PermissionModule],
  providers: [LivingAnswerService],
  controllers: [LivingAnswerController],
})
export class LivingAnswersModule {}
