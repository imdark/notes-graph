import { Module } from '@nestjs/common';

import { DocStorageModule } from '../../core/doc';
import { PermissionModule } from '../../core/permission';
import { NoteEditController } from './controller';
import { NoteEditor } from './editor';
import { NoteEditService } from './service';

/**
 * Bulk edits to notes by agents: proposed, approved by the person, made, and
 * undone from the log of the edits that succeeded.
 */
@Module({
  imports: [DocStorageModule, PermissionModule],
  providers: [NoteEditor, NoteEditService],
  controllers: [NoteEditController],
  exports: [NoteEditService],
})
export class NoteEditsModule {}
