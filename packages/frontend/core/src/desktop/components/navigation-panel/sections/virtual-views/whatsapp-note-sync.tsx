import { Button, Switch } from '@notesgraph/component';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import {
  VirtualViewsService,
  whatsAppNotesOf,
} from '@notesgraph/core/modules/virtual-views';
import { WorkbenchService } from '@notesgraph/core/modules/workbench';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useState } from 'react';

import * as styles from './whatsapp.css';

/** Turns a chat's sync to a note on and off, and says what that stores. */
export const WhatsAppNoteSync = ({
  viewId,
  jid,
  name,
  onOpenNote,
}: {
  viewId: string;
  jid: string;
  name: string;
  onOpenNote: () => void;
}) => {
  const t = useI18n();
  const { whatsAppNotes, views } = useService(VirtualViewsService);
  const workbench = useService(WorkbenchService).workbench;
  const enabled = useLiveData(
    useService(FeatureFlagService).flags.enable_whatsapp_notes.$
  );
  const view = useLiveData(views.views$)?.find(({ id }) => id === viewId);
  const note = whatsAppNotesOf(view?.config)[jid];
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = useCallback(
    (on: boolean) => {
      setError(null);
      if (!on) {
        whatsAppNotes.turnOff(viewId, jid);
        return;
      }
      setSyncing(true);
      whatsAppNotes
        .turnOn(viewId, jid, name)
        .then(() => whatsAppNotes.sync(viewId, { take: true }))
        .catch(err =>
          setError(err instanceof Error ? err.message : String(err))
        )
        .finally(() => setSyncing(false));
    },
    [jid, name, viewId, whatsAppNotes]
  );

  const openNote = useCallback(() => {
    if (!note) return;
    workbench.openDoc(note.docId);
    onOpenNote();
  }, [note, onOpenNote, workbench]);

  if (!enabled) return null;

  return (
    <div className={styles.noteSync} data-testid="whatsapp-note-sync">
      <div className={styles.noteSyncRow}>
        <Switch
          className={styles.noteSyncSwitch}
          checked={!!note}
          onChange={toggle}
          data-testid="whatsapp-note-sync-switch"
        >
          {t['com.notesgraph.virtualViews.whatsapp.note-sync']()}
        </Switch>
        {note ? (
          <Button onClick={openNote} data-testid="whatsapp-note-open">
            {t['com.notesgraph.virtualViews.whatsapp.open-note']()}
          </Button>
        ) : null}
      </div>
      <div className={styles.hint} role="status">
        {note && syncing
          ? t['com.notesgraph.virtualViews.whatsapp.note-syncing']()
          : note
            ? t['com.notesgraph.virtualViews.whatsapp.note-sync-on']()
            : t['com.notesgraph.virtualViews.whatsapp.note-sync-off']()}
      </div>
      {error ? (
        <p className={styles.error} data-testid="whatsapp-note-sync-error">
          {error}
        </p>
      ) : null}
    </div>
  );
};
