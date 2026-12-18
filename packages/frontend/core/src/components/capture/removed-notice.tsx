import { Button } from '@notesgraph/component';

import * as styles from './removed-notice.css';

/**
 * What a spoken command ("scratch that") just removed, and a way to put it
 * back. Shown until the next removal or a Restore.
 */
export const DictationRemovedNotice = ({
  message,
  restoreLabel,
  onRestore,
}: {
  message: string;
  restoreLabel: string;
  onRestore: () => void;
}) => (
  <div className={styles.notice} role="status" data-testid="dictation-removed">
    <span className={styles.message}>{message}</span>
    <Button
      className={styles.restore}
      onClick={onRestore}
      data-testid="dictation-restore"
    >
      {restoreLabel}
    </Button>
  </div>
);
