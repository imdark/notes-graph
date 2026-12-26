import {
  ArrowUpBigTopIcon,
  DatabaseKanbanViewIcon,
  DeleteIcon,
  FolderIcon,
  MemberIcon,
  MoveToIcon,
} from '@blocksuite/icons/rc';
import { MenuItem, MenuSeparator, MenuSub, toast } from '@notesgraph/component';
import { RenameModal } from '@notesgraph/component/rename-modal';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { NavigationPanelService } from '@notesgraph/core/modules/navigation-panel';
import {
  type Project,
  projectBoardDocId,
  ProjectBoardService,
  ProjectsService,
} from '@notesgraph/core/modules/projects';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useI18n } from '@notesgraph/i18n';
import {
  LiveData,
  useLiveData,
  useService,
  useServices,
} from '@notesgraph/infra';
import { useCallback, useContext, useMemo, useState } from 'react';

import { NotesTreeDocNodeContext } from '../../sections/notes/doc-node-context';
import { NavigationPanelTreeNode } from '../../tree';
import type { NodeOperation } from '../../tree/types';
import type { GenericNavigationPanelNode } from '../types';

const noop = () => {};

/** The project's own board, first among its notes. Made when first opened. */
const ProjectBoardNode = ({ project }: { project: Project }) => {
  const t = useI18n();
  const { projectBoardService, workbenchService, featureFlagService } =
    useServices({ ProjectBoardService, WorkbenchService, FeatureFlagService });
  const enabled = useLiveData(featureFlagService.flags.enable_project_board.$);
  const docId = projectBoardDocId(project.id);
  const active = useLiveData(
    useMemo(
      () =>
        LiveData.computed(
          get =>
            get(workbenchService.workbench.location$).pathname === `/${docId}`
        ),
      [docId, workbenchService]
    )
  );

  const handleOpen = useCallback(() => {
    workbenchService.workbench.openDoc(projectBoardService.ensure(project));
  }, [project, projectBoardService, workbenchService]);

  if (!enabled) return null;

  return (
    <NavigationPanelTreeNode
      icon={DatabaseKanbanViewIcon}
      name={t['com.notesgraph.projects.board']()}
      active={active}
      collapsed
      setCollapsed={noop}
      collapsible={false}
      onClick={handleOpen}
      data-testid={`project-board-${project.id}`}
    />
  );
};

export const NavigationPanelProjectNode = ({
  projectId,
  reorderable,
  parentPath,
}: {
  projectId: string;
} & GenericNavigationPanelNode) => {
  const t = useI18n();
  const {
    projectBoardService,
    projectsService,
    workspaceDialogService,
    workspaceService,
  } = useServices({
    ProjectBoardService,
    ProjectsService,
    WorkspaceDialogService,
    WorkspaceService,
  });
  const navigationPanelService = useService(NavigationPanelService);
  const DocNode = useContext(NotesTreeDocNodeContext);
  const [renaming, setRenaming] = useState(false);
  // Member sharing requires the server; local workspaces group docs only.
  const supportsMembers = workspaceService.workspace.flavour !== 'local';

  const projects = useLiveData(projectsService.projects.projects$);
  const project = useMemo(
    () => projects?.find(p => p.id === projectId),
    [projects, projectId]
  );
  const childProjects = useMemo(
    () => (projects ?? []).filter(p => p.parentId === projectId),
    [projects, projectId]
  );
  // Projects this one may move into: not itself and not one of its
  // descendants (that would make a cycle; the server rejects it too).
  const parentCandidates = useMemo(() => {
    const all = projects ?? [];
    const excluded = new Set([projectId]);
    let added = true;
    while (added) {
      added = false;
      for (const p of all) {
        if (p.parentId && excluded.has(p.parentId) && !excluded.has(p.id)) {
          excluded.add(p.id);
          added = true;
        }
      }
    }
    return all.filter(p => !excluded.has(p.id) && p.id !== project?.parentId);
  }, [projects, projectId, project?.parentId]);

  const path = useMemo(
    () => [...(parentPath ?? []), `project-${projectId}`],
    [parentPath, projectId]
  );
  const collapsed = useLiveData(navigationPanelService.collapsed$(path));
  const setCollapsed = useCallback(
    (value: boolean) => {
      navigationPanelService.setCollapsed(path, value);
    },
    [navigationPanelService, path]
  );

  const handleRename = useCallback(
    (newName: string) => {
      const from = project?.name;
      projectsService
        .renameProject(projectId, newName)
        .then(() =>
          from
            ? projectBoardService.rename(projectId, from, newName)
            : undefined
        )
        .catch(console.error);
    },
    [project?.name, projectBoardService, projectId, projectsService]
  );

  const handleDelete = useCallback(() => {
    projectsService
      .deleteProject(projectId)
      .then(() => projectBoardService.discard(projectId))
      .catch(console.error);
    toast(t['com.notesgraph.projects.delete-project.toast']());
  }, [projectBoardService, projectId, projectsService, t]);

  const handleManageMembers = useCallback(() => {
    workspaceDialogService.open('project-members', { projectId });
  }, [projectId, workspaceDialogService]);

  const handleSetParent = useCallback(
    (parentId: string | null) => {
      projectsService.setProjectParent(projectId, parentId).catch(err => {
        console.error(err);
        toast(err instanceof Error ? err.message : String(err));
      });
    },
    [projectId, projectsService]
  );

  const operations = useMemo<NodeOperation[]>(
    () => [
      {
        index: 50,
        view: (
          <MenuItem onClick={() => setRenaming(true)}>{t['Rename']()}</MenuItem>
        ),
      },
      ...(supportsMembers
        ? [
            {
              index: 60,
              view: (
                <MenuItem
                  prefixIcon={<MemberIcon />}
                  onClick={handleManageMembers}
                  data-testid="project-manage-members-button"
                >
                  {t['com.notesgraph.projects.manage-members']()}
                </MenuItem>
              ),
            },
          ]
        : []),
      {
        index: 70,
        view: (
          <MenuSub
            triggerOptions={{
              prefixIcon: <MoveToIcon />,
              'data-testid': 'project-move-into-project-button',
            }}
            items={
              parentCandidates.length > 0 ? (
                parentCandidates.map(candidate => (
                  <MenuItem
                    key={candidate.id}
                    prefixIcon={<FolderIcon />}
                    onClick={() => handleSetParent(candidate.id)}
                  >
                    {candidate.name}
                  </MenuItem>
                ))
              ) : (
                <MenuItem disabled>
                  {t['com.notesgraph.projects.move-into-project.empty']()}
                </MenuItem>
              )
            }
          >
            {t['com.notesgraph.projects.move-into-project']()}
          </MenuSub>
        ),
      },
      ...(project?.parentId
        ? [
            {
              index: 71,
              view: (
                <MenuItem
                  prefixIcon={<ArrowUpBigTopIcon />}
                  onClick={() => handleSetParent(null)}
                  data-testid="project-move-to-top-level-button"
                >
                  {t['com.notesgraph.projects.move-to-top-level']()}
                </MenuItem>
              ),
            },
          ]
        : []),
      {
        index: 9999,
        view: <MenuSeparator key="menu-separator" />,
      },
      {
        index: 10000,
        view: (
          <MenuItem
            type="danger"
            prefixIcon={<DeleteIcon />}
            onClick={handleDelete}
            data-testid="project-delete-button"
          >
            {t['Delete']()}
          </MenuItem>
        ),
      },
    ],
    [
      handleDelete,
      handleManageMembers,
      handleSetParent,
      parentCandidates,
      project?.parentId,
      supportsMembers,
      t,
    ]
  );

  if (!project) {
    return null;
  }

  return (
    <NavigationPanelTreeNode
      icon={FolderIcon}
      name={project.name}
      collapsed={collapsed}
      setCollapsed={setCollapsed}
      collapsible
      reorderable={reorderable}
      operations={operations}
      data-testid={`navigation-panel-project-${projectId}`}
    >
      {renaming && (
        <RenameModal
          open
          onOpenChange={setRenaming}
          onRename={handleRename}
          currentName={project.name}
        />
      )}
      <ProjectBoardNode project={project} />
      {childProjects
        // Guard against a cycle in bad data: never render an ancestor again.
        .filter(child => !path.includes(`project-${child.id}`))
        .map(child => (
          <NavigationPanelProjectNode
            key={child.id}
            projectId={child.id}
            reorderable={false}
            parentPath={path}
          />
        ))}
      {project.docIds.map(docId => (
        <DocNode
          key={docId}
          docId={docId}
          reorderable={false}
          parentPath={path}
        />
      ))}
    </NavigationPanelTreeNode>
  );
};
