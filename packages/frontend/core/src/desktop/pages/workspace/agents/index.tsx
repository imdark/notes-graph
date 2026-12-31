import { PlusIcon } from '@blocksuite/icons/rc';
import { Button, notify, useConfirmModal } from '@notesgraph/component';
import {
  type Agent,
  AgentIcon,
  type AgentRun,
  AgentRunsStore,
  AgentsService,
  deviceHarnessName,
  RemoteAgentRunnerService,
  RUN_REVIEW_DAYS,
  RunReviewService,
} from '@notesgraph/core/modules/agents';
import { isDemoMode } from '@notesgraph/core/modules/demo-mode';
import { WorkspaceDialogService } from '@notesgraph/core/modules/dialogs';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import {
  ViewBody,
  ViewHeader,
  ViewIcon,
  ViewTitle,
  WorkbenchService,
} from '@notesgraph/core/modules/workbench';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { RemoteTerminal } from '../../../../components/remote-terminal';
import {
  AgentAskDialog,
  useAskLink,
} from '../detail-page/tabs/agent-ask-dialog';
import { AgentQuestionCard } from '../detail-page/tabs/agent-question';
import { AgentReviewCard } from '../detail-page/tabs/agent-review-card';
import {
  AgentRunLogDialog,
  type RunLogTab,
} from '../detail-page/tabs/agent-run-log';
import {
  relativeTime,
  RunRow,
  RunStatusBadge,
  useMinuteTick,
} from '../detail-page/tabs/agent-run-row';
import { useRunActions } from '../detail-page/tabs/use-run-actions';
import {
  displayStatus,
  useRemoteRunStates,
} from '../detail-page/tabs/use-run-questions';
import * as styles from './agents-page.css';
import { approvalSummary, pendingApprovals } from './approve-all';
import { BudgetLine } from './budget-line';
import { MonitorsSection } from './monitors-section';
import {
  NoteEditCard,
  NoteEditsSection,
  useNoteEditBatches,
} from './note-edits-section';
import {
  PlanGateCard,
  PlansSection,
  PlanStepQuestionCard,
  usePlansNeedingYou,
} from './plans-section';
import { SpendByProject } from './spend-by-project';

type RunFilter = 'all' | 'waiting' | 'running' | 'error' | 'done';

const FILTERS: { id: RunFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'waiting', label: 'Needs you' },
  { id: 'running', label: 'Running' },
  { id: 'error', label: 'Failed' },
  { id: 'done', label: 'Done' },
];

/** Runs listed before "Show more". */
const PAGE_SIZE = 30;

const whereItRuns = (agent: Agent) => {
  const engine =
    agent.harness === 'research' ? 'Research' : deviceHarnessName(agent.model);
  const place =
    agent.harness === 'remote'
      ? `on ${agent.deviceKey ?? 'a device'}`
      : agent.harness === 'cloud' || agent.harness === 'research'
        ? 'in the cloud'
        : 'on this device';
  return engine ? `${engine} ${place}` : `Runs ${place}`;
};

const AgentCard = ({
  agent,
  lastRun,
  runCount,
  active,
  now,
  onSelect,
}: {
  agent: Agent;
  lastRun: AgentRun | undefined;
  runCount: number;
  active: boolean;
  now: number;
  onSelect: (agent: Agent) => void;
}) => (
  <button
    className={styles.agentCard}
    data-active={active || undefined}
    data-disabled={!agent.enabled || undefined}
    onClick={() => onSelect(agent)}
    title={active ? 'Show all runs' : `Show runs of ${agent.name}`}
    data-testid="agents-page-agent"
  >
    <span className={styles.agentCardHead}>
      <span className={styles.agentCardIcon}>
        <AgentIcon agent={agent} />
      </span>
      <span className={styles.agentCardName}>{agent.name}</span>
      {!agent.enabled ? <span className={styles.pill}>Off</span> : null}
      <span className={styles.pill}>
        {agent.scope === 'workspace' ? 'Shared' : 'Private'}
      </span>
    </span>
    <span className={styles.agentCardMeta}>{whereItRuns(agent)}</span>
    <span className={styles.agentCardFoot}>
      {lastRun ? (
        <>
          <RunStatusBadge status={lastRun.status} />
          <span>
            last {relativeTime(lastRun.startedAt, now)} · {runCount}{' '}
            {runCount === 1 ? 'run' : 'runs'}
          </span>
        </>
      ) : (
        <span>Never run</span>
      )}
    </span>
  </button>
);

const AgentsPage = () => {
  const agentsService = useService(AgentsService);
  const runsStore = useService(AgentRunsStore);
  const dialogService = useService(WorkspaceDialogService);
  const workbench = useService(WorkbenchService).workbench;
  const now = useMinuteTick();
  const runActions = useRunActions({ showPanel: false });
  const { openConfirmModal } = useConfirmModal();

  const agents = useLiveData(agentsService.agents$);
  const runs = useLiveData(useMemo(() => runsStore.watchRuns(), [runsStore]));
  const remote = useRemoteRunStates(runs);

  const [filter, setFilter] = useState<RunFilter>('all');
  const [agentId, setAgentId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [logRunId, setLogRunId] = useState<string | null>(null);
  const [logTab, setLogTab] = useState<RunLogTab | undefined>();
  const openLog = useCallback((runId: string) => {
    setLogTab(undefined);
    setLogRunId(runId);
  }, []);
  const askAbout = useCallback((runId: string) => {
    setLogTab('ask');
    setLogRunId(runId);
  }, []);
  // "Review changes" opens on what the run changed.
  const openChanges = useCallback((runId: string) => {
    setLogTab('changes');
    setLogRunId(runId);
  }, []);
  const closeLog = useCallback(() => setLogRunId(null), []);

  // An "Edited via MCP" stamp's run link lands here with `?job=<jobId>`:
  // open that run's log. Once per job, so closing the log doesn't reopen
  // it; the runs may sync in after the page.
  // With `&ask=<questionId>` that question's chat opens instead.
  const [searchParams] = useSearchParams();
  const askLink = useAskLink();
  const jobParam = askLink ? null : searchParams.get('job');
  const openedJob = useRef<string | null>(null);
  useEffect(() => {
    if (!jobParam || openedJob.current === jobParam) return;
    const match = runs.find(
      run => run.remoteJobId === jobParam || run.id === jobParam
    );
    if (!match) return;
    openedJob.current = jobParam;
    openLog(match.id);
  }, [jobParam, runs, openLog]);

  const openSettings = useCallback(() => {
    dialogService.open('setting', { activeTab: 'workspace:agents' });
  }, [dialogService]);

  const runReview = useService(RunReviewService);
  const runReviewEnabled = useLiveData(
    useService(FeatureFlagService).flags.enable_run_review.$
  );
  const [reviewing, setReviewing] = useState(false);
  const startReview = useCallback(() => {
    setReviewing(true);
    runReview
      .review(RUN_REVIEW_DAYS)
      .then(({ runId }) => {
        notify.success({
          title: 'Reviewing recent runs',
          message: `The review of the last ${RUN_REVIEW_DAYS} days goes in the Run reviews note.`,
        });
        if (runId) openLog(runId);
      })
      .catch(err => {
        notify.error({
          title: "Couldn't start the review",
          message: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => setReviewing(false));
  }, [runReview, openLog]);
  const openDoc = useCallback(
    (docId: string) => workbench.openDoc(docId, { at: 'active' }),
    [workbench]
  );
  const selectAgent = useCallback((agent: Agent) => {
    setAgentId(prev => (prev === agent.id ? null : agent.id));
    setLimit(PAGE_SIZE);
  }, []);

  const statuses = useMemo(
    () =>
      new Map(
        runs.map(run => [run.id, displayStatus(run, remote.get(run.id))])
      ),
    [runs, remote]
  );

  const byAgent = useMemo(() => {
    const map = new Map<string, AgentRun[]>();
    for (const run of runs) {
      const list = map.get(run.agentId) ?? [];
      list.push(run);
      map.set(run.agentId, list);
    }
    return map;
  }, [runs]);

  const agentRuns = useMemo(
    () => (agentId ? runs.filter(run => run.agentId === agentId) : runs),
    [runs, agentId]
  );

  const counts = useMemo(() => {
    const c: Record<RunFilter, number> = {
      all: agentRuns.length,
      waiting: 0,
      running: 0,
      error: 0,
      done: 0,
    };
    for (const run of agentRuns) {
      const status = statuses.get(run.id);
      if (status === 'waiting') c.waiting++;
      else if (status === 'running') c.running++;
      else if (status === 'error') c.error++;
      else if (status === 'done') c.done++;
    }
    return c;
  }, [agentRuns, statuses]);

  const shown = useMemo(
    () =>
      filter === 'all'
        ? agentRuns
        : agentRuns.filter(run => statuses.get(run.id) === filter),
    [agentRuns, filter, statuses]
  );

  // A live run can't be deleted: its row would be written again when it ends.
  const deletable = useMemo(
    () =>
      shown.filter(run => {
        const status = statuses.get(run.id);
        return status !== 'running' && status !== 'waiting';
      }),
    [shown, statuses]
  );
  const confirmDeleteShown = useCallback(() => {
    const ids = deletable.map(run => run.id);
    openConfirmModal({
      title: `Delete ${ids.length} ${ids.length === 1 ? 'run' : 'runs'}?`,
      description:
        'They and their logs are removed from your run history. What the agents wrote into your notes stays.',
      confirmText: 'Delete',
      confirmButtonOptions: { variant: 'error' },
      onConfirm: () => runsStore.delete(ids),
    });
  }, [deletable, openConfirmModal, runsStore]);

  // Questions are the one thing here that blocks a run, so they lead the
  // page whatever the filters say.
  const waiting = useMemo(
    () =>
      runs.filter(
        run =>
          run.remoteJobId && (remote.get(run.id)?.questions.length ?? 0) > 0
      ),
    [runs, remote]
  );
  // Approve all: every permission request open under Needs you, at once.
  const approveAllOn = useLiveData(
    useService(FeatureFlagService).flags.enable_approve_all_button.$
  );
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const approvals = useMemo(
    () => pendingApprovals(waiting, run => remote.get(run.id)?.questions),
    [waiting, remote]
  );
  const [approving, setApproving] = useState(false);
  const approveAll = useCallback(() => {
    const pending = approvals;
    openConfirmModal({
      title: `Approve ${pending.length} permission ${pending.length === 1 ? 'request' : 'requests'}?`,
      description: `${approvalSummary(pending)}. Each run goes on with that tool; what they ask next still waits for you. Questions that need an answer aren't touched.`,
      confirmText: 'Approve all',
      onConfirm: async () => {
        setApproving(true);
        const results = await Promise.allSettled(
          pending.map(p =>
            remoteRunner.answer(workspaceId, p.jobId, p.questionId, {
              allowed: true,
            })
          )
        );
        setApproving(false);
        const failed = results.filter(r => r.status === 'rejected').length;
        if (failed) {
          notify.error({
            title: `${failed} of ${pending.length} couldn't be approved`,
            message:
              'They may have been answered elsewhere already. The rest went through.',
          });
        } else {
          notify.success({
            title: `Approved ${pending.length} ${pending.length === 1 ? 'request' : 'requests'}`,
          });
        }
      },
    });
  }, [approvals, openConfirmModal, remoteRunner, workspaceId]);

  // Finished runs waiting to be approved sit beside them.
  const toReview = useMemo(() => runs.filter(run => run.reviewPending), [runs]);
  // Plans: the gates their runs stop at, and what their steps' runs ask.
  const plansNeed = usePlansNeedingYou();
  // Bulk edits to notes: proposals to answer, and the log of answered ones.
  const noteEdits = useNoteEditBatches();
  const needsYou =
    noteEdits.proposed.length +
    waiting.length +
    toReview.length +
    plansNeed.gates.length +
    plansNeed.questions.length;

  const selectedAgent = agents.find(agent => agent.id === agentId);
  // The month's spend moves when a run ends and reports its cost.
  const endedRuns = useMemo(
    () => runs.filter(run => run.status !== 'running').length,
    [runs]
  );

  return (
    <>
      <ViewTitle title="Agents" />
      <ViewIcon icon="ai" />
      <ViewHeader>
        <div className={styles.headerBar}>
          {runReviewEnabled ? (
            <Button
              onClick={startReview}
              loading={reviewing}
              disabled={reviewing}
              tooltip={`An agent checks the last ${RUN_REVIEW_DAYS} days of runs: what shipped, what failed and why, work left unpushed, and repeats.`}
              data-testid="agents-page-review-runs"
            >
              Review recent runs
            </Button>
          ) : null}
          <Button onClick={openSettings} data-testid="agents-page-manage">
            Manage agents
          </Button>
          <Button
            variant="primary"
            prefix={<PlusIcon />}
            onClick={openSettings}
            data-testid="agents-page-new"
          >
            New agent
          </Button>
        </div>
      </ViewHeader>
      <ViewBody>
        <div className={styles.body}>
          <div className={styles.content}>
            {needsYou > 0 ? (
              <section
                className={styles.section}
                data-testid="agents-page-waiting"
              >
                <div className={styles.sectionTitle}>
                  Needs you
                  <span className={styles.sectionCount}>{needsYou}</span>
                  {approveAllOn && approvals.length > 0 ? (
                    <Button
                      className={styles.sectionTitleAction}
                      onClick={approveAll}
                      loading={approving}
                      disabled={approving}
                      tooltip="Approve every permission request waiting here. Questions that need an answer are left for you."
                      data-testid="agents-page-approve-all"
                    >
                      Approve all ({approvals.length})
                    </Button>
                  ) : null}
                </div>
                {plansNeed.gates.map(gate => (
                  <PlanGateCard
                    key={`${gate.run.id}:${gate.step.id}`}
                    gate={gate}
                  />
                ))}
                {plansNeed.questions.map(item => (
                  <PlanStepQuestionCard key={item.question.id} item={item} />
                ))}
                {noteEdits.proposed.map(batch => (
                  <NoteEditCard
                    key={batch.id}
                    batch={batch}
                    now={now}
                    onOpenDoc={openDoc}
                  />
                ))}
                {waiting.map(run => (
                  <div key={run.id} className={styles.waitingCard}>
                    <div className={styles.runs}>
                      <RunRow
                        run={run}
                        status="waiting"
                        now={now}
                        onOpen={openLog}
                        onOpenDoc={openDoc}
                        onShowTarget={runActions.showRunTarget}
                      />
                    </div>
                    {remote.get(run.id)?.questions.map(question => (
                      <AgentQuestionCard
                        key={question.id}
                        jobId={run.remoteJobId as string}
                        question={question}
                      />
                    ))}
                  </div>
                ))}
                {toReview.map(run => (
                  <div key={run.id} className={styles.waitingCard}>
                    <div className={styles.runs}>
                      <RunRow
                        run={run}
                        status="done"
                        now={now}
                        onOpen={openLog}
                        onOpenDoc={openDoc}
                        onShowTarget={runActions.showRunTarget}
                      />
                    </div>
                    <AgentReviewCard
                      run={run}
                      onReview={openChanges}
                      onAsk={askAbout}
                    />
                  </div>
                ))}
              </section>
            ) : null}

            <section className={styles.section}>
              <div className={styles.sectionTitle}>
                Agents
                <span className={styles.sectionCount}>{agents.length}</span>
              </div>
              <BudgetLine refreshKey={endedRuns} />
              {agents.length === 0 ? (
                <div className={styles.empty}>
                  No agents yet. An agent is a saved instruction you can run on
                  a block, a selection or a whole note.
                  <div style={{ marginTop: 12 }}>
                    <Button variant="primary" onClick={openSettings}>
                      Create your first agent
                    </Button>
                  </div>
                </div>
              ) : (
                <div className={styles.agentGrid}>
                  {agents.map(agent => {
                    const list = byAgent.get(agent.id) ?? [];
                    return (
                      <AgentCard
                        key={agent.id}
                        agent={agent}
                        lastRun={list[0]}
                        runCount={list.length}
                        active={agent.id === agentId}
                        now={now}
                        onSelect={selectAgent}
                      />
                    );
                  })}
                </div>
              )}
            </section>

            <PlansSection now={now} />

            <NoteEditsSection
              batches={noteEdits.answered}
              now={now}
              onOpenDoc={openDoc}
            />

            <SpendByProject refreshKey={endedRuns} />

            {/* The Demo workspace shows made-up monitors (demo-server-data). */}
            <MonitorsSection now={now} />

            {/* It is local, where the terminal only says it can't run. */}
            {isDemoMode() ? null : (
              <section className={styles.section} data-testid="agents-terminal">
                <div className={styles.sectionTitle}>
                  {selectedAgent?.harness === 'remote'
                    ? `Terminal on ${selectedAgent.deviceKey ?? 'its device'}`
                    : 'Terminal'}
                </div>
                <RemoteTerminal
                  key={selectedAgent?.deviceKey ?? ''}
                  deviceKey={
                    selectedAgent?.harness === 'remote'
                      ? (selectedAgent.deviceKey ?? undefined)
                      : undefined
                  }
                />
              </section>
            )}

            <section className={styles.section}>
              <div className={styles.sectionTitle}>
                {selectedAgent ? `Runs of ${selectedAgent.name}` : 'Runs'}
                {selectedAgent || deletable.length > 0 ? (
                  <div className={styles.sectionActions}>
                    {deletable.length > 0 ? (
                      <Button
                        variant="plain"
                        onClick={confirmDeleteShown}
                        data-testid="agents-page-delete-shown"
                      >
                        Delete {deletable.length} ended{' '}
                        {deletable.length === 1 ? 'run' : 'runs'}
                      </Button>
                    ) : null}
                    {selectedAgent ? (
                      <Button variant="plain" onClick={() => setAgentId(null)}>
                        Show all agents
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className={styles.filters}>
                {FILTERS.map(({ id, label }) => (
                  <button
                    key={id}
                    className={styles.chip}
                    data-active={filter === id || undefined}
                    onClick={() => {
                      setFilter(id);
                      setLimit(PAGE_SIZE);
                    }}
                    data-testid={`agents-page-filter-${id}`}
                  >
                    {label}
                    <span className={styles.chipCount}>{counts[id]}</span>
                  </button>
                ))}
              </div>
              {shown.length === 0 ? (
                <div className={styles.empty}>
                  {runs.length === 0
                    ? 'Nothing has run yet. Open a note and run an agent from the Agents side panel, or press Ctrl/⌘ K in the editor.'
                    : 'No runs match.'}
                </div>
              ) : (
                <div className={styles.runs} data-testid="agents-page-runs">
                  {shown.slice(0, limit).map(run => (
                    <RunRow
                      key={run.id}
                      run={run}
                      status={statuses.get(run.id)}
                      now={now}
                      onOpen={openLog}
                      onOpenDoc={openDoc}
                      onShowTarget={runActions.showRunTarget}
                      onRetry={runActions.retry}
                      onDelete={runActions.remove}
                    />
                  ))}
                </div>
              )}
              {shown.length > limit ? (
                <Button
                  className={styles.showMore}
                  variant="plain"
                  onClick={() => setLimit(prev => prev + PAGE_SIZE)}
                >
                  Show more ({shown.length - limit})
                </Button>
              ) : null}
            </section>
          </div>
        </div>
      </ViewBody>
      <AgentRunLogDialog
        runId={logRunId}
        initialTab={logTab}
        onClose={closeLog}
      />
      <AgentAskDialog ask={askLink} />
    </>
  );
};

export const Component = () => {
  return <AgentsPage />;
};
