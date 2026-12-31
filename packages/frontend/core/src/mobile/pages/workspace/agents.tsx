import { Button, notify, useThemeColorV2 } from '@notesgraph/component';
import {
  NoteEditCard,
  NoteEditsSection,
  useNoteEditBatches,
} from '@notesgraph/core/desktop/pages/workspace/agents/note-edits-section';
import {
  AgentAskDialog,
  useAskLink,
} from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agent-ask-dialog';
import { AgentQuestionCard } from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agent-question';
import { AgentReviewCard } from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agent-review-card';
import {
  AgentRunLogDialog,
  type RunLogTab,
} from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agent-run-log';
import {
  RunRow,
  useMinuteTick,
} from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agent-run-row';
import { SessionCard } from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agents';
import * as panelStyles from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/agents.css';
import { useRunActions } from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/use-run-actions';
import {
  displayStatus,
  useRemoteRunStates,
} from '@notesgraph/core/desktop/pages/workspace/detail-page/tabs/use-run-questions';
import {
  type AgentRun,
  AgentRunSessionService,
  AgentRunsStore,
  AgentsService,
} from '@notesgraph/core/modules/agents';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { PageHeader } from '../../components';
import { Page } from '../../components/page';
import * as styles from './agents.css';

/** Runs listed before "Show more". */
const PAGE_SIZE = 20;

/**
 * The phone's agent runs: what is going now, what is waiting on an answer,
 * and the run history. The desktop shows these in a note's side panel and
 * on the Agents page; the phone has neither, so a to-do assigned from it
 * would otherwise run out of sight.
 */
const AgentRuns = () => {
  const sessionService = useService(AgentRunSessionService);
  const agentsService = useService(AgentsService);
  const runsStore = useService(AgentRunsStore);
  const workbench = useService(WorkbenchService).workbench;
  const now = useMinuteTick();
  // Run again and delete come from here; run again stays on this page, which
  // shows the new run at the top, rather than opening a side panel the phone
  // doesn't have.
  const { remove, showTarget, showRunTarget } = useRunActions({
    showPanel: false,
  });

  const sessions = useLiveData(sessionService.sessions$);
  const queue = useLiveData(sessionService.queue$);
  const runs = useLiveData(useMemo(() => runsStore.watchRuns(), [runsStore]));
  const remote = useRemoteRunStates(runs);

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

  // A tapped "run finished" notification lands here with `?job=<jobId>`:
  // open that run's log, whose summary says how it went. Once per job, so
  // closing the log doesn't reopen it; the runs may sync in after the page.
  // With `&ask=<questionId>` (its Ask button) that question's chat opens
  // instead.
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

  const openDoc = useCallback(
    (docId: string) => workbench.openDoc(docId, { at: 'active' }),
    [workbench]
  );

  const retry = useCallback(
    (run: AgentRun) => {
      const agent = agentsService.agents$.value.find(
        ({ id }) => id === run.agentId
      );
      const target = agent ? runsStore.targetOf(run) : null;
      if (!agent || !target) {
        notify.error({
          title: "Can't run it again",
          message: agent
            ? "Which blocks it ran on wasn't recorded."
            : `${run.agentName} has been deleted.`,
        });
        return;
      }
      sessionService.start(agent, target).catch(console.error);
    },
    [agentsService, runsStore, sessionService]
  );

  // A run going in this app is shown by its live card above, so the history
  // skips it rather than listing it twice.
  const live = useMemo(
    () =>
      new Set(
        sessions.flatMap(session => (session.runId ? [session.runId] : []))
      ),
    [sessions]
  );
  const history = useMemo(
    () => runs.filter(run => !live.has(run.id)),
    [runs, live]
  );

  // Questions block a run, so they lead the page.
  const waiting = useMemo(
    () =>
      history.filter(
        run =>
          run.remoteJobId && (remote.get(run.id)?.questions.length ?? 0) > 0
      ),
    [history, remote]
  );
  // Finished runs waiting to be approved, wherever they ran.
  const toReview = useMemo(() => runs.filter(run => run.reviewPending), [runs]);
  const noteEdits = useNoteEditBatches();
  const needsYou = noteEdits.proposed.length + waiting.length + toReview.length;

  const runningCount = sessions.filter(session => session.running).length;

  return (
    <div className={styles.scroll}>
      <div className={styles.body} data-testid="mobile-agent-runs">
        {needsYou > 0 ? (
          <section className={styles.section}>
            <div className={styles.sectionTitle}>Needs you ({needsYou})</div>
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
                <div className={panelStyles.runList}>
                  <RunRow
                    run={run}
                    status="waiting"
                    now={now}
                    onOpen={openLog}
                    onOpenDoc={openDoc}
                    onShowTarget={showRunTarget}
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
                <div className={panelStyles.runList}>
                  <RunRow
                    run={run}
                    status="done"
                    now={now}
                    onOpen={openLog}
                    onOpenDoc={openDoc}
                    onShowTarget={showRunTarget}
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

        {sessions.length > 0 ? (
          <section className={styles.section}>
            <div className={styles.sectionTitle}>
              On this device
              {runningCount > 1 ? (
                <Button
                  variant="plain"
                  onClick={() => sessionService.cancelAll()}
                  data-testid="cancel-all-agents"
                >
                  Stop all
                </Button>
              ) : null}
            </div>
            {sessions
              .slice()
              .reverse()
              .map(session => (
                <SessionCard
                  key={session.id}
                  session={session}
                  queued={session.onDevice ? queue.length : 0}
                  onViewLog={openLog}
                  onAsk={askAbout}
                  onShowTarget={showTarget}
                />
              ))}
          </section>
        ) : null}

        {queue.length > 0 ? (
          <section className={styles.section} data-testid="agent-queue">
            <div className={styles.sectionTitle}>Up next ({queue.length})</div>
            <div className={panelStyles.runList}>
              {queue.map(run => (
                <div
                  key={run.id}
                  className={panelStyles.panelFooter}
                  data-testid="agent-queue-item"
                >
                  <span>
                    {run.agent.emoji ? `${run.agent.emoji} ` : ''}
                    {run.agent.name} · {run.targetLabel}
                  </span>
                  <button
                    className={panelStyles.linkButton}
                    onClick={() => sessionService.dequeue(run.id)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <NoteEditsSection
          batches={noteEdits.answered}
          now={now}
          onOpenDoc={openDoc}
        />

        <section className={styles.section}>
          <div className={styles.sectionTitle}>Runs</div>
          {history.length === 0 ? (
            <p className={styles.empty}>
              {sessions.length === 0
                ? 'Nothing has run yet. Tap the agent button at the end of a to-do to hand it to an agent; its run shows up here.'
                : 'No earlier runs.'}
            </p>
          ) : (
            <div className={panelStyles.runList} data-testid="agents-page-runs">
              {history.slice(0, limit).map(run => (
                <RunRow
                  key={run.id}
                  run={run}
                  status={displayStatus(run, remote.get(run.id))}
                  now={now}
                  onOpen={openLog}
                  onOpenDoc={openDoc}
                  onShowTarget={showRunTarget}
                  onRetry={retry}
                  onDelete={remove}
                />
              ))}
            </div>
          )}
          {history.length > limit ? (
            <Button
              variant="plain"
              onClick={() => setLimit(prev => prev + PAGE_SIZE)}
            >
              Show more ({history.length - limit})
            </Button>
          ) : null}
        </section>
      </div>
      <AgentRunLogDialog
        runId={logRunId}
        initialTab={logTab}
        onClose={closeLog}
      />
      <AgentAskDialog ask={askLink} />
    </div>
  );
};

export const Component = () => {
  useThemeColorV2('layer/background/mobile/primary');

  return (
    <Page
      header={
        <PageHeader>
          <span className={styles.title}>Agents</span>
        </PageHeader>
      }
      tab
    >
      <AgentRuns />
    </Page>
  );
};
