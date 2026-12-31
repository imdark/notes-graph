export { Agents } from './entities/agents';
export { AGENT_RULES_TITLE, AgentRulesService } from './services/agent-rules';
export { AgentsService, DEFAULT_AGENT_TOOLS } from './services/agents';
export {
  AskTurnsService,
  type AskTurnState,
  LiveAskTurn,
} from './services/ask-turns';
export {
  type AutomationHandOffInput,
  automationHandOffInput,
  automationRunsByHand,
  blockTextWithLinks,
  modelTextWithLinks,
} from './services/automation-hand-off';
export {
  hasTools,
  hasUpdates,
  installQuestion,
  installSummary,
  requiresFromText,
  requiresToText,
  toolsCheck,
  toolsInstall,
  toolsRunError,
  toolsUpdate,
  updateQuestion,
  updateSummary,
} from './services/automation-tools';
export {
  type Automation,
  AUTOMATION_EVENTS,
  AUTOMATION_RUNTIME_LABELS,
  type AutomationDetails,
  type AutomationDraft,
  type AutomationEvent,
  type AutomationRequirement,
  type AutomationRun,
  type AutomationRunStatus,
  type AutomationRuntime,
  AutomationsService,
  type AutomationTemplate,
  type AutomationTrigger,
  type AutomationTriggerType,
  BLANK_ACTIONS_CODE,
  BLANK_AUTOMATION_CODE,
  webhookUrl,
} from './services/automations';
export {
  hasAgentClaim,
  runsForBlock,
  runsForModel,
  runTargetsBlock,
} from './services/block-runs';
export {
  type ChatMessage,
  type ChatModel,
  CloudAgentRunnerService,
} from './services/cloud-runner';
export { AgentContextService, projectOf } from './services/context';
export {
  apkConfirmText,
  apkPendingText,
  apkRefError,
  type ApkRunLine,
  apkRunLine,
  type BranchCheck,
  canFixToMerge,
  checkedCount,
  defaultReleaseSettings,
  deployableTasks,
  type DeployCiRun,
  DeploymentsService,
  deployRunsFor,
  fixRunFor,
  type FlagStage,
  flagStage,
  formatDuration,
  isCheckedStatus,
  type LiveCheck,
  mergeConfirmText,
  type MergeReadiness,
  mergeReadiness,
  mergesDirectly,
  needsHelpToMerge,
  productionPill,
  productionTimes,
  type PullRequest,
  pullRequestNumber,
  type PullRequestsState,
  type PullRequestStage,
  pullRequestStage,
  readyPulls,
  releaseAction,
  releaseBlocker,
  releaseConfirmText,
  type ReleaseQueueAhead,
  type ReleaseStage,
  releaseStageOf,
  repoOf,
  rollbackConfirmText,
  rollbackTargets,
  runOutcome,
  type RunTask,
  sha7,
  SHIP_STAGES,
  type ShipAction,
  shipAgents,
  type ShipReport,
  shipReportText,
  type ShipStage,
  shipsWithAutomations,
  shipTargets,
  type ShipTask,
  type ShipTaskDetails,
  shownStage,
  stuckReason,
  tokenMissingText,
  unlistedPullRequests,
  validateReleaseSettings,
  verifyBrief,
} from './services/deployments';
export {
  AgentAlreadyRunningError,
  type AgentEvent,
  type AgentExecutor,
  AgentExecutorService,
} from './services/executor';
export {
  AgentFileToolError,
  AgentFileToolsService,
  FILE_TOOL_NAMES,
  FILE_TOOLS,
} from './services/file-tools';
export {
  AGENT_MODES,
  AGENT_WARMUP,
  type AgentMode,
  agentReadiness,
  type AgentSettings,
  type CheckStatus,
  DEVICE_STATES,
  type DeviceCheck,
  deviceChecks,
  type DeviceState,
  deviceState,
  FleetService,
  fleetSummary,
  type LogCatalog,
  type LogPattern,
  type MonitoringAgent,
  type MonitoringDecision,
  onDownDevice,
  openDecisions,
  type RegistryDevice,
  STALE_AFTER_SECONDS,
} from './services/fleet';
export { type AgentBlockRef, lastBlockTouched } from './services/focus-block';
export { LinkedRunsService } from './services/linked-runs';
export {
  groupLogLines,
  type LogLine,
  type LogSegment,
  parseLogLines,
} from './services/log-lines';
export {
  monitorChatMessages,
  monitorSetup,
  readingLines,
} from './services/monitor-chat';
export {
  formatTrendValue,
  monitorTrend,
  readingNumber,
  sparklinePath,
  type Trend,
  type TrendPoint,
} from './services/monitor-trend';
export {
  type ConditionType,
  type ExtractType,
  MIN_INTERVAL_MINUTES,
  type Monitor,
  type MonitorAlerts,
  type MonitorCondition,
  type MonitorDraft,
  type MonitorKind,
  type MonitorReading,
  type MonitorSource,
  type MonitorSpec,
  MonitorsService,
} from './services/monitors';
export {
  type NoteEdit,
  type NoteEditBatch,
  noteEditsBusy,
  NoteEditsService,
} from './services/note-edits';
export {
  isNotesHealthMonitor,
  NOTES_HEALTH_DOC_TITLE,
  NOTES_HEALTH_INSTRUCTIONS,
  NOTES_HEALTH_NAME,
  NOTES_HEALTH_TEMPLATE,
  notesHealthDevice,
  notesHealthMonitorDraft,
  WEEK_MINUTES,
} from './services/notes-health';
export {
  layoutPlan,
  NODE_HEIGHT as PLAN_NODE_HEIGHT,
  NODE_WIDTH as PLAN_NODE_WIDTH,
  type PlanGraphEdge,
  type PlanGraphLayout,
  type PlanGraphNode,
  type PlanGraphStep,
} from './services/plan-graph';
export {
  type PlanCostEstimate,
  planCostText,
  planDevice,
  type PlanEstimateInput,
  planProgress,
  type PlanRun,
  planRunActive,
  type PlanRunStatus,
  PlansService,
  type PlanStep,
  type PlanStepShape,
  type PlanStepStatus,
  type PlanTemplate,
  type StartPlanInput,
  type WaitingGate,
  waitingGates,
} from './services/plans';
export {
  forkMessages,
  forkTranscript,
  splitSuggestion,
} from './services/question-fork';
export {
  queueAhead,
  queuedPulls,
  ReleaseActionQueue,
  type ReleaseJob,
  type ReleaseJobKind,
  type ReleaseJobSpec,
  type ReleaseJobStatus,
} from './services/release-queue';
export {
  AGENT_SKILLS,
  type AgentBudget,
  type AndroidApkState,
  type ApkPublished,
  type ApkRun,
  attachmentKind,
  attachmentName,
  CLAUDE_CODE_MODEL,
  CLOUD_DEVICE_KEY,
  defaultSkillsFor,
  type DeployInfo,
  type DeployRepo,
  deviceHarnessName,
  editorHarness,
  type EnqueueRemoteJob,
  isDeviceClaudeModel,
  isSkillNoteTitle,
  type LibraryAnalysis,
  type LibraryItem,
  type LibraryPreview,
  openQuestions,
  type ProductionStatus,
  type ReleasePull,
  type ReleaseRun,
  type ReleaseSettings,
  type ReleaseState,
  type ReleaseStepName,
  type ReleaseStepStatus,
  type ReleaseTask,
  type ReleaseToken,
  RemoteAgentRunnerService,
  type RemoteArtifact,
  type RemoteDecision,
  type RemoteJob,
  type RemoteJobUpdate,
  type RemoteQuestion,
  type RemoteSteer,
  RESEARCH_MODEL,
  type RunRating,
  type RunShare,
  savedPlacement,
  type SharedRun,
  type SkillNote,
  type SpentRun,
  VIDEO_EDITOR_MODEL,
  VIDEO_MAKER_MODEL,
  waitingSteers,
  WORKFLOW_MODEL,
} from './services/remote-runner';
export {
  changesAreEmpty,
  parsePatch,
  type PatchFile,
  type PatchHunk,
  type PatchLine,
  type RunChanges,
} from './services/run-changes';
export {
  askTranscript,
  canResume,
  continuationBrief,
  FOLLOW_UP_TRANSCRIPT_CHARS,
  resumeBrief,
  type RunChatContext,
  runChatMessages,
  runDied,
  standInAgent,
} from './services/run-chat';
export { RunContinueService, type SentToRun } from './services/run-continue';
export {
  type AgentRunSession,
  AgentRunSessionService,
  type QueuedAgentRun,
} from './services/run-session';
export {
  projectFromProps,
  type ProjectSpend,
  spendByProject,
  weekStarts,
} from './services/run-spend';
export {
  type AgentTarget,
  agentTargetBlockIds,
  agentTargetKey,
} from './services/target';
export {
  AgentTaskClaimService,
  isOpenTask,
  isPlainBlock,
  markTasksQueued,
  QUEUED_STATUS,
  releaseQueuedTasks,
} from './services/task-claim';
export { moveToProject, TaskProjectService } from './services/task-project';
export {
  configureTerminalSocketAuth,
  TERMINAL_HARNESSES,
  type TerminalConnection,
  type TerminalHarnessId,
  TerminalService,
  type TerminalSessionInfo,
} from './services/terminal';
export { AgentRunLogsStore, type SavedAskChat } from './stores/agent-run-logs';
export {
  type AgentRun,
  AgentRunsStore,
  type AgentRunStatus,
  formatRunCost,
  isAskRun,
  isLinkedRun,
} from './stores/agent-runs';
export {
  type Agent,
  AGENT_ACCESS_LEVELS,
  type AgentAccess,
  type AgentDraft,
  type AgentHarness,
  type AgentKind,
  agentKind,
  type AgentOutput,
  type AgentScope,
  type AgentTargetKind,
  DEFAULT_MAX_STEPS,
} from './stores/agents';
export { AGENT_DOWN_TITLE, AgentDownMark } from './views/agent-down-mark';
export { AgentIcon, agentIconData } from './views/agent-icon';
export {
  useAgentsDownLast,
  useDownDeviceKeys,
} from './views/use-agents-down-last';

import { type Framework } from '@notesgraph/infra';

import { LocalLLMService } from '../ai-local';
import { WorkspaceServerService } from '../cloud';
import { WorkspaceDBService } from '../db';
import { DocsService } from '../doc';
import { DocsSearchService } from '../docs-search';
import { FolderSyncService } from '../folder-sync';
import { ProjectsService } from '../projects';
import { WorkspaceScope, WorkspaceService } from '../workspace';
import { Agents } from './entities/agents';
import { AgentRulesService } from './services/agent-rules';
import { AgentsService } from './services/agents';
import { AiSessionsService } from './services/ai-sessions';
import { AskTurnsService } from './services/ask-turns';
import { AutomationsService } from './services/automations';
import { CloudAgentRunnerService } from './services/cloud-runner';
import { AgentContextService } from './services/context';
import { DeploymentsService } from './services/deployments';
import { AgentExecutorService } from './services/executor';
import { AgentFileToolsService } from './services/file-tools';
import { FixTaskService } from './services/fix-task';
import { FleetService } from './services/fleet';
import { LinkedRunsService } from './services/linked-runs';
import { MonitorsService } from './services/monitors';
import { NewSessionService } from './services/new-session';
import { NoteEditsService } from './services/note-edits';
import { PlansService } from './services/plans';
import { RemoteAgentRunnerService } from './services/remote-runner';
import { ResearchToolsService } from './services/research-tools';
import { RunContinueService } from './services/run-continue';
import { RunReviewService } from './services/run-review';
import { AgentRunSessionService } from './services/run-session';
import { AgentTaskClaimService } from './services/task-claim';
import { TaskProjectService } from './services/task-project';
import { TerminalService } from './services/terminal';
import { VerifyService } from './services/verify';
import { AgentRunLogsStore } from './stores/agent-run-logs';
import { AgentRunsStore } from './stores/agent-runs';
import { AgentsStore } from './stores/agents';

export function configureAgentsModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(AgentsService, [AgentsStore, Agents])
    .service(AgentContextService, [DocsService, ProjectsService])
    .service(AgentRulesService, [DocsService])
    .service(AskTurnsService)
    .service(AgentFileToolsService, [FolderSyncService])
    .service(RemoteAgentRunnerService, [WorkspaceServerService])
    .service(CloudAgentRunnerService, [WorkspaceServerService])
    .service(ResearchToolsService, [WorkspaceServerService])
    .service(MonitorsService, [WorkspaceServerService, WorkspaceService])
    .service(AutomationsService, [WorkspaceServerService, WorkspaceService])
    .service(PlansService, [WorkspaceServerService, WorkspaceService])
    .service(NoteEditsService, [WorkspaceServerService, WorkspaceService])
    .service(FleetService, [WorkspaceServerService, WorkspaceService])
    .service(LinkedRunsService, [AgentRunsStore, AutomationsService])
    .service(TerminalService, [WorkspaceServerService, WorkspaceService])
    .service(AgentExecutorService, [
      AgentContextService,
      AgentRunsStore,
      AgentRunLogsStore,
      LocalLLMService,
      AgentFileToolsService,
      RemoteAgentRunnerService,
      CloudAgentRunnerService,
      ResearchToolsService,
      WorkspaceService,
      AgentRulesService,
    ])
    .service(AgentTaskClaimService, [DocsService])
    .service(TaskProjectService, [DocsService])
    .service(AgentRunSessionService, [
      AgentExecutorService,
      AgentTaskClaimService,
    ])
    .service(RunContinueService, [
      AgentsService,
      AgentRunsStore,
      AgentRunLogsStore,
      AgentContextService,
      AgentExecutorService,
      AgentRunSessionService,
      RemoteAgentRunnerService,
      WorkspaceService,
    ])
    .service(FixTaskService, [
      DocsService,
      AgentsService,
      AgentRunSessionService,
    ])
    .service(NewSessionService, [
      DocsService,
      AgentsService,
      AgentRunSessionService,
      AgentContextService,
    ])
    .service(AiSessionsService, [WorkspaceServerService, WorkspaceService])
    .service(RunReviewService, [
      DocsService,
      AgentsService,
      AgentRunSessionService,
    ])
    .service(VerifyService, [
      DocsService,
      AgentsService,
      AgentRunSessionService,
    ])
    .service(DeploymentsService, [
      DocsSearchService,
      DocsService,
      AgentRunSessionService,
      RemoteAgentRunnerService,
      WorkspaceService,
      AutomationsService,
    ])
    .store(AgentsStore, [WorkspaceDBService])
    .store(AgentRunLogsStore)
    .store(AgentRunsStore, [WorkspaceDBService, AgentRunLogsStore])
    .entity(Agents, [AgentsStore]);
}
export {
  AGENT_TEMPLATES,
  type AgentTemplate,
  COMPILE_SOURCE_TEMPLATE,
  DEAL_MONITOR_TEMPLATE,
} from './services/agent-templates';
export {
  AiSessionConnection,
  type AiSessionViewState,
} from './services/ai-session-view';
export { type AiSessionInfo, AiSessionsService } from './services/ai-sessions';
export {
  COMPILE_AGENT_NAME,
  compileBrief,
  type CompileSource,
  compileSourceOf,
  findCompileAgent,
} from './services/compile-source';
export {
  FIX_AGENT_TEMPLATE,
  FIX_UPS_DOC_TITLE,
  fixKey,
  FixTaskService,
  type HealthFailure,
  type StartedFix,
} from './services/fix-task';
export {
  currentSessions,
  groupSessions,
  NewSessionService,
  SESSION_AGENT_NAME,
  SESSION_MODELS,
  sessionAgents,
  sessionBlocker,
  sessionDeviceKey,
  type SessionFolder,
  type SessionGroup,
  type SessionKind,
  sessionLabel,
  type SessionMachine,
  sessionMachines,
  type SessionModelId,
  sessionPlaceholder,
  type SessionProject,
  sessionProjects,
  type SessionRow,
  SESSIONS_DOC_TITLE,
  terminalTitle,
} from './services/new-session';
export {
  RUN_REVIEW_DAYS,
  RUN_REVIEW_TEMPLATE,
  RUN_REVIEWS_DOC_TITLE,
  RunReviewService,
  type StartedReview,
} from './services/run-review';
export {
  type StartedVerification,
  VERIFICATIONS_DOC_TITLE,
  verifyKey,
  VerifyService,
  type VerifyTarget,
} from './services/verify';
