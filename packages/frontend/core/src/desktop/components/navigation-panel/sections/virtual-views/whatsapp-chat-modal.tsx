import { Button, Modal } from '@notesgraph/component';
import {
  VirtualViewsService,
  type WhatsAppMessages,
} from '@notesgraph/core/modules/virtual-views';
import { useI18n } from '@notesgraph/i18n';
import { useService } from '@notesgraph/infra';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import * as trackerStyles from './tracker-add-modal.css';
import * as styles from './whatsapp.css';
import { WhatsAppNoteSync } from './whatsapp-note-sync';

const time = (at: number | null) =>
  at
    ? new Date(at).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '';

/**
 * One WhatsApp chat's recent messages, read from the Mac when it opens. They
 * are kept only here, on screen: closing it lets them go. Syncing the chat to
 * a note is the user's choice (WhatsAppNoteSync).
 */
export const WhatsAppChatModal = ({
  viewId,
  jid,
  name,
  onClose,
}: {
  viewId: string;
  jid: string;
  name: string;
  onClose: () => void;
}) => {
  const t = useI18n();
  const virtualViewsService = useService(VirtualViewsService);
  const [chat, setChat] = useState<WhatsAppMessages | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    setReading(true);
    setError(null);
    virtualViewsService
      .whatsAppMessages(viewId, jid, { signal: abort.signal })
      .then(setChat)
      .catch(err => {
        if (abort.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!abort.signal.aborted) setReading(false);
      });
    return () => abort.abort();
  }, [attempt, jid, viewId, virtualViewsService]);

  // Open at the newest message, as WhatsApp does.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat]);

  const readAgain = useCallback(() => setAttempt(n => n + 1), []);

  return (
    <Modal
      open
      onOpenChange={open => !open && onClose()}
      width={520}
      title={chat?.name ?? name}
    >
      <div data-testid="whatsapp-chat-modal" data-jid={jid}>
        {chat && chat.messages.length > 0 ? (
          <div className={styles.messages} ref={list}>
            {chat.messages.map(message => (
              <div
                key={message.id}
                className={styles.message}
                data-from-me={message.fromMe}
                data-system={message.system}
                data-testid="whatsapp-message"
              >
                {message.system ? null : (
                  <div className={styles.meta}>
                    {chat.group || message.fromMe
                      ? `${message.from ?? ''} · ${time(message.at)}`
                      : time(message.at)}
                  </div>
                )}
                {message.text}
              </div>
            ))}
          </div>
        ) : chat && !reading ? (
          <p className={styles.status}>
            {t['com.notesgraph.virtualViews.whatsapp.empty']()}
          </p>
        ) : null}
        {reading ? (
          <p className={styles.status} data-testid="whatsapp-chat-reading">
            {t['com.notesgraph.virtualViews.whatsapp.loading']()}
          </p>
        ) : null}
        {error ? (
          <p className={styles.error} data-testid="whatsapp-chat-error">
            {error}
          </p>
        ) : null}
        <WhatsAppNoteSync
          viewId={viewId}
          jid={jid}
          name={chat?.name ?? name}
          onOpenNote={onClose}
        />
        <div className={trackerStyles.actions}>
          <Button onClick={readAgain} disabled={reading}>
            {t['com.notesgraph.virtualViews.whatsapp.read-again']()}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
