import { Button, Modal } from '@notesgraph/component';
import {
  RemoteAgentRunnerService,
  type RemoteJob,
} from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { ViewService } from '@notesgraph/core/modules/workbench';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { AgentQuestionCard } from './agent-question';
import * as styles from './agents.css';

/** The question an Agents page link asks about, and how to be done with it. */
export interface AskLink {
  jobId: string;
  questionId: string;
  close: () => void;
}

/**
 * The question named by `?job=<jobId>&ask=<questionId>`, which the Ask button
 * on a phone's notification opens the Agents page with. Closing takes both out
 * of the URL, so the page doesn't open it again when it is next shown, and
 * pressing Ask again does.
 *
 * Null without one, or with the feature off: `job` alone then opens the run's
 * log, where the question is too.
 */
export function useAskLink(): AskLink | null {
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_ask_from_notification.$
  );
  const view = useService(ViewService).view;
  const [searchParams] = useSearchParams();
  const jobId = searchParams.get('job');
  const questionId = searchParams.get('ask');
  const close = useCallback(() => {
    // Through the view: the page's own router only follows it, so
    // setSearchParams would leave the link in the address for the next load.
    const { pathname, search, hash } = view.history.location;
    const next = new URLSearchParams(search);
    next.delete('job');
    next.delete('ask');
    const rest = next.toString();
    view.replace({ pathname, search: rest ? `?${rest}` : '', hash });
  }, [view]);
  return useMemo(
    () =>
      enabled && jobId && questionId ? { jobId, questionId, close } : null,
    [enabled, jobId, questionId, close]
  );
}

type Read =
  | { state: 'loading' }
  | { state: 'failed'; error: string }
  | { state: 'read'; job: RemoteJob };

/**
 * One question or permission with its side chat already open: ask a fork of
 * the run about it, then answer it here. Read by its job rather than from the
 * run list, which may not have synced yet when a notification opens the app.
 */
export const AgentAskDialog = ({ ask }: { ask: AskLink | null }) => (
  <Modal
    open={!!ask}
    onOpenChange={open => !open && ask?.close()}
    width={720}
    fullScreen={BUILD_CONFIG.isMobileEdition}
    title="Ask before you answer"
    headerClassName={styles.logDialogHeader}
    contentOptions={{ className: styles.askDialog }}
  >
    {ask ? <AskAbout key={ask.questionId} {...ask} /> : null}
  </Modal>
);

const AskAbout = ({ jobId, questionId, close }: AskLink) => {
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let mounted = true;
    setRead({ state: 'loading' });
    remoteRunner
      .get(workspaceId, jobId)
      .then(job => mounted && setRead({ state: 'read', job }))
      .catch(err => {
        if (!mounted) return;
        setRead({
          state: 'failed',
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      mounted = false;
    };
  }, [attempt, jobId, remoteRunner, workspaceId]);

  if (read.state === 'loading') {
    return <p className={styles.empty}>Loading the question…</p>;
  }
  if (read.state === 'failed') {
    return (
      <div className={styles.logDialogBody} data-testid="agent-ask-failed">
        <p className={styles.error} role="alert">
          Couldn&apos;t load the question: {read.error}
        </p>
        <div className={styles.sessionActions}>
          <Button onClick={() => setAttempt(n => n + 1)}>Try again</Button>
        </div>
      </div>
    );
  }

  const { job } = read;
  const question = job.questions?.find(({ id }) => id === questionId);
  if (!question || question.answeredAt || job.status !== 'running') {
    return (
      <div className={styles.logDialogBody} data-testid="agent-ask-closed">
        <p className={styles.empty}>
          {question?.answeredAt
            ? 'This has already been answered.'
            : 'The run is no longer waiting for this.'}
        </p>
        <div className={styles.sessionActions}>
          <Button onClick={close}>Close</Button>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.logDialogBody} data-testid="agent-ask">
      <p className={styles.empty}>
        {job.title ? `${job.title} · ${job.agentName}` : job.agentName}
      </p>
      <AgentQuestionCard jobId={jobId} question={question} asking />
    </div>
  );
};
