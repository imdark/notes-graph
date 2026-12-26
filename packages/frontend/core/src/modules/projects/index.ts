export type { Project } from './entities/projects';
export { Projects } from './entities/projects';
export { ProjectBoardService } from './services/project-board';
export { ProjectsService } from './services/projects';
export {
  isProjectBoardDoc,
  projectBoardDocId,
} from './utils/project-board-seed';

import { type Framework } from '@notesgraph/infra';

import { WorkspaceServerService } from '../cloud/services/workspace-server';
import { WorkspaceDBService } from '../db';
import { DocsService } from '../doc';
import { WorkspaceScope, WorkspaceService } from '../workspace';
import { Projects } from './entities/projects';
import { ProjectBoardService } from './services/project-board';
import { ProjectsService } from './services/projects';
import { ProjectsStore } from './stores/projects';

export function configureProjectsModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(ProjectsService, [ProjectsStore, WorkspaceService])
    .service(ProjectBoardService, [DocsService])
    .store(ProjectsStore, [
      WorkspaceServerService,
      WorkspaceDBService,
      WorkspaceService,
    ])
    .entity(Projects, [ProjectsStore, WorkspaceService]);
}
