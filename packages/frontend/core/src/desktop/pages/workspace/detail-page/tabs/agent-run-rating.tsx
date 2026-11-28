import { Button, notify } from '@notesgraph/component';
import {
  RemoteAgentRunnerService,
  type RunRating,
} from '@notesgraph/core/modules/agents';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useService } from '@notesgraph/infra';
import { useCallback, useEffect, useId, useState } from 'react';

import * as styles from './agents.css';

/**
 * Rate a device run that ended: Good, or Not right with a line on what was
 * wrong. wf learn reads a Not right as a complaint, beside re-runs and
 * cancels, to find what to change in how agents work.
 */
export const AgentRunRating = ({
  jobId,
  rating: saved,
}: {
  jobId: string;
  rating: RunRating | null;
}) => {
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceService = useService(WorkspaceService);
  const [rating, setRating] = useState<RunRating | null>(saved);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const noteId = useId();

  // A newer rating from the server (another tab, a later poll) wins.
  useEffect(() => setRating(saved), [saved]);

  const send = useCallback(
    (value: 'up' | 'down' | null, text?: string) => {
      setBusy(true);
      remoteRunner
        .rate(workspaceService.workspace.id, jobId, value, text)
        .then(job => {
          setRating(job.rating ?? null);
          setWriting(false);
          setNote('');
        })
        .catch(err =>
          notify.error({
            title: "Couldn't save the rating",
            message: err instanceof Error ? err.message : String(err),
          })
        )
        .finally(() => setBusy(false));
    },
    [jobId, remoteRunner, workspaceService]
  );

  if (rating) {
    return (
      <div className={styles.ratingRow} data-testid="agent-run-rating">
        <span className={styles.ratingLabel}>
          {rating.value === 'up'
            ? 'You marked this run good.'
            : `You marked this run not right${rating.note ? `: ${rating.note}` : '.'}`}
        </span>
        <Button
          variant="plain"
          disabled={busy}
          onClick={() => send(null)}
          data-testid="agent-run-rating-undo"
        >
          Undo
        </Button>
      </div>
    );
  }

  if (writing) {
    return (
      <div className={styles.ratingForm} data-testid="agent-run-rating">
        <label htmlFor={noteId} className={styles.ratingLabel}>
          What was wrong? Optional, one line is enough.
        </label>
        <textarea
          id={noteId}
          className={styles.ratingNote}
          value={note}
          rows={2}
          maxLength={2000}
          disabled={busy}
          onChange={e => setNote(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') setWriting(false);
          }}
          data-testid="agent-run-rating-note"
        />
        <div className={styles.ratingRow}>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy}
            onClick={() => send('down', note)}
            data-testid="agent-run-rating-save"
          >
            Save
          </Button>
          <Button disabled={busy} onClick={() => setWriting(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.ratingRow} data-testid="agent-run-rating">
      <span className={styles.ratingLabel}>How did this run go?</span>
      <Button
        disabled={busy}
        onClick={() => send('up')}
        data-testid="agent-run-rating-up"
      >
        Good
      </Button>
      <Button
        disabled={busy}
        onClick={() => setWriting(true)}
        data-testid="agent-run-rating-down"
      >
        Not right
      </Button>
    </div>
  );
};
