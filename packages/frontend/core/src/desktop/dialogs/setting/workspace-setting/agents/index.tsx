import { MoreHorizontalIcon } from '@blocksuite/icons/rc';
import {
  Button,
  Menu,
  MenuItem,
  Modal,
  Switch,
  useConfirmModal,
} from '@notesgraph/component';
import { SettingHeader } from '@notesgraph/component/setting-components';
import { useWorkspaceInfo } from '@notesgraph/core/components/hooks/use-workspace-info';
import {
  type Agent,
  AGENT_TEMPLATES,
  type AgentDraft,
  AgentIcon,
  AgentRulesService,
  type AgentScope,
  AgentsService,
  type AgentTemplate,
  deviceHarnessName,
  isDeviceClaudeModel,
  type LibraryItem,
  RemoteAgentRunnerService,
} from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { FrameworkScope, useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useState } from 'react';

import { agentDraftFromLibrary, ImportBox } from '../skill-library';
import { AgentEditor } from './agent-editor';
import { ModelAndEffort } from './model-effort';
import * as styles from './styles.css';

const targetSummary = (agent: Agent) => {
  const labels: Record<string, string> = {
    block: 'block',
    selection: 'selection',
    doc: 'note',
  };
  const names = agent.targets.map(t => labels[t] ?? t);
  return names.length ? names.join(', ') : 'nothing';
};

const harnessSummary = (agent: Agent) => {
  const where =
    agent.harness === 'remote'
      ? `on ${agent.deviceKey ?? 'a device'}`
      : agent.harness === 'cloud' || agent.harness === 'research'
        ? 'in the cloud'
        : 'on this device';
  const engine =
    agent.harness === 'research' ? 'Research' : deviceHarnessName(agent.model);
  return engine ? `${engine} ${where}` : where;
};

const AgentList = ({
  title,
  desc,
  agents,
  onEdit,
  onDelete,
  onToggle,
  onDuplicate,
  onMove,
  moveLabel,
  emptyText,
}: {
  title: string;
  desc: string;
  agents: Agent[];
  onEdit: (agent: Agent) => void;
  onDelete: (agent: Agent) => void;
  onToggle: (agent: Agent, enabled: boolean) => void;
  onDuplicate: (agent: Agent) => void;
  onMove: (agent: Agent) => void;
  moveLabel: string;
  emptyText: string;
}) => (
  <div>
    <div className={styles.groupTitle}>{title}</div>
    <div className={styles.groupDesc}>{desc}</div>
    <div className={styles.list} style={{ marginTop: 10 }}>
      {agents.length === 0 ? (
        <div className={styles.empty}>{emptyText}</div>
      ) : (
        agents.map(agent => (
          <div
            key={agent.id}
            className={styles.row}
            data-disabled={!agent.enabled || undefined}
            data-testid="agent-row"
          >
            <button
              className={styles.rowMain}
              onClick={() => onEdit(agent)}
              title={`Edit ${agent.name}`}
            >
              <span className={styles.rowEmoji}>
                <AgentIcon agent={agent} />
              </span>
              <div className={styles.rowText}>
                <span className={styles.rowName}>{agent.name}</span>
                <span className={styles.rowMeta}>
                  On {targetSummary(agent)} · {harnessSummary(agent)} ·{' '}
                  {agent.tools.length}{' '}
                  {agent.tools.length === 1 ? 'tool' : 'tools'}
                  {isDeviceClaudeModel(agent.model)
                    ? ''
                    : ` · max ${agent.maxSteps} steps`}
                </span>
              </div>
            </button>
            <div className={styles.rowActions}>
              <Switch
                checked={agent.enabled}
                onChange={enabled => onToggle(agent, enabled)}
              />
              <Menu
                items={
                  <>
                    <MenuItem onClick={() => onEdit(agent)}>Edit</MenuItem>
                    <MenuItem onClick={() => onDuplicate(agent)}>
                      Duplicate
                    </MenuItem>
                    <MenuItem onClick={() => onMove(agent)}>
                      {moveLabel}
                    </MenuItem>
                    <MenuItem type="danger" onClick={() => onDelete(agent)}>
                      Delete
                    </MenuItem>
                  </>
                }
              >
                <Button
                  variant="plain"
                  prefix={<MoreHorizontalIcon />}
                  data-testid="agent-row-more"
                />
              </Menu>
            </div>
          </div>
        ))
      )}
    </div>
  </div>
);

/**
 * The way into the workspace's "Agent rules" note, which every run reads
 * when it starts. Opens the note, creating it first, seeded with the
 * conventions agents follow now, when there isn't one.
 */
const AgentRules = ({ onCloseSetting }: { onCloseSetting?: () => void }) => {
  const agentRules = useService(AgentRulesService);
  const workbench = useService(WorkbenchService).workbench;
  const [opening, setOpening] = useState(false);

  const open = useCallback(() => {
    setOpening(true);
    agentRules
      .openOrCreate()
      .then(docId => {
        workbench.openDoc(docId);
        onCloseSetting?.();
      })
      .catch(err => console.error('Failed to open the agent rules', err))
      .finally(() => setOpening(false));
  }, [agentRules, workbench, onCloseSetting]);

  return (
    <div>
      <div className={styles.groupTitle}>Agent rules</div>
      <div className={styles.listHeader}>
        <div className={styles.groupDesc}>
          A note every agent reads when a run starts: where things are filed,
          how notes are named, which tags to use. Change it to change how agents
          work, from the next run on.
        </div>
        <Button onClick={open} loading={opening} data-testid="edit-agent-rules">
          Edit agent rules
        </Button>
      </div>
    </div>
  );
};

/**
 * New agent → From GitHub: the skill library's import, after which every
 * imported agent file becomes a workspace agent. Skills imported alongside
 * stay in the library, to give agents in the editor.
 */
const ImportAgentsDialog = ({ onClose }: { onClose: () => void }) => {
  const agentsService = useService(AgentsService);
  const workspaceId = useService(WorkspaceService).workspace.id;

  const onImported = useCallback(
    (items: LibraryItem[]) => {
      const existing = agentsService.agents$.value;
      const made: string[] = [];
      const updated: string[] = [];
      for (const item of items) {
        if (item.kind !== 'agent') continue;
        // An agent file imported again: the agent made from it takes the new
        // instructions instead of a second agent being made.
        const before = existing.find(agent => agent.skills?.includes(item.ref));
        if (before) {
          agentsService.update(before, {
            instructions: item.agent?.instructions ?? '',
          });
          updated.push(before.name);
        } else {
          made.push(
            agentsService.create('workspace', agentDraftFromLibrary(item)).name
          );
        }
      }
      const quote = (names: string[]) =>
        names.map(name => `“${name}”`).join(', ');
      const skills = items.length - made.length - updated.length;
      return [
        made.length
          ? `Made ${made.length === 1 ? 'the agent' : 'the agents'} ${quote(made)} on the Cloud runner.`
          : '',
        updated.length ? `Updated the instructions of ${quote(updated)}.` : '',
        made.length || updated.length
          ? ''
          : 'No agent files were imported, so no agents were made.',
        skills
          ? `${skills} ${skills === 1 ? 'skill went' : 'skills went'} to the Skill library; give ${skills === 1 ? 'it' : 'them'} to an agent under Skills in the agent editor.`
          : '',
      ]
        .filter(Boolean)
        .join(' ');
    },
    [agentsService]
  );

  return (
    <Modal
      open
      onOpenChange={open => !open && onClose()}
      title="New agent from GitHub"
      description="Each agent file you import becomes an agent shared with the workspace, running Claude Code on the Cloud runner. Its permissions and what it needs are under Skill library."
      width={560}
    >
      <ImportBox workspaceId={workspaceId} onImported={onImported} />
    </Modal>
  );
};

const WorkspaceSettingAgentsMain = ({
  onCloseSetting,
}: {
  onCloseSetting?: () => void;
}) => {
  const agentsService = useService(AgentsService);
  const personal = useLiveData(agentsService.personalAgents$);
  const shared = useLiveData(agentsService.workspaceAgents$);
  const { openConfirmModal } = useConfirmModal();

  const [editing, setEditing] = useState<Agent | undefined>();
  const [creatingScope, setCreatingScope] = useState<AgentScope | undefined>();
  const [template, setTemplate] = useState<AgentTemplate | undefined>();
  const [importing, setImporting] = useState(false);
  // The library lives on the server: a local workspace has none.
  const libraryOn = useLiveData(
    useService(FeatureFlagService).flags.enable_skill_library.$
  );
  const hasServer = useService(RemoteAgentRunnerService).hasServer;
  const canImport = libraryOn && hasServer;
  const videoMakerOn = useLiveData(
    useService(FeatureFlagService).flags.enable_video_maker.$
  );
  const modelSettingsOn =
    useLiveData(
      useService(FeatureFlagService).flags.enable_agent_model_settings.$
    ) && hasServer;

  const handleCreate = useCallback(
    (draft: AgentDraft) => {
      if (!creatingScope) return;
      agentsService.create(creatingScope, draft);
    },
    [agentsService, creatingScope]
  );

  const handleEdit = useCallback(
    (draft: AgentDraft) => {
      if (!editing) return;
      agentsService.update(editing, draft);
    },
    [agentsService, editing]
  );

  const handleDelete = useCallback(
    (agent: Agent) => {
      openConfirmModal({
        title: `Delete "${agent.name}"?`,
        description:
          agent.scope === 'workspace'
            ? 'It will disappear for everyone in this workspace. Past runs stay in your history.'
            : 'Past runs stay in your history.',
        confirmText: 'Delete',
        confirmButtonOptions: { variant: 'error' },
        onConfirm: () => agentsService.delete(agent),
      });
    },
    [agentsService, openConfirmModal]
  );

  return (
    <div className={styles.main}>
      <div className={styles.listHeader}>
        <div className={styles.groupDesc}>
          An agent is a saved instruction you can run against a block, a
          selection, or a whole note.
        </div>
        <Menu
          items={
            <>
              {canImport ? (
                <MenuItem
                  onClick={() => setImporting(true)}
                  data-testid="new-agent-from-github"
                >
                  From GitHub…
                </MenuItem>
              ) : null}
              <MenuItem onClick={() => setCreatingScope('personal')}>
                Just for me
              </MenuItem>
              <MenuItem onClick={() => setCreatingScope('workspace')}>
                Shared with the workspace
              </MenuItem>
              {AGENT_TEMPLATES.filter(
                t => t.id !== 'video-maker' || videoMakerOn
              ).map(t => (
                <MenuItem
                  key={t.id}
                  onClick={() => {
                    setTemplate(t);
                    setCreatingScope('personal');
                  }}
                  data-testid={`new-agent-${t.id}`}
                >
                  From template: {t.label}
                </MenuItem>
              ))}
            </>
          }
        >
          <Button variant="primary" data-testid="new-agent">
            New agent
          </Button>
        </Menu>
      </div>

      <AgentRules onCloseSetting={onCloseSetting} />

      {modelSettingsOn ? <ModelAndEffort /> : null}

      <AgentList
        title="My agents"
        desc="Private to you, synced to your own devices."
        agents={personal}
        onEdit={setEditing}
        onDelete={handleDelete}
        onToggle={(agent, enabled) => agentsService.setEnabled(agent, enabled)}
        onDuplicate={agent => agentsService.duplicate(agent)}
        onMove={agent => agentsService.move(agent, 'workspace')}
        moveLabel="Share with workspace"
        emptyText="No agents yet."
      />

      <AgentList
        title="Workspace agents"
        desc="Shared with everyone in this workspace."
        agents={shared}
        onEdit={setEditing}
        onDelete={handleDelete}
        onToggle={(agent, enabled) => agentsService.setEnabled(agent, enabled)}
        onDuplicate={agent => agentsService.duplicate(agent)}
        onMove={agent => agentsService.move(agent, 'personal')}
        moveLabel="Make private to me"
        emptyText="No shared agents yet."
      />

      {importing ? (
        <ImportAgentsDialog onClose={() => setImporting(false)} />
      ) : null}

      {creatingScope ? (
        <AgentEditor
          scope={creatingScope}
          template={template?.draft}
          open
          onOpenChange={open => {
            if (open) return;
            setCreatingScope(undefined);
            setTemplate(undefined);
          }}
          onSubmit={handleCreate}
        />
      ) : null}

      {editing ? (
        <AgentEditor
          agent={editing}
          scope={editing.scope}
          open
          onOpenChange={open => !open && setEditing(undefined)}
          onSubmit={handleEdit}
        />
      ) : null}
    </div>
  );
};

export const WorkspaceSettingAgents = ({
  onCloseSetting,
}: {
  onCloseSetting?: () => void;
}) => {
  const workspace = useService(WorkspaceService).workspace;
  const workspaceInfo = useWorkspaceInfo(workspace);

  if (workspace === null) {
    return null;
  }

  return (
    <FrameworkScope scope={workspace.scope}>
      <SettingHeader
        title="Agents"
        subtitle={`Agents in ${workspaceInfo?.name || 'this workspace'}`}
      />
      <WorkspaceSettingAgentsMain onCloseSetting={onCloseSetting} />
    </FrameworkScope>
  );
};
