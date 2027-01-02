import { Button, Modal, notify, RadioGroup } from '@notesgraph/component';
import { VerifyButton } from '@notesgraph/core/components/verify-button';
import {
  AgentExecutorService,
  type AgentRun,
  AgentRunLogsStore,
  AgentRunSessionService,
  AgentRunsStore,
  AskTurnsService,
  deviceHarnessName,
  isAskRun,
  openQuestions,
  RemoteAgentRunnerService,
  type RemoteArtifact,
  type RemoteDecision,
  type RemoteJob,
  type RemoteQuestion,
  type RemoteSteer,
  type RunChanges,
  type RunRating,
} from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import clsx from 'clsx';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { waitingText } from './agent-log-status';
import { AgentLogView } from './agent-log-view';
import { AgentQuestionCard } from './agent-question';
import { AgentReviewBar } from './agent-review-card';
import { AgentRunChanges } from './agent-run-changes';
import { AgentRunChat } from './agent-run-chat';
import { AgentRunCuts } from './agent-run-cuts';
import { AgentRunDeploy } from './agent-run-deploy';
import { AgentRunFix } from './agent-run-fix';
import { AgentRunMove } from './agent-run-move';
import { AgentRunProject } from './agent-run-project';
import { AgentRunRating } from './agent-run-rating';
import { formatDuration } from './agent-run-row';
import { AgentRunShare } from './agent-run-share';
import { AgentRunSteer } from './agent-run-steer';
import * as styles from './agents.css';
import { findCutList } from './edl';

interface RunLogState {
  log: string;
  /** Set for a remote run once its device has started it in tmux. */
  tmuxSession: string | null;
  /** What a remote run is waiting for the reader to answer. */
  questions: RemoteQuestion[];
  /** What the reader sent a remote run while it worked. */
  steers: RemoteSteer[];
  /** A remote run's decision log, oldest first. */
  decisions: RemoteDecision[];
  /** A remote run whose every tool is allowed without asking. */
  allowAllTools: boolean;
  /** Why there is no log to show, when there isn't. */
  note: string | null;
  loading: boolean;
  /** A remote run's whole answer; the run row keeps only its start. */
  result: string | null;
  /**
   * What a remote run changed, from its runner; null when it recorded
   * nothing, undefined for a run that doesn't report changes.
   */
  changes: RunChanges | null | undefined;
  /** Files a remote run uploaded (previews, renders). */
  artifacts: RemoteArtifact[];
  /** A remote run's job status, as of the last poll; null for any other run. */
  jobStatus: RemoteJob['status'] | null;
  /** Epoch seconds a queued remote run is held until (a session limit). */
  runAfter: number | null;
  /** The device a remote run is being handed over to, while it is. */
  moveTo: string | null;
  /** How the reader rated a remote run that ended; null for none yet. */
  rating: RunRating | null;
}

const EMPTY: RunLogState = {
  log: '',
  tmuxSession: null,
  questions: [],
  steers: [],
  decisions: [],
  allowAllTools: false,
  note: null,
  loading: true,
  result: null,
  changes: undefined,
  artifacts: [],
  jobStatus: null,
  runAfter: null,
  moveTo: null,
  rating: null,
};

/**
 * A run's transcript, from wherever it lives.
 *
 * - A remote run: the server, polled while it runs. Always the server, even
 *   for a run started in this tab, because only the server knows the tmux
 *   session to offer.
 * - An on-device run happening in this tab: the live session.
 * - An on-device run that has ended: this browser's IndexedDB.
 */
export const useRunLog = (run: AgentRun | undefined): RunLogState => {
  const sessionService = useService(AgentRunSessionService);
  const logsStore = useService(AgentRunLogsStore);
  const executor = useService(AgentExecutorService);
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceService = useService(WorkspaceService);
  const sessions = useLiveData(sessionService.sessions$);

  const session = run
    ? sessions.find(({ runId }) => runId === run.id)
    : undefined;
  const live = run && !run.remoteJobId && session?.running ? session : null;
  const [state, setState] = useState<RunLogState>(EMPTY);

  // The transcript as last seen live. The executor saves it to IndexedDB as
  // the run ends, so the first read after that can beat the write.
  const lastLive = useRef<{ runId: string; log: string } | null>(null);
  if (live) lastLive.current = { runId: live.runId as string, log: live.log };
  const isLive = !!live;

  const runId = run?.id;
  const remoteJobId = run?.remoteJobId;
  const finished = run?.status !== 'running';

  useEffect(() => {
    if (!runId || isLive) return;
    setState(EMPTY);
    const controller = new AbortController();

    if (remoteJobId) {
      const workspaceId = workspaceService.workspace.id;
      (async () => {
        let first = true;
        for await (const { job, logDelta } of remoteRunner.watch(
          workspaceId,
          remoteJobId,
          controller.signal,
          // Closing the log must not stop the run it shows.
          { cancelOnAbort: false }
        )) {
          // A run that moved here: what it did first, on the device it left.
          const before = first
            ? await remoteRunner.movedFromLog(workspaceId, job)
            : '';
          first = false;
          if (controller.signal.aborted) return;
          setState(prev => ({
            log: prev.log + before + logDelta,
            tmuxSession: job.tmuxSession,
            questions: openQuestions(job),
            steers: job.steers ?? [],
            decisions: job.decisions ?? prev.decisions,
            allowAllTools: !!job.allowAllTools,
            note: null,
            loading: false,
            result: job.result,
            // Recorded only as the run ends, so it comes with the last poll.
            changes: job.changes ?? prev.changes ?? null,
            artifacts: job.artifacts ?? prev.artifacts,
            jobStatus: job.status,
            runAfter: job.runAfter ?? null,
            moveTo: job.moveTo ?? null,
            rating: job.rating ?? null,
          }));
          // The row may lag because its tab closed; write the end it missed.
          // A phone has nothing else that would.
          if (!finished) executor.settleFromJob(runId, job);
        }
      })().catch(err => {
        if (controller.signal.aborted) return;
        setState(prev => ({
          ...prev,
          note: `Couldn't load the log: ${err instanceof Error ? err.message : String(err)}`,
          loading: false,
        }));
      });
    } else {
      logsStore
        .get(runId)
        .then(text => {
          if (controller.signal.aborted) return;
          if (text === undefined && lastLive.current?.runId === runId) {
            text = lastLive.current.log;
          }
          setState({
            log: text ?? '',
            tmuxSession: null,
            questions: [],
            steers: [],
            decisions: [],
            allowAllTools: false,
            note:
              text !== undefined
                ? null
                : finished
                  ? 'This run happened on another device. An on-device run keeps its log only in the browser that ran it.'
                  : 'This run is going in another tab or on another device. Its log is only viewable there.',
            loading: false,
            result: null,
            changes: undefined,
            artifacts: [],
            jobStatus: null,
            runAfter: null,
            moveTo: null,
            rating: null,
          });
        })
        .catch(() => {
          setState({
            ...EMPTY,
            note: "Couldn't read the log.",
            loading: false,
          });
        });
    }
    return () => controller.abort();
    // On `finished`: a local log is re-read once the run ends.
  }, [
    runId,
    remoteJobId,
    isLive,
    finished,
    executor,
    logsStore,
    remoteRunner,
    workspaceService,
  ]);

  if (live) {
    return {
      log: live.log,
      tmuxSession: null,
      questions: [],
      steers: [],
      decisions: [],
      allowAllTools: false,
      note: null,
      loading: false,
      result: null,
      changes: undefined,
      artifacts: [],
      jobStatus: null,
      runAfter: null,
      moveTo: null,
      rating: null,
    };
  }
  return state;
};

const statusLabel: Record<AgentRun['status'], string> = {
  running: 'Running',
  done: 'Done',
  cancelled: 'Cancelled',
  error: 'Failed',
};

const harnessLabel: Record<string, string> = {
  'on-device': 'On-device (in the browser)',
  cloud: 'Cloud (the server’s model)',
  remote: 'Remote device',
  research: 'Research (the server’s model + OmniSeek)',
};

const targetLabel = (run: AgentRun) => {
  switch (run.targetKind) {
    case 'block':
      return run.blockId ? `Block ${run.blockId}` : 'A block';
    case 'selection': {
      const count = run.blockIds?.length;
      return count
        ? `${count} selected block${count === 1 ? '' : 's'}`
        : 'A selection';
    }
    case 'doc':
      return 'The whole note';
    case 'ask':
      return 'A run it was asked about';
    default:
      return run.targetKind;
  }
};

const LOG_TAB = 'log';
const DETAILS_TAB = 'details';
const ASK_TAB = 'ask';
const CHANGES_TAB = 'changes';
const DEPLOY_TAB = 'deploy';
export type RunLogTab = 'log' | 'details' | 'ask' | 'changes' | 'deploy';
const TABS = [
  { value: LOG_TAB, label: 'Log' },
  { value: DETAILS_TAB, label: 'Details' },
];
/**
 * A run that has ended can be reviewed (what it changed), deployed and asked
 * about; one going is still changing things and still answering.
 */
const ENDED_TABS = [
  { value: CHANGES_TAB, label: 'Changes' },
  { value: DEPLOY_TAB, label: 'Deploy' },
  ...TABS,
  { value: ASK_TAB, label: 'Ask' },
];
/** A chat about a run changed nothing; its Ask tab goes on with it. */
const ASK_ROW_TABS = [...TABS, { value: ASK_TAB, label: 'Ask' }];
/** Only a run that sent back a cut list has this one, before its log. */
const CUTS_TAB = 'cuts';
const withCuts = (tabs: typeof TABS) =>
  tabs.flatMap(tab =>
    tab.value === LOG_TAB ? [{ value: CUTS_TAB, label: 'Cuts' }, tab] : [tab]
  );
const TABS_WITH_CUTS = withCuts(TABS);
const ENDED_TABS_WITH_CUTS = withCuts(ENDED_TABS);

/**
 * What a run was set up with: the blocks it read, where it ran and on what.
 * Runs recorded before these were kept have only some of it.
 */
const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 * 1024
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : bytes >= 1024 * 1024
      ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const RunDetails = ({
  run,
  artifacts,
}: {
  run: AgentRun;
  artifacts: RemoteArtifact[];
}) => {
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceService = useService(WorkspaceService);
  // Older rows have no harness; a device job id still says it went remote.
  const harness = run.harness ?? (run.remoteJobId ? 'remote' : undefined);
  const rows: [string, string | undefined][] = [
    ['Input', targetLabel(run)],
    [
      'Machine',
      run.deviceKey ??
        (harness === 'on-device' ||
        harness === 'cloud' ||
        harness === 'research'
          ? 'This browser'
          : undefined),
    ],
    ['Harness', harness ? (harnessLabel[harness] ?? harness) : undefined],
    ['Model', deviceHarnessName(run.model) ?? run.model],
    ['Folder', run.folder ?? (harness === 'remote' ? undefined : 'None bound')],
    ['Started', new Date(run.startedAt).toLocaleString()],
    [
      'Duration',
      run.durationMs !== undefined ? formatDuration(run.durationMs) : undefined,
    ],
    ['Steps', run.steps !== undefined ? String(run.steps) : undefined],
    ['Device job', run.remoteJobId],
  ];
  return (
    <div className={styles.logDialogBody} data-testid="agent-run-details">
      <dl className={styles.runDetails}>
        {rows.map(([label, value]) => (
          <Fragment key={label}>
            <dt className={styles.runDetailLabel}>{label}</dt>
            <dd className={styles.runDetailValue}>{value ?? 'Not recorded'}</dd>
          </Fragment>
        ))}
      </dl>
      {artifacts.length > 0 ? (
        <>
          <span className={styles.hint}>Artifacts</span>
          <ul className={styles.runArtifacts} data-testid="agent-run-artifacts">
            {artifacts.map(artifact => (
              <li key={artifact.id}>
                <a
                  href={
                    remoteRunner.blobUrl(
                      workspaceService.workspace.id,
                      artifact.key
                    ) ?? artifact.url
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  {artifact.name}
                </a>{' '}
                <span className={styles.hint}>
                  {formatBytes(artifact.size)}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {run.input ? (
        <>
          <span className={styles.hint}>What it was given to read</span>
          <pre className={styles.runDetailInput}>{run.input}</pre>
        </>
      ) : null}
    </div>
  );
};

export const AgentRunLogDialog = ({
  runId: openedRunId,
  onClose,
  ask = false,
  initialTab,
}: {
  runId: string | null;
  onClose: () => void;
  /** Open on the Ask tab, to ask an ended run about itself. */
  ask?: boolean;
  /**
   * The tab to open on; wins over `ask`. Changes, Deploy and Ask need an
   * ended run.
   */
  initialTab?: RunLogTab;
}) => {
  // A deploy opened from the Deploy tab shows here in the run's place, with
  // a way back to it.
  const [deployRunId, setDeployRunId] = useState<string | null>(null);
  const [fixRunId, setFixRunId] = useState<string | null>(null);
  // The run a message to an ended one started.
  const [nextRunId, setNextRunId] = useState<string | null>(null);
  useEffect(() => {
    setDeployRunId(null);
    setFixRunId(null);
    setNextRunId(null);
  }, [openedRunId]);
  const openFixRun = useCallback((id: string) => {
    setNextRunId(null);
    setFixRunId(id);
  }, []);
  const runId = nextRunId ?? fixRunId ?? deployRunId ?? openedRunId;
  const runsStore = useService(AgentRunsStore);
  const sessionService = useService(AgentRunSessionService);
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceService = useService(WorkspaceService);
  const askTurns = useService(AskTurnsService);
  const sessions = useLiveData(sessionService.sessions$);
  const run = useLiveData(
    useMemo(
      () => (runId ? runsStore.watchRun(runId) : null),
      [runsStore, runId]
    )
  );
  const {
    log,
    tmuxSession,
    questions,
    steers,
    decisions,
    allowAllTools,
    note,
    loading,
    result,
    changes,
    artifacts,
    jobStatus,
    runAfter,
    moveTo,
    rating,
  } = useRunLog(run ?? undefined);
  const { flags } = useService(FeatureFlagService);
  const ratingOn = useLiveData(flags.enable_run_rating.$);
  const cutsOn = useLiveData(flags.enable_cuts_tab.$);
  const cutList = useMemo(
    () => (cutsOn ? findCutList(artifacts) : null),
    [artifacts, cutsOn]
  );
  // For a chat about a run, that run: the chat goes on with its context.
  const parentRunId = run?.parentRunId;
  const parent = useLiveData(
    useMemo(
      () => (parentRunId ? runsStore.watchRun(parentRunId) : null),
      [runsStore, parentRunId]
    )
  );
  const askRow = !!run && isAskRun(run);

  // A run can be stopped from here when this tab is driving it, or when it
  // is a device job (the server cancels it for whoever asks). An on-device
  // run in another tab has nothing here to stop. A chat about a run is
  // answered on in this tab after its panel closes, and stopped here.
  const session = run
    ? sessions.find(({ runId }) => runId === run.id)
    : undefined;
  const ownsRun = !!session?.running || (!!run && !!askTurns.get(run.id));
  const canStop = run?.status === 'running' && (ownsRun || !!run.remoteJobId);
  const [stopping, setStopping] = useState(false);
  const stop = useCallback(() => {
    if (!run) return;
    if (askTurns.cancel(run.id)) return;
    if (session?.running) {
      sessionService.cancel(session.id);
      return;
    }
    if (!run.remoteJobId) return;
    setStopping(true);
    remoteRunner
      .cancel(workspaceService.workspace.id, run.remoteJobId)
      .then(() => notify.success({ title: 'Stopping the run' }))
      .catch(err =>
        notify.error({
          title: "Couldn't stop the run",
          message: err instanceof Error ? err.message : String(err),
        })
      )
      .finally(() => setStopping(false));
  }, [askTurns, remoteRunner, run, session, sessionService, workspaceService]);

  // "Allow all" up front, for a device run that hasn't finished — before it
  // asks anything, even while it waits to be picked up. Set here at once on
  // success rather than waiting for the next poll to say so.
  const [allowingAll, setAllowingAll] = useState(false);
  const [allowedAll, setAllowedAll] = useState(false);
  useEffect(() => setAllowedAll(false), [runId]);
  const allAllowed = allowAllTools || allowedAll;
  const canAllowAll = run?.status === 'running' && !!run.remoteJobId;
  const allowAll = useCallback(() => {
    if (!run?.remoteJobId) return;
    setAllowingAll(true);
    remoteRunner
      .allowAll(workspaceService.workspace.id, run.remoteJobId)
      .then(() => setAllowedAll(true))
      .catch(err =>
        notify.error({
          title: "Couldn't allow all tools",
          message: err instanceof Error ? err.message : String(err),
        })
      )
      .finally(() => setAllowingAll(false));
  }, [remoteRunner, run, workspaceService]);

  // Each run opens on its log, unless it was opened to review or ask about.
  // A deploy opened from the Deploy tab opens on its log, and going back
  // returns to the Deploy tab.
  const [tab, setTab] = useState<string>(LOG_TAB);
  const returnTab = useRef<string | null>(null);
  useEffect(() => {
    setTab(
      deployRunId || nextRunId
        ? LOG_TAB
        : (returnTab.current ?? initialTab ?? (ask ? ASK_TAB : LOG_TAB))
    );
    returnTab.current = null;
  }, [runId, deployRunId, nextRunId, ask, initialTab]);
  const backToRun = useCallback(() => {
    returnTab.current = DEPLOY_TAB;
    setDeployRunId(null);
  }, []);
  const ended = !!run && run.status !== 'running';
  const canContinue = !!run && !!runsStore.targetOf(run);

  // Where a run that hasn't ended is: a device run by its job, one in this
  // tab is running. An on-device run elsewhere has a note saying so instead.
  const waiting =
    run?.status === 'running' && (jobStatus || !note)
      ? waitingText(jobStatus ?? 'running', {
          deviceKey: run.deviceKey,
          runAfter,
        })
      : null;

  // The run's whole answer, wherever it is kept.
  const summary = run
    ? (result ??
      (session?.runId === run.id ? session.output : undefined) ??
      run.summary ??
      null)
    : null;

  const attachCommand = tmuxSession ? `tmux attach -t ${tmuxSession}` : null;
  const copyAttach = useCallback(() => {
    if (!attachCommand) return;
    navigator.clipboard
      .writeText(attachCommand)
      .then(() => notify.success({ title: 'Copied' }))
      .catch(() => notify.error({ title: "Couldn't copy" }));
  }, [attachCommand]);

  const meta = run
    ? [
        run.deviceKey ? `on ${run.deviceKey}` : 'on this device',
        new Date(run.startedAt).toLocaleString(),
        run.durationMs !== undefined ? formatDuration(run.durationMs) : null,
        run.steps ? `${run.steps} step${run.steps === 1 ? '' : 's'}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  // On a phone the Ask tab is a full-screen chat that keeps its composer
  // above the keyboard.
  const flatChat =
    BUILD_CONFIG.isMobileEdition && !!run && ended && tab === ASK_TAB;

  return (
    <Modal
      open={!!runId}
      onOpenChange={open => !open && onClose()}
      width={720}
      fullScreen={flatChat}
      headerClassName={styles.logDialogHeader}
      // The dialog is capped at the viewport height; without this the
      // content past the cap (the log's bottom, the buttons) is clipped
      // and can't be reached on a phone.
      contentOptions={
        flatChat
          ? { className: styles.flatChatDialog }
          : {
              style: { overflowY: 'auto', overscrollBehavior: 'contain' },
            }
      }
      title={
        run
          ? `${run.title || run.agentName} · ${statusLabel[run.status]}`
          : 'Run log'
      }
      description={meta}
    >
      <div
        className={clsx(styles.logDialogBody, flatChat && styles.flatChatBody)}
      >
        {nextRunId ? (
          <button
            className={styles.linkButton}
            onClick={() => setNextRunId(null)}
            data-testid="agent-run-log-back"
          >
            Back to the run it continues
          </button>
        ) : fixRunId ? (
          <button
            className={styles.linkButton}
            onClick={() => setFixRunId(null)}
            data-testid="agent-run-log-back"
          >
            Back to the run it fixes
          </button>
        ) : deployRunId ? (
          <button
            className={styles.linkButton}
            onClick={backToRun}
            data-testid="agent-run-log-back"
          >
            Back to the run it deploys
          </button>
        ) : null}
        {run?.reviewPending ? <AgentReviewBar run={run} /> : null}
        {run ? (
          <RadioGroup
            width="100%"
            value={tab}
            onChange={setTab}
            items={
              askRow
                ? ended
                  ? ASK_ROW_TABS
                  : TABS
                : ended
                  ? cutList
                    ? ENDED_TABS_WITH_CUTS
                    : ENDED_TABS
                  : cutList
                    ? TABS_WITH_CUTS
                    : TABS
            }
            data-testid="agent-run-log-tabs"
          />
        ) : null}
        {run && !askRow ? <AgentRunProject run={run} /> : null}
        {/* Only a device run lives on the server, so only it can be shared. */}
        {run?.remoteJobId ? <AgentRunShare jobId={run.remoteJobId} /> : null}
        {run && tab === DETAILS_TAB ? (
          <RunDetails run={run} artifacts={artifacts} />
        ) : run && !askRow && cutList && tab === CUTS_TAB ? (
          <AgentRunCuts edl={cutList.edl} video={cutList.video} />
        ) : run && askRow && ended && tab === ASK_TAB ? (
          parent ? (
            <AgentRunChat
              key={run.id}
              run={parent}
              resumeAskId={run.id}
              fill={flatChat}
            />
          ) : (
            <p className={styles.empty} data-testid="agent-run-chat-orphan">
              The run this chat was about has been deleted, so it can&apos;t go
              on. What was said is in the Log tab.
            </p>
          )
        ) : run && !askRow && ended && tab === CHANGES_TAB ? (
          <AgentRunChanges
            run={run}
            summary={summary}
            changes={changes}
            decisions={decisions}
            loading={!!run.remoteJobId && loading}
            onClose={onClose}
          />
        ) : run && !askRow && ended && tab === DEPLOY_TAB ? (
          <AgentRunDeploy
            run={run}
            summary={summary}
            onOpenRun={setDeployRunId}
          />
        ) : run && ended && tab === ASK_TAB ? (
          <AgentRunChat
            key={run.id}
            run={run}
            output={session?.runId === run.id ? session.output : undefined}
            fill={flatChat}
          />
        ) : (
          <div className={styles.logDialogBody} data-testid="agent-run-log">
            {attachCommand && run?.status === 'running' ? (
              <div className={styles.attachRow}>
                <span className={styles.hint}>
                  Watch it live on {run.deviceKey}:
                </span>
                <code className={styles.attachCommand}>{attachCommand}</code>
                <Button onClick={copyAttach}>Copy</Button>
              </div>
            ) : null}

            {run?.remoteJobId
              ? questions.map(question => (
                  <AgentQuestionCard
                    key={question.id}
                    jobId={run.remoteJobId as string}
                    question={question}
                  />
                ))
              : null}

            {run?.status === 'error' && run.error ? (
              <p className={styles.error}>{run.error}</p>
            ) : null}

            {note ? <p className={styles.empty}>{note}</p> : null}
            {/* A run sent back to the queue keeps the log it had so far. */}
            {log && waiting && jobStatus !== 'running' ? (
              <p className={styles.empty}>{waiting}</p>
            ) : null}

            <AgentLogView
              log={log}
              resetKey={runId}
              placeholder={
                loading
                  ? 'Loading…'
                  : (waiting ?? (note ? '' : 'This run left no log.'))
              }
            />

            {/* A device run takes new instructions; once it has ended, they
                start a run that goes on from it. Kept through the reload as
                it ends, so what is being typed isn't lost. */}
            {run?.remoteJobId && !askRow && (ended ? canContinue : !loading) ? (
              <AgentRunSteer
                key={run.id}
                run={run}
                steers={steers}
                onContinued={setNextRunId}
              />
            ) : null}

            {run && ended && !askRow && !loading ? (
              <div className={styles.sessionActions}>
                <AgentRunFix
                  run={run}
                  log={log}
                  summary={summary}
                  onOpenRun={openFixRun}
                />
                <VerifyButton
                  target={{ kind: 'run', run, summary }}
                  onOpenRun={openFixRun}
                />
                {run.status === 'error' ? (
                  <AgentRunMove
                    run={run}
                    jobStatus={jobStatus}
                    moveTo={moveTo}
                  />
                ) : null}
              </div>
            ) : null}

            {/* Only a device run lives on the server, so only it is rated. */}
            {ratingOn && run?.remoteJobId && ended && !askRow && !loading ? (
              <AgentRunRating jobId={run.remoteJobId} rating={rating} />
            ) : null}

            {canStop || canAllowAll ? (
              <div className={styles.sessionActions}>
                {canAllowAll ? (
                  allAllowed ? (
                    <span
                      className={styles.hint}
                      data-testid="agent-run-log-all-allowed"
                    >
                      Every tool is allowed for this run.
                    </span>
                  ) : (
                    <Button
                      disabled={allowingAll || loading}
                      onClick={allowAll}
                      tooltip="Allow every tool this run asks for, without asking — including ones it hasn't asked for yet"
                      data-testid="agent-run-log-allow-all"
                    >
                      Allow all tools
                    </Button>
                  )
                ) : null}
                {run && !askRow && run.remoteJobId ? (
                  <AgentRunMove
                    run={run}
                    jobStatus={jobStatus}
                    moveTo={moveTo}
                  />
                ) : null}
                {canStop ? (
                  <Button
                    variant="error"
                    disabled={stopping}
                    onClick={stop}
                    data-testid="agent-run-log-stop"
                  >
                    Stop run
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
};
