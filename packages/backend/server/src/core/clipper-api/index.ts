import { Module } from '@nestjs/common';

import { DocStorageModule } from '../doc';
import { PermissionModule } from '../permission';
import { ProjectModule } from '../projects';
import { ClipperApiController } from './controller';

@Module({
  imports: [DocStorageModule, PermissionModule, ProjectModule],
  controllers: [ClipperApiController],
})
export class ClipperApiModule {}
