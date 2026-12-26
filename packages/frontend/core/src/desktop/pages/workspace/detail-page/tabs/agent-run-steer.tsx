import { Button, notify } from '@notesgraph/component';
import {
  type AgentRun,
  type RemoteSteer,
  RunContinueService,
} from '@notesgraph/core/modules/agents';
import { useService } from '@notesgraph/infra';
import { type KeyboardEvent, useCallback, useState } from 'react';

import * as styles from './agents.css';

/**
 * "Send to run": tell a device job something. While it runs, the server
 * queues the message, the runner takes it on its next step, and the server
 * writes it into the transcript then, so a delivered message shows in the
 * log itself. Until then it is listed here as waiting.
 *
 * Once the run has ended the message starts a new run that goes on from it,
 * opened through `onContinued`. That is also what happens when the run turns
 * out to have ended by the time the message is sent.
 */
export const AgentRunSteer = ({
  run,
  steers,
  onContinued,
}: {
  run: AgentRun;
  /** Every message the job has been sent, from its last poll. */
  steers: RemoteSteer[];
  /** Show the run that goes on from this one. */
  onContinued: (runId: string) => void;
}) => {
  const runContinue = useService(RunContinueService);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Sent from here but not yet in a poll; a poll then reports it either way.
  const [sent, setSent] = useState<RemoteSteer[]>([]);

  const ended = run.status !== 'running';
  const known = new Set(steers.map(s => s.id));
  const waiting = [
    ...steers.filter(s => !s.deliveredAt),
    ...sent.filter(s => !known.has(s.id)),
  ];

  const canSend = text.trim().length > 0 && !sending;
  const send = useCallback(() => {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError(null);
    runContinue
      .send(run, message)
      .then(result => {
        setText('');
        if (result.kind === 'sent') {
          setSent(prev => [...prev, result.steer]);
          return;
        }
        notify.success({
          title: 'Started a new run',
          message: `The run had ended, so a new run of ${run.agentName} goes on from it with your message.`,
        });
        if (result.runId) onContinued(result.runId);
      })
      .catch(err => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setSending(false));
  }, [onContinued, run, runContinue, text]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter sends, as in a chat; Shift+Enter is a new line.
      if (e.key === 'Enter' && !e.shiftKey && canSend) {
        e.preventDefault();
        send();
      }
    },
    [canSend, send]
  );

  return (
    <div className={styles.logDialogBody} data-testid="agent-run-steer">
      {waiting.map(steer => (
        <span
          key={steer.id}
          className={styles.hint}
          data-testid="agent-run-steer-waiting"
        >
          {ended
            ? 'Not delivered, the run ended first: '
            : 'Waiting for the agent’s next step: '}
          {steer.text}
        </span>
      ))}
      {ended ? (
        <span className={styles.hint}>
          This run has ended. A message starts a new run that goes on from it.
        </span>
      ) : null}
      <textarea
        className={styles.questionInput}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={
          ended ? 'What should the new run do?' : 'Tell the agent something…'
        }
        aria-label={ended ? 'Message for a new run' : 'Message to the agent'}
        rows={1}
        disabled={sending}
        data-testid="agent-run-steer-input"
      />
      <div className={styles.sessionActions}>
        <Button
          variant="primary"
          disabled={!canSend}
          onClick={send}
          data-testid="agent-run-steer-send"
        >
          {ended ? 'Start a new run' : 'Send'}
        </Button>
      </div>
      {error ? <p className={styles.error}>{error}</p> : null}
    </div>
  );
};
