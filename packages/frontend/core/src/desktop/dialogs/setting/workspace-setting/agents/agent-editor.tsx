import { EditIcon, ToolIcon } from '@blocksuite/icons/rc';
import {
  Button,
  Checkbox,
  type IconData,
  IconPicker,
  IconRenderer,
  Input,
  Menu,
  MenuItem,
  Modal,
  Scrollable,
  Switch,
} from '@notesgraph/component';
import { AiIconGenerator } from '@notesgraph/core/blocksuite/block-suite-editor/doc-banner';
import {
  type Agent,
  AGENT_SKILLS,
  type AgentAccess,
  type AgentDraft,
  type AgentHarness,
  agentIconData,
  type AgentKind,
  agentKind,
  type AgentScope,
  type AgentTargetKind,
  CLAUDE_CODE_MODEL,
  CLOUD_DEVICE_KEY,
  DEFAULT_MAX_STEPS,
  defaultSkillsFor,
  editorHarness,
  FILE_TOOLS,
  isDeviceClaudeModel,
  type LibraryItem,
  RemoteAgentRunnerService,
  RESEARCH_MODEL,
  savedPlacement,
  type SkillNote,
  VIDEO_EDITOR_MODEL,
  VIDEO_MAKER_MODEL,
  WORKFLOW_MODEL,
} from '@notesgraph/core/modules/agents';
import {
  AIModelService,
  LOCAL_MODELS,
} from '@notesgraph/core/modules/ai-button/services/models';
import { useSignalValue } from '@notesgraph/core/modules/doc-info/utils';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useState } from 'react';

import * as styles from './styles.css';

/**
 * The read-only MCP tools an agent may be given in phase 1. The executor
 * enforces this same list at call time — this is the picker, not the gate.
 */
const READ_TOOLS: { name: string; desc: string }[] = [
  {
    name: 'read_document',
    desc: 'Read one note (a long one as its outline first)',
  },
  { name: 'list_blocks', desc: "List a note's blocks" },
  { name: 'list_documents', desc: 'List notes in the workspace' },
  { name: 'semantic_search', desc: 'Meaning-based search' },
  { name: 'keyword_search', desc: 'Term-based search' },
  { name: 'search_blocks', desc: 'Search individual blocks' },
  { name: 'get_board', desc: 'Read a task board' },
  { name: 'get_backlinks', desc: 'What links here' },
  { name: 'get_links', desc: 'What this links to' },
  { name: 'get_neighbors', desc: 'Notes within a few links' },
  { name: 'shortest_path', desc: 'How two notes connect' },
  { name: 'query_graph', desc: 'Explore the notes around a topic' },
  { name: 'notes_health', desc: 'Orphans, broken links, stubs, stale facts' },
];

interface ToolChoice {
  name: string;
  desc: string;
  group: string;
  mutates: boolean;
}

/**
 * Every tool an agent can be given, in one list.
 *
 * Notes and folder-file tools were two separate checkbox grids, which made the
 * dialog tall enough to push the save button off a short screen. One tag input
 * over a single catalog shows only what is actually selected.
 */
const ALL_TOOLS: ToolChoice[] = [
  ...READ_TOOLS.map(tool => ({ ...tool, group: 'Notes', mutates: false })),
  ...FILE_TOOLS.map(tool => ({
    name: tool.name,
    desc: tool.desc,
    group: 'Folder files',
    mutates: tool.mutates,
  })),
];

const toolByName = (name: string): ToolChoice | undefined =>
  ALL_TOOLS.find(tool => tool.name === name);

/**
 * The harness a remote agent runs in, shown as "Harness" and saved as the
 * agent's `model`. Blank is whatever the device is set up to use
 * (`ai.provider` in its wf config).
 */
const REMOTE_HARNESSES = [
  {
    id: CLAUDE_CODE_MODEL,
    name: 'Claude Code',
    category: 'asks you, remembers in your notes',
  },
  {
    id: WORKFLOW_MODEL,
    name: 'Workflow',
    category: 'Claude Code as wf start + wf ai: ticket, branch, worktree',
  },
  {
    id: RESEARCH_MODEL,
    name: 'Research (OmniSeek)',
    category: 'Claude Code + OmniSeek: deep, cross-lingual, cited',
  },
  {
    id: VIDEO_EDITOR_MODEL,
    name: 'Video editor (video-use)',
    category: 'Claude Code + ffmpeg: transcribe, cut, preview on your phone',
  },
];

/** Behind enable_video_maker; added to REMOTE_HARNESSES when it is on. */
const VIDEO_MAKER_HARNESS = {
  id: VIDEO_MAKER_MODEL,
  name: 'Video maker (HyperFrames)',
  category:
    'Claude Code + HyperFrames: records, animates, preview on your phone',
};

/** Where an agent runs ("Runs on"), saved as the agent's `harness`. */
const ENVIRONMENTS: {
  value: AgentHarness | undefined;
  label: string;
  note: string;
}[] = [
  {
    value: undefined,
    label: 'Default',
    note: 'On-device until a cloud runtime is available',
  },
  {
    value: 'on-device',
    label: 'On-device model',
    note: 'Runs in this browser via WebLLM',
  },
  {
    value: 'cloud',
    label: 'Cloud (server copilot)',
    note: "The server's copilot model, or Claude Code on the server's runner",
  },
  {
    value: 'remote',
    label: 'Remote device',
    note: 'Runs on a machine registered in the device registry',
  },
  {
    value: 'research',
    label: 'Research (server)',
    note: 'Server copilot with OmniSeek search and reading tools; needs OmniSeek on the server',
  },
];

/** What a run is for ("Type"), saved as the agent's `kind`. */
const KINDS: { value: AgentKind; label: string; note: string }[] = [
  {
    value: 'answer',
    label: 'Answers',
    note: 'Replies in the panel; nothing is written to the note',
  },
  {
    value: 'worker',
    label: 'Works in the note',
    note: 'Edits the note itself — works a task list, fills in blocks',
  },
  {
    value: 'fan-out',
    label: 'Fans out over sub-blocks',
    note: 'Starts one run per block under the one it is run on, side by side',
  },
];

/** What a device or cloud run may do without asking, saved as `access`. */
const ACCESS_LEVELS: { value: AgentAccess; label: string; note: string }[] = [
  {
    value: 'read',
    label: 'Read only',
    note: 'reads notes, files and the web; refuses anything else',
  },
  {
    value: 'write',
    label: 'Write notes',
    note: 'also writes notes; asks before shell commands and file edits',
  },
  {
    value: 'manage',
    label: 'Edit files',
    note: 'also edits files without asking; asks before shell commands',
  },
  {
    value: 'full',
    label: 'Everything',
    note: 'as if you pressed Allow all at the start',
  },
];

/** A cost cap typed into the editor: a positive number, or blank for none. */
const parseCostCap = (text: string): number | undefined | null => {
  const trimmed = text.trim().replace(/^\$/, '');
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : null;
};

const OS_LABEL: Record<string, string> = {
  macos: 'macOS',
  linux: 'Linux',
  windows: 'Windows',
};

const TARGETS: { kind: AgentTargetKind; label: string }[] = [
  { kind: 'block', label: 'A single block' },
  { kind: 'selection', label: 'A selection' },
  { kind: 'doc', label: 'A whole note' },
];

export interface AgentEditorProps {
  /** Editing an existing agent, or undefined when creating one. */
  agent?: Agent;
  /** Pre-fills a new agent; ignored when editing. */
  template?: AgentDraft;
  /** Scope for a new agent; ignored when editing. */
  scope: AgentScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (draft: AgentDraft) => void;
}

export const AgentEditor = ({
  agent,
  template,
  scope,
  open,
  onOpenChange,
  onSubmit,
}: AgentEditorProps) => {
  const seed: Partial<AgentDraft> | undefined = agent ?? template;
  const [name, setName] = useState(seed?.name ?? '');
  const [icon, setIcon] = useState<IconData | undefined>(
    agent ? agentIconData(agent) : undefined
  );
  const [instructions, setInstructions] = useState(seed?.instructions ?? '');
  // Left unset until picked, so an older agent keeps following its harness
  // (see `agentKind`) rather than being pinned by merely opening the editor.
  const [kind, setKind] = useState<AgentKind | undefined>(seed?.kind);
  const [tools, setTools] = useState<string[]>(
    seed?.tools ?? READ_TOOLS.slice(0, 5).map(t => t.name)
  );
  const [targets, setTargets] = useState<AgentTargetKind[]>(
    seed?.targets ?? ['block', 'selection', 'doc']
  );
  const [maxSteps, setMaxSteps] = useState(seed?.maxSteps ?? DEFAULT_MAX_STEPS);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [harness, setHarness] = useState<AgentHarness | undefined>(
    editorHarness(seed?.harness, seed?.model, seed?.deviceKey)
  );
  const [model, setModel] = useState<string | undefined>(seed?.model);
  // Unset follows the model's default set; ticking one pins an explicit list.
  const [skills, setSkills] = useState<string[] | undefined>(seed?.skills);
  const [deviceKey, setDeviceKey] = useState<string | undefined>(
    seed?.deviceKey
  );
  // Claude Code picked under Cloud runs on the server's runner (see
  // `savedPlacement`), the same as picking that runner as the device.
  const claudeOnCloud = harness === 'cloud' && isDeviceClaudeModel(model);
  const claudeHarness =
    isDeviceClaudeModel(model) && (harness === 'remote' || claudeOnCloud);
  // The server's own runner (tools/agent-runner), registered as `cloud`.
  const onCloud =
    (harness === 'remote' && deviceKey === CLOUD_DEVICE_KEY) || claudeOnCloud;
  // Permission level and cost cap go with the job a device or the server's
  // runner claims; the in-browser and copilot runtimes have neither.
  const runsAsJob = harness === 'remote' || claudeOnCloud;
  const [access, setAccess] = useState<AgentAccess | undefined>(seed?.access);
  const [costCapText, setCostCapText] = useState(
    seed?.maxCostUsd ? String(seed.maxCostUsd) : ''
  );
  const costCap = parseCostCap(costCapText);
  const modelService = useService(AIModelService);
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceService = useService(WorkspaceService);
  // Skills for the runs in the tab too (on-device, server copilot,
  // Research), which read them in their prompt; the server gives the text,
  // so a local workspace has none.
  const skillsEverywhere = useLiveData(
    useService(FeatureFlagService).flags.enable_agent_skills_everywhere.$
  );
  const showSkills =
    claudeHarness || (!!skillsEverywhere && remoteRunner.hasServer);
  const videoMakerOn = useLiveData(
    useService(FeatureFlagService).flags.enable_video_maker.$
  );
  // A saved video-maker agent keeps its option with the flag off.
  const remoteHarnesses =
    videoMakerOn || model === VIDEO_MAKER_MODEL
      ? [...REMOTE_HARNESSES, VIDEO_MAKER_HARNESS]
      : REMOTE_HARNESSES;
  // A Claude model has a default set; the others start with none.
  const defaultSkills = claudeHarness ? defaultSkillsFor(model) : [];
  const [devices, setDevices] = useState<
    { key: string; name: string; state: string; kind: string }[]
  >([]);
  const [devicesError, setDevicesError] = useState<string | undefined>();
  // The workspace's "Skill: <name>" notes, offered beside the catalog.
  const [skillNotes, setSkillNotes] = useState<SkillNote[]>([]);
  // The workspace's skill library (Settings → Skill library), offered too.
  const [librarySkills, setLibrarySkills] = useState<LibraryItem[]>([]);
  useEffect(() => {
    if (!showSkills) return;
    const workspaceId = workspaceService.workspace?.id;
    if (!workspaceId) return;
    let cancelled = false;
    remoteRunner
      .skillNotes(workspaceId)
      .then(list => {
        if (!cancelled) setSkillNotes(list);
      })
      .catch(() => {});
    remoteRunner
      .library(workspaceId)
      .then(list => {
        if (!cancelled) {
          setLibrarySkills(list.filter(item => item.kind === 'skill'));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showSkills, remoteRunner, workspaceService]);

  // Load the fleet only once "Remote device" is actually chosen: most agents
  // never are, and this is a network call.
  useEffect(() => {
    if (harness !== 'remote') return;
    const workspaceId = workspaceService.workspace?.id;
    if (!workspaceId) return;

    let cancelled = false;
    setDevicesError(undefined);
    remoteRunner
      .agentTargets(workspaceId)
      .then(list => {
        if (!cancelled) setDevices(list);
      })
      .catch((error: Error) => {
        // An unreachable registry shouldn't blank the form — say so and
        // leave whatever device was already selected intact.
        if (!cancelled) setDevicesError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [harness, remoteRunner, workspaceService]);
  // A plain `.value` read wouldn't re-render when the list loads — the models
  // arrive asynchronously and depend on which backend is selected.
  const backendModels = useSignalValue(modelService.models) ?? [];
  // Follow the agent's own harness, not the workspace's backend setting —
  // picking "on-device" should offer on-device models even when the workspace
  // is pointed at the cloud.
  // The default harness runs on-device (see `harnessFor`), so it gets the
  // on-device models too.
  // Cloud offers Claude Code on the server's runner next to its copilot models.
  const availableHarnesses =
    harness === 'remote'
      ? remoteHarnesses
      : harness === 'cloud'
        ? [...remoteHarnesses, ...backendModels]
        : harness === 'research'
          ? backendModels
          : LOCAL_MODELS;

  // Tools not yet picked, so the menu only ever offers something new.
  const unusedTools = ALL_TOOLS.filter(tool => !tools.includes(tool.name));

  const toggle = useCallback(<T,>(list: T[], value: T): T[] => {
    return list.includes(value)
      ? list.filter(v => v !== value)
      : [...list, value];
  }, []);

  // A nameless agent is unpickable in a menu, and one with no target can never
  // be offered anywhere — block both rather than letting them be saved. A
  // remote agent with no device would fail at run time instead, which is a
  // worse place to find out.
  const canSave =
    name.trim().length > 0 &&
    targets.length > 0 &&
    (harness !== 'remote' || !!deviceKey) &&
    (!runsAsJob || costCap !== null);

  const handleSubmit = useCallback(() => {
    if (!canSave) return;
    onSubmit({
      name: name.trim(),
      icon,
      instructions: instructions.trim(),
      kind,
      ...savedPlacement(harness, model, deviceKey),
      tools,
      skills: showSkills ? skills : undefined,
      targets,
      output: 'panel',
      maxSteps,
      maxCostUsd: runsAsJob ? (costCap ?? undefined) : undefined,
      access: runsAsJob ? access : undefined,
      enabled: agent?.enabled ?? true,
    });
    onOpenChange(false);
  }, [
    access,
    agent,
    canSave,
    showSkills,
    costCap,
    runsAsJob,
    deviceKey,
    harness,
    icon,
    instructions,
    kind,
    model,
    maxSteps,
    name,
    onOpenChange,
    onSubmit,
    skills,
    targets,
    tools,
  ]);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={agent ? 'Edit agent' : 'New agent'}
      description={
        scope === 'workspace' && !agent
          ? 'Everyone in this workspace will be able to run it.'
          : undefined
      }
      width={560}
    >
      <div className={styles.editor}>
        {/* A plain overflow:auto div shows nothing here: global.css sets
            `* { scrollbar-width: none }` and zeroes ::-webkit-scrollbar, so
            native scrollbars are off app-wide. Scrollable is the app's way
            back to a visible one; type="auto" shows it only when the form
            actually overflows. */}
        <Scrollable.Root type="auto" className={styles.editorScrollRoot}>
          <Scrollable.Viewport className={styles.editorBody}>
            <div className={styles.field}>
              <span className={styles.label}>Name</span>
              <Input
                value={name}
                onChange={setName}
                placeholder="Break into subtasks"
                data-testid="agent-editor-name"
              />
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Icon</span>
              <div className={styles.iconRow} data-testid="agent-editor-icon">
                {/* The icon itself stays on screen; the pen is what opens the
                picker, so the current choice is always visible rather than
                hidden behind a button you have to press to see. */}
                <span className={styles.iconPreview}>
                  <IconRenderer data={icon} fallback={<ToolIcon />} />
                </span>
                <Menu
                  rootOptions={{
                    open: pickerOpen,
                    onOpenChange: setPickerOpen,
                    modal: true,
                  }}
                  contentOptions={{
                    side: 'bottom',
                    align: 'start',
                    sideOffset: 4,
                  }}
                  items={
                    <div
                      onWheel={e => e.stopPropagation()}
                      style={{ display: 'flex', alignItems: 'stretch' }}
                    >
                      <IconPicker
                        onSelect={data => {
                          setIcon(data);
                          setPickerOpen(false);
                        }}
                      />
                      <AiIconGenerator
                        subject={name.trim() || 'an assistant'}
                        onSelect={setIcon}
                        onApplied={() => setPickerOpen(false)}
                      />
                    </div>
                  }
                >
                  <Button
                    variant="plain"
                    prefix={<EditIcon />}
                    aria-label={icon ? 'Change icon' : 'Choose icon'}
                    title={icon ? 'Change icon' : 'Choose icon'}
                    data-testid="agent-editor-icon-edit"
                  />
                </Menu>
                {icon ? (
                  <Button variant="plain" onClick={() => setIcon(undefined)}>
                    Reset
                  </Button>
                ) : null}
              </div>
              <span className={styles.hint}>
                Same picker as a note’s icon — emoji, a built-in icon, or one
                generated with AI.
              </span>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Instructions</span>
              <textarea
                className={styles.textarea}
                value={instructions}
                onChange={e => setInstructions(e.target.value)}
                placeholder="Split this task into concrete subtasks. Keep each one to a single action."
                data-testid="agent-editor-instructions"
              />
              <span className={styles.hint}>
                The block or note being run against is supplied automatically.
              </span>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Type</span>
              {/* Until one is picked this shows what the harness implies, so
                  switching harness moves it along. */}
              <div className={styles.checkGrid} role="radiogroup">
                {KINDS.map(({ value, label, note }) => {
                  const picked = agentKind({ kind, harness, model }) === value;
                  return (
                    <label key={value} className={styles.check} title={note}>
                      <Checkbox
                        role="radio"
                        aria-checked={picked}
                        checked={picked}
                        onChange={() => setKind(value)}
                        data-testid={`agent-editor-kind-${value}`}
                      />
                      {label}
                    </label>
                  );
                })}
              </div>
              <span className={styles.hint}>
                An answer is shown in the run panel with a Copy button. A worker
                changes the note itself, so its run shows what it did instead. A
                fan-out works like a worker, but on a block with sub-blocks it
                starts a run on each sub-block at once.
              </span>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Can be run on</span>
              <div className={styles.checkGrid}>
                {TARGETS.map(({ kind, label }) => (
                  <label key={kind} className={styles.check}>
                    <Switch
                      checked={targets.includes(kind)}
                      onChange={() => setTargets(prev => toggle(prev, kind))}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Tools</span>
              <div className={styles.tagInput} data-testid="agent-editor-tools">
                {tools.map(toolName => {
                  const tool = toolByName(toolName);
                  return (
                    <span
                      key={toolName}
                      className={styles.tag}
                      data-mutates={tool?.mutates ? 'true' : 'false'}
                      title={tool?.desc ?? toolName}
                    >
                      {toolName}
                      <button
                        type="button"
                        className={styles.tagRemove}
                        aria-label={`Remove ${toolName}`}
                        onClick={() =>
                          setTools(prev => prev.filter(t => t !== toolName))
                        }
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
                {unusedTools.length > 0 && (
                  <Menu
                    contentOptions={{
                      side: 'bottom',
                      align: 'start',
                      sideOffset: 4,
                    }}
                    items={unusedTools.map(tool => (
                      <MenuItem
                        key={tool.name}
                        onSelect={() => setTools(prev => [...prev, tool.name])}
                      >
                        <span className={styles.tagMenuItem}>
                          <span>
                            {tool.name}
                            {tool.mutates ? ' · changes files' : ''}
                          </span>
                          <span className={styles.tagMenuDesc}>
                            {tool.group} — {tool.desc}
                          </span>
                        </span>
                      </MenuItem>
                    ))}
                  >
                    <button type="button" className={styles.tagAdd}>
                      + Add tool
                    </button>
                  </Menu>
                )}
              </div>
              <span className={styles.hint}>
                Note tools are read-only. Folder-file tools need a bound folder,
                never reach outside it, and keep a backup before any overwrite
                or delete.
              </span>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Runs on</span>
              {/* Checkboxes that act as one choice: ticking one unticks the
                  rest, and the ticked one stays ticked (an agent always runs
                  somewhere). */}
              <div className={styles.checkGrid} role="radiogroup">
                {ENVIRONMENTS.map(({ value, label, note }) => (
                  <label key={label} className={styles.check} title={note}>
                    <Checkbox
                      role="radio"
                      aria-checked={harness === value}
                      checked={harness === value}
                      onChange={() => setHarness(value)}
                      data-testid={`agent-editor-harness-${value ?? 'default'}`}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <span className={styles.hint}>
                On-device runs in this browser. Remote runs on a machine you
                have registered in the device registry. Cloud runs on the
                server: its copilot model, or Claude Code on its own runner.
              </span>
            </div>

            {harness === 'remote' ? (
              <div className={styles.field}>
                <span className={styles.label}>Device</span>
                <select
                  className={styles.select}
                  value={deviceKey ?? ''}
                  onChange={e => setDeviceKey(e.target.value || undefined)}
                  data-testid="agent-editor-device"
                >
                  <option value="">Pick a device…</option>
                  {/* A device already chosen but no longer listed — offline, or
                    its agent opt-in was revoked — stays selectable so opening
                    the editor can't silently clear it. */}
                  {deviceKey && !devices.some(d => d.key === deviceKey) ? (
                    <option value={deviceKey}>{deviceKey} (unavailable)</option>
                  ) : null}
                  {devices.map(device => (
                    <option key={device.key} value={device.key}>
                      {device.name || device.key}
                      {device.state && device.state !== 'online'
                        ? ` · ${device.state}`
                        : ''}
                    </option>
                  ))}
                </select>
                <span className={styles.hint}>
                  {devicesError
                    ? `Couldn't load devices: ${devicesError}`
                    : devices.length === 0
                      ? 'No devices accept agent work yet. Register one with ' +
                        '`wf deploy add <user>@<host> --agent`.'
                      : 'The device claims the run and reports back; nothing ' +
                        'connects to it from here.'}
                </span>
              </div>
            ) : null}

            <div className={styles.field}>
              <span className={styles.label}>Harness</span>
              <select
                className={styles.select}
                value={model ?? ''}
                onChange={e => setModel(e.target.value || undefined)}
                data-testid="agent-editor-model"
              >
                <option value="">Default for this runtime</option>
                {availableHarnesses.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.category ? ` · ${m.category}` : ''}
                  </option>
                ))}
              </select>
              <span className={styles.hint}>
                {onCloud && !model
                  ? '⚠ The Cloud runner needs a harness: pick Claude Code, ' +
                    'Workflow or Research. A default run there fails.'
                  : onCloud && model === WORKFLOW_MODEL
                    ? 'Runs on the server as a wf task in its own CLOUD project: ' +
                      'a CLOUD-n ticket, its own branch and worktree, wf ai’s ' +
                      'prompt and skills; it can install, test and push.'
                    : onCloud && model === CLAUDE_CODE_MODEL
                      ? 'Runs on the server with your notes as tools, in a fresh ' +
                        'worktree of the repo on its own branch; it can install, ' +
                        'test and push, and asks you here when it needs something.'
                      : onCloud && model === RESEARCH_MODEL
                        ? 'Claude Code with OmniSeek on the server: searches across ' +
                          'languages, reads papers and PDFs, follows citations, and ' +
                          'answers with sources.'
                        : onCloud &&
                            (model === VIDEO_EDITOR_MODEL ||
                              model === VIDEO_MAKER_MODEL)
                          ? '⚠ The server’s runner has no ffmpeg or Chrome for video. ' +
                            'Pick a Mac under Remote device.'
                          : harness === 'remote'
                            ? model === CLAUDE_CODE_MODEL
                              ? 'Runs the claude CLI on the device with your notes as tools. ' +
                                'When it needs a fact or a permission it asks you here, then ' +
                                'saves the answer to your notes so it does not ask again.'
                              : model === WORKFLOW_MODEL
                                ? 'The same Claude Code, started like `wf start` + `wf ai`: ' +
                                  'a ticket in the device’s task backend, its own branch and ' +
                                  'worktree, and the project’s Claude account and skills.'
                                : model === RESEARCH_MODEL
                                  ? 'Claude Code with OmniSeek on the device: searches across ' +
                                    'languages, reads papers and PDFs, follows citations, and ' +
                                    'answers with sources. Needs OmniSeek running on that device.'
                                  : model === VIDEO_EDITOR_MODEL
                                    ? 'Claude Code with the video-use skill on the device: it ' +
                                      'transcribes the footage, proposes a cut, and sends each ' +
                                      'preview to you here to approve or revise. The run ' +
                                      'installs ffmpeg and Python if they are missing ' +
                                      '(Homebrew on a Mac) and sets up the rest.'
                                    : model === VIDEO_MAKER_MODEL
                                      ? 'Claude Code with HyperFrames on the device: it records ' +
                                        'the web app in demo mode and wf in a terminal, builds ' +
                                        'the video from the note’s script, and sends each preview ' +
                                        'to you here to approve or revise. The run installs ' +
                                        'Node 22.19+, ffmpeg and VHS if they are missing ' +
                                        '(Homebrew on a Mac).'
                                      : "Default runs the device's configured AI provider."
                            : harness === 'research'
                              ? 'The server’s model researches with OmniSeek: searches across ' +
                                'languages, reads pages and papers, follows citations, and ' +
                                'answers with sources.'
                              : harness === 'cloud'
                                ? 'Claude Code, Workflow and Research run on the server’s own ' +
                                  'runner; any other choice is the server copilot’s model.'
                                : 'A different on-device model is downloaded the first time it runs.'}
              </span>
            </div>

            {showSkills ? (
              <div className={styles.field}>
                <span className={styles.label}>Skills</span>
                <div className={styles.checkGrid}>
                  {AGENT_SKILLS.map(({ name: skill, desc }) => {
                    const current = skills ?? defaultSkills;
                    return (
                      <label key={skill} className={styles.check} title={desc}>
                        <Checkbox
                          checked={current.includes(skill)}
                          onChange={() => setSkills(toggle(current, skill))}
                          data-testid={`agent-editor-skill-${skill}`}
                        />
                        {skill}
                      </label>
                    );
                  })}
                  {skillNotes.map(({ ref, name: skill, title }) => {
                    const current = skills ?? defaultSkills;
                    return (
                      <label
                        key={ref}
                        className={styles.check}
                        title={`From the note “${title}”`}
                      >
                        <Checkbox
                          checked={current.includes(ref)}
                          onChange={() => setSkills(toggle(current, ref))}
                          data-testid={`agent-editor-skill-${ref}`}
                        />
                        {skill} (note)
                      </label>
                    );
                  })}
                  {librarySkills.map(item => {
                    const current = skills ?? defaultSkills;
                    const needs = item.analysis?.dependencies
                      .map(d => d.command)
                      .join(', ');
                    return (
                      <label
                        key={item.ref}
                        className={styles.check}
                        title={[
                          item.description,
                          needs ? `Needs ${needs}` : '',
                          item.analysis?.platforms.length
                            ? `Only on ${item.analysis.platforms
                                .map(p => OS_LABEL[p] ?? p)
                                .join(' or ')}`
                            : '',
                          item.analysis?.placement === 'device'
                            ? 'Runs on a device, not the Cloud runner'
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      >
                        <Checkbox
                          checked={current.includes(item.ref)}
                          onChange={() => setSkills(toggle(current, item.ref))}
                          data-testid={`agent-editor-skill-${item.ref}`}
                        />
                        {item.name} (library)
                      </label>
                    );
                  })}
                </div>
                <span className={styles.hint}>
                  {skills
                    ? 'Only these skills are loaded for the run.'
                    : claudeHarness
                      ? 'Following the default set for this model; tick or untick to choose your own.'
                      : 'None yet: tick the skills to give it.'}{' '}
                  {claudeHarness
                    ? ''
                    : 'This model reads a skill as text in its prompt: it can follow the skill’s instructions but not run its scripts' +
                      (harness === 'on-device' || !harness
                        ? ', and the on-device model has room for about 6,000 characters of skills, so long ones are cut. '
                        : '. ')}
                  A note titled “Skill: &lt;name&gt;” is offered here as a skill
                  too, and so is each skill in Settings → Skill library.
                </span>
              </div>
            ) : null}

            {/* Claude Code (and Workflow) have no step limit: they count every
              tool call as a turn, and the run's time limit bounds them. */}
            {claudeHarness ? null : (
              <div className={styles.field}>
                <span className={styles.label}>Step limit</span>
                <Input
                  value={String(maxSteps)}
                  onChange={value => {
                    const parsed = Number.parseInt(value, 10);
                    setMaxSteps(
                      Number.isFinite(parsed) && parsed > 0
                        ? parsed
                        : DEFAULT_MAX_STEPS
                    );
                  }}
                  data-testid="agent-editor-max-steps"
                />
                <span className={styles.hint}>
                  How many times the agent may call a tool before it has to
                  answer.
                </span>
              </div>
            )}

            {runsAsJob ? (
              <div className={styles.field}>
                <span className={styles.label}>Permission level</span>
                <select
                  className={styles.select}
                  value={access ?? 'write'}
                  onChange={e => setAccess(e.target.value as AgentAccess)}
                  data-testid="agent-editor-access"
                >
                  {ACCESS_LEVELS.map(level => (
                    <option key={level.value} value={level.value}>
                      {level.label} · {level.note}
                    </option>
                  ))}
                </select>
                <span className={styles.hint}>
                  What a run may do without asking you. Deploying, spending
                  money, deleting and sending messages always ask, at any level.
                </span>
              </div>
            ) : null}

            {runsAsJob ? (
              <div className={styles.field}>
                <span className={styles.label}>Cost cap per run ($)</span>
                <Input
                  value={costCapText}
                  onChange={setCostCapText}
                  inputMode="decimal"
                  placeholder="No cap"
                  status={costCap === null ? 'error' : 'default'}
                  data-testid="agent-editor-max-cost"
                />
                <span className={styles.hint}>
                  {costCap === null
                    ? 'Enter an amount above zero, like 2.50, or leave it blank.'
                    : 'A run stops once it has spent this much. Leave blank for no cap.'}
                </span>
              </div>
            ) : null}
          </Scrollable.Viewport>
          <Scrollable.Scrollbar />
        </Scrollable.Root>

        <div className={styles.editorActions}>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!canSave}
            onClick={handleSubmit}
            data-testid="agent-editor-save"
          >
            {agent ? 'Save' : 'Create agent'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
