import { SwipeDialog } from '@notesgraph/core/mobile/dialogs/setting/swipe-dialog';
import openWhisprLicence from '@notesgraph/core/modules/read-aloud/licenses/openwhispr-mit.txt';
import supertonicLicence from '@notesgraph/core/modules/read-aloud/licenses/supertonic-3-openrail-m.txt';
import { flowLicence } from '@notesgraph/core/modules/read-aloud/utils/flow-licence';

import * as styles from './player.css';

/**
 * Who made the read-aloud voice, and on what terms. The voice's licence has to
 * be handed on with it, and its use restrictions pointed out.
 */
export const VoiceLicenceDialog = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => (
  <SwipeDialog title="Read-aloud voice" open={open} onOpenChange={onOpenChange}>
    <div className={styles.licence} data-testid="read-aloud-licence">
      <h2 className={styles.licenceHeading}>Supertonic 3 by Supertone</h2>
      <p className={styles.text}>
        The voice is computer-made. It is Supertonic 3, a speech model by
        Supertone, in the smaller form the sherpa-onnx project made for phones.
      </p>
      <p className={styles.licenceText}>
        Its licence limits what you may use the voice for. The limits are in
        paragraph 5 and Attachment A, at the end of the text below. They apply
        to you when you use the voice.
      </p>
      <div className={styles.licenceText}>{flowLicence(supertonicLicence)}</div>

      <h2 className={styles.licenceHeading}>OpenWhispr</h2>
      <p className={styles.text}>
        The rules for splitting a note into sentences and spelling out dates
        come from OpenWhispr, under this licence.
      </p>
      <div className={styles.licenceText}>{flowLicence(openWhisprLicence)}</div>
    </div>
  </SwipeDialog>
);
