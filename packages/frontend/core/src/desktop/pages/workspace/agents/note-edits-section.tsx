import { Button, notify, useConfirmModal } from '@notesgraph/component';
import {
  type NoteEdit,
  type NoteEditBatch,
  noteEditsBusy,
  NoteEditsService,
} from '@notesgraph/core/modules/agents';
import { DocDisplayMetaService } from '@notesgraph/core/modules/doc-display-meta';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { useLiveData, useService } from '@notesgraph/infra';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { relativeTime } from '../detail-page/tabs/agent-run-row';
import * as pageStyles from './agents-page.css';
import * as styles from './note-edits-section.css';

/**
 * Bulk edits to notes: what an agent proposes waits here for a yes, edit by
 * edit, and what was made stays listed with its undo. Used by the Agents
 * page on a computer and on a phone.
 */

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const edits = (count: number) => `${count} ${count === 1 ? 'edit' : 'edits'}`;

const answeredAt = (batch: NoteEditBatch) =>
  batch.answeredAt ?? batch.createdAt;

/** This person's proposals; none with the flag off. */
export function useNoteEditBatches(): {
  proposed: NoteEditBatch[];
  answered: NoteEditBatch[];
} {
  const on = useLiveData(
    useService(FeatureFlagService).flags.enable_note_edit_proposals.$
  );
  const service = useService(NoteEditsService);
  const batches = useLiveData(service.batches$);
  useEffect(() => (on ? service.watch() : undefined), [on, service]);
  return useMemo(() => {
    const shown = on ? batches : [];
    return {
      proposed: shown.filter(batch => batch.status === 'proposed'),
      // Last answered first: an old proposal just approved must not land
      // behind "Show more", away from its undo.
      answered: shown
        .filter(
          batch => batch.status !== 'proposed' && batch.status !== 'replaced'
        )
        .sort((a, b) => answeredAt(b) - answeredAt(a)),
    };
  }, [on, batches]);
}

const NoteTitle = ({ docId }: { docId: string }) => {
  const displayMeta = useService(DocDisplayMetaService);
  return useLiveData(
    useMemo(() => displayMeta.title$(docId), [displayMeta, docId])
  );
};

/** What one edit does, old beside new. */
const Change = ({ edit }: { edit: NoteEdit }) => {
  const { change } = edit;
  switch (change.kind) {
    case 'title':
      return (
        <span className={styles.change}>
          Title: <del className={styles.before}>{edit.was || 'Untitled'}</del>{' '}
          <ins className={styles.after}>{change.title}</ins>
        </span>
      );
    case 'text':
      return (
        <span className={styles.change}>
          Text: <del className={styles.before}>{change.find}</del>{' '}
          {change.replace ? (
            <ins className={styles.after}>{change.replace}</ins>
          ) : (
            '(removed)'
          )}
        </span>
      );
    case 'link':
      return (
        <span className={styles.change}>
          Add a link to{' '}
          <ins className={styles.after}>
            <NoteTitle docId={change.childDocId} />
          </ins>
        </span>
      );
    case 'trash':
      return <span className={styles.change}>Move this note to the trash</span>;
  }
};

const EditText = ({
  edit,
  onOpenDoc,
  children,
}: {
  edit: NoteEdit;
  onOpenDoc: (docId: string) => void;
  children?: ReactNode;
}) => (
  <div className={styles.editText}>
    <button
      className={styles.noteLink}
      title="Open this note"
      onClick={() => onOpenDoc(edit.docId)}
    >
      {edit.docTitle || 'Untitled'}
    </button>
    <Change edit={edit} />
    {children}
  </div>
);

/** A proposal under Needs you: tick what to make, approve or reject. */
export const NoteEditCard = ({
  batch,
  now,
  onOpenDoc,
}: {
  batch: NoteEditBatch;
  now: number;
  onOpenDoc: (docId: string) => void;
}) => {
  const service = useService(NoteEditsService);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const total = batch.edits.length;
  const ticked = batch.edits.filter(edit => !unticked.has(edit.id));

  const toggle = useCallback((id: string) => {
    setUnticked(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const send = (action: 'approve' | 'reject') => {
    setSending(action);
    setError(null);
    (action === 'approve'
      ? service.approve(
          batch.id,
          ticked.map(edit => edit.id)
        )
      : service.reject(batch.id)
    )
      .catch(err => setError(errorText(err)))
      .finally(() => setSending(null));
  };

  return (
    <div className={styles.card} data-testid="note-edit-proposal">
      <div className={styles.cardHead}>
        <span className={styles.cardTitle}>{batch.title}</span>
        <span className={styles.meta}>
          {batch.agent ? `${batch.agent} · ` : ''}
          {relativeTime(batch.createdAt * 1000, now)} · nothing is changed until
          you approve
        </span>
      </div>
      {batch.reason ? <p className={styles.reason}>{batch.reason}</p> : null}
      {total > 1 ? (
        <label className={styles.tickAll}>
          <input
            type="checkbox"
            className={styles.box}
            checked={ticked.length === total}
            ref={input => {
              if (input) {
                input.indeterminate =
                  ticked.length > 0 && ticked.length < total;
              }
            }}
            disabled={sending !== null}
            onChange={() =>
              setUnticked(
                ticked.length === total
                  ? new Set(batch.edits.map(edit => edit.id))
                  : new Set()
              )
            }
            data-testid="note-edit-tick-all"
          />
          {ticked.length} of {total} picked
        </label>
      ) : null}
      <ul className={styles.edits}>
        {batch.edits.map(edit => (
          <li
            key={edit.id}
            className={styles.edit}
            data-testid="note-edit-proposed"
          >
            <label className={styles.tick}>
              <input
                type="checkbox"
                className={styles.box}
                aria-label={`Make this edit to ${edit.docTitle || 'Untitled'}`}
                checked={!unticked.has(edit.id)}
                disabled={sending !== null}
                onChange={() => toggle(edit.id)}
              />
            </label>
            <EditText edit={edit} onOpenDoc={onOpenDoc} />
          </li>
        ))}
      </ul>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button
          className={styles.press}
          variant="primary"
          onClick={() => send('approve')}
          disabled={sending !== null || ticked.length === 0}
          loading={sending === 'approve'}
          data-testid="note-edit-approve"
        >
          Make {edits(ticked.length)}
        </Button>
        <Button
          className={styles.press}
          onClick={() => send('reject')}
          disabled={sending !== null}
          loading={sending === 'reject'}
          data-testid="note-edit-reject"
        >
          Reject all
        </Button>
      </div>
    </div>
  );
};

const OUTCOMES: Record<NoteEdit['status'], string> = {
  pending: 'Not made yet',
  applying: 'Being made',
  applied: 'Made',
  unchanged: 'Already so, nothing to change',
  failed: 'Failed',
  declined: 'Not approved',
  undone: 'Undone',
  kept: 'Not undone',
};

/** Which counts a row lists, in this order, and in what words. */
const COUNTED: [NoteEdit['status'][], string][] = [
  [['applied'], 'made'],
  [['undone'], 'undone'],
  [['kept'], 'not undone'],
  [['failed'], 'failed'],
  [['unchanged'], 'already so'],
  [['pending', 'applying'], 'still to make'],
  [['declined'], 'not approved'],
];

export function noteEditSummary(batch: NoteEditBatch): string {
  if (batch.status === 'rejected') {
    return `Rejected, ${edits(batch.edits.length)} not made`;
  }
  const counts = COUNTED.flatMap(([statuses, words]) => {
    const count = batch.edits.filter(edit =>
      statuses.includes(edit.status)
    ).length;
    return count ? [`${count} ${words}`] : [];
  }).join(' · ');
  if (batch.stalled) return `Stopped halfway: ${counts}`;
  if (batch.status === 'applying') return `Making the edits: ${counts}`;
  if (batch.status === 'undoing') return `Undoing: ${counts}`;
  return counts;
}

const NoteEditRow = ({
  batch,
  now,
  onOpenDoc,
}: {
  batch: NoteEditBatch;
  now: number;
  onOpenDoc: (docId: string) => void;
}) => {
  const service = useService(NoteEditsService);
  const { openConfirmModal } = useConfirmModal();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  const made = batch.edits.filter(edit => edit.status === 'applied');
  const busy = sending !== null || noteEditsBusy(batch);
  // An undo that stopped with nothing left only needs closing off.
  const canContinue =
    batch.stalled && (batch.status === 'applying' || made.length === 0);

  const send = (id: string, work: () => Promise<unknown>, failed: string) => {
    setSending(id);
    work()
      .catch(err => notify.error({ title: failed, message: errorText(err) }))
      .finally(() => setSending(null));
  };
  const undo = (id: string, editIds: string[]) =>
    send(id, () => service.undo(batch.id, editIds), "Couldn't undo the edits");
  const undoAll = () =>
    openConfirmModal({
      title: `Undo ${edits(made.length)}?`,
      description:
        'Each note goes back to how it was before. Anything changed again since then stays as it is now.',
      confirmText: 'Undo',
      confirmButtonOptions: { variant: 'primary' },
      onConfirm: () =>
        undo(
          'all',
          made.map(edit => edit.id)
        ),
    });

  return (
    <div className={styles.row} data-testid="note-edit-batch">
      <div className={styles.rowHead}>
        <button
          className={styles.rowToggle}
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
          title={open ? 'Hide the edits' : 'Show the edits'}
        >
          <span className={styles.cardTitle}>{batch.title}</span>
          <span className={styles.meta} data-testid="note-edit-summary">
            {noteEditSummary(batch)} ·{' '}
            {relativeTime(answeredAt(batch) * 1000, now)}
          </span>
        </button>
        {canContinue ? (
          <Button
            className={styles.press}
            onClick={() =>
              send(
                'continue',
                () =>
                  batch.status === 'applying'
                    ? service.approve(batch.id, [])
                    : service.undo(batch.id),
                "Couldn't continue"
              )
            }
            disabled={busy}
            loading={sending === 'continue'}
            data-testid="note-edit-continue"
          >
            Continue
          </Button>
        ) : made.length > 0 ? (
          <Button
            className={styles.press}
            variant="plain"
            onClick={undoAll}
            disabled={busy}
            loading={sending === 'all'}
            data-testid="note-edit-undo-all"
          >
            Undo all
          </Button>
        ) : null}
      </div>
      {open ? (
        <ul className={styles.edits}>
          {batch.edits.map(edit => (
            <li
              key={edit.id}
              className={styles.edit}
              data-testid="note-edit-result"
            >
              <EditText edit={edit} onOpenDoc={onOpenDoc}>
                <span className={styles.outcome} data-status={edit.status}>
                  {OUTCOMES[edit.status] ?? edit.status}
                  {edit.reason ? `: ${edit.reason}` : ''}
                </span>
              </EditText>
              {edit.status === 'applied' ? (
                <Button
                  className={styles.press}
                  variant="plain"
                  onClick={() => undo(edit.id, [edit.id])}
                  disabled={busy || canContinue}
                  loading={sending === edit.id}
                  data-testid="note-edit-undo"
                >
                  Undo
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

/** Answered proposals listed before "Show more". */
const SHOWN = 3;

/** The log of proposals already answered, newest first. Nothing with none. */
export const NoteEditsSection = ({
  batches,
  now,
  onOpenDoc,
}: {
  batches: NoteEditBatch[];
  now: number;
  onOpenDoc: (docId: string) => void;
}) => {
  const [all, setAll] = useState(false);
  if (batches.length === 0) return null;
  return (
    <section
      className={pageStyles.section}
      data-testid="agents-page-note-edits"
    >
      <div className={pageStyles.sectionTitle}>Edits to your notes</div>
      <div className={pageStyles.runs}>
        {(all ? batches : batches.slice(0, SHOWN)).map(batch => (
          <NoteEditRow
            key={batch.id}
            batch={batch}
            now={now}
            onOpenDoc={onOpenDoc}
          />
        ))}
      </div>
      {!all && batches.length > SHOWN ? (
        <Button
          className={pageStyles.showMore}
          variant="plain"
          onClick={() => setAll(true)}
        >
          Show {batches.length - SHOWN} more
        </Button>
      ) : null}
    </section>
  );
};
