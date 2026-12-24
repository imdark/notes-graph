import { Service } from '@notesgraph/infra';
import { applyUpdate } from 'yjs';

import type { DocsService } from '../../doc';
import type { Project } from '../stores/projects';
import {
  projectBoardDocId,
  projectBoardSeed,
  projectBoardTitle,
} from '../utils/project-board-seed';

/**
 * Each project's own board: a note with the project's tasks as a kanban and a
 * Gantt chart, both filled by a live query. The note is made the first time
 * someone opens it, under an id worked out from the project's.
 */
export class ProjectBoardService extends Service {
  constructor(private readonly docsService: DocsService) {
    super();
  }

  private record(projectId: string) {
    return this.docsService.list.doc$(projectBoardDocId(projectId)).value;
  }

  /** The id of the project's board, made or taken out of the trash if need be. */
  ensure(project: Pick<Project, 'id' | 'name'>): string {
    const id = projectBoardDocId(project.id);
    const existing = this.record(project.id);
    if (existing) {
      if (existing.trash$.value) existing.restoreFromTrash();
      return id;
    }
    const record = this.docsService.createDoc({ id, skipInit: true });
    const { doc, release } = this.docsService.open(id);
    try {
      applyUpdate(doc.blockSuiteDoc.spaceDoc, projectBoardSeed(project));
    } finally {
      release();
    }
    record.setMeta({ title: projectBoardTitle(project.name) });
    record.setProperty('pageWidth', 'fullWidth');
    return id;
  }

  /** Follow a project's new name, unless the board was given its own title. */
  async rename(projectId: string, from: string, to: string) {
    const record = this.record(projectId);
    if (record?.title$.value !== projectBoardTitle(from)) return;
    await this.docsService.changeDocTitle(record.id, projectBoardTitle(to));
  }

  /** A deleted project's board goes to the trash. */
  discard(projectId: string) {
    this.record(projectId)?.moveToTrash();
  }
}
