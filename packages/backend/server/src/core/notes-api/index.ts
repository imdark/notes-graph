import { Module } from '@nestjs/common';

import { DocStorageModule } from '../doc';
import { PermissionModule } from '../permission';
import { NotesApiController } from './controller';
import { WebNewsController } from './web-news';

@Module({
  imports: [DocStorageModule, PermissionModule],
  controllers: [NotesApiController, WebNewsController],
})
export class NotesApiModule {}
