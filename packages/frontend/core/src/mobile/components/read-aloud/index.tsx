import {
  BackwardPanelIcon,
  CloseIcon,
  ForwardPanelIcon,
  PausePanelIcon,
  PlayPanelIcon,
} from '@blocksuite/icons/rc';
import { Button, toast } from '@notesgraph/component';
import { DocDisplayMetaService } from '@notesgraph/core/modules/doc-display-meta';
import { EditorService } from '@notesgraph/core/modules/editor';
import { JournalService } from '@notesgraph/core/modules/journal';
import {
  collectSentences,
  ReadAloudService,
  type ReadAloudView,
} from '@notesgraph/core/modules/read-aloud';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useRef, useState } from 'react';

import { VirtualKeyboardService } from '../../modules/virtual-keyboard';
import * as styles from './player.css';
import { useSentenceHighlight } from './use-sentence-highlight';
import { VoiceLicenceDialog } from './voice-licence';

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

/** Starts reading the open note; undefined where reading aloud is off. */
export const useReadAloud = () => {
  const readAloud = useService(ReadAloudService);
  const titles = useService(DocDisplayMetaService);
  const journal = useService(JournalService);
  const { doc } = useService(EditorService).editor;
  const enabled = useLiveData(readAloud.enabled$);

  const start = useCallback(() => {
    // A journal is titled by its date; another note without a title has
    // nothing there to say.
    const title = journal.journalDate$(doc.id).value
      ? titles.title$(doc.id).value
      : (doc.title$.value ?? '');
    const collect = () =>
      collectSentences(doc.blockSuiteDoc, {
        title,
        titleOf: id => titles.title$(id).value,
      });
    if (!collect().length) {
      toast('There is nothing to read aloud in this note.');
      return;
    }
    readAloud.open({ docId: doc.id, title, collect }).catch(err => {
      console.error('read aloud', err);
      toast('Could not start reading aloud. Try again.');
    });
  }, [doc, journal, readAloud, titles]);

  return enabled ? start : undefined;
};

/**
 * Reading the open note aloud: first the offer of the voice and its download,
 * then the player. Opened from the note's menu; leaving the note stops it.
 */
export const ReadAloudCard = () => {
  const readAloud = useService(ReadAloudService);
  const editor = useService(EditorService).editor;
  const view = useLiveData(readAloud.view$);
  const editorContainer = useLiveData(editor.editorContainer$);
  const typing = useLiveData(useService(VirtualKeyboardService).visible$);
  const cardRef = useRef<HTMLElement>(null);
  const mine = view?.docId === editor.doc.id ? view : null;

  useSentenceHighlight(
    editorContainer,
    mine?.kind === 'reading' && mine.status !== 'failed'
      ? mine.sentences[mine.index]
      : null,
    cardRef
  );

  useEffect(() => () => readAloud.close(), [readAloud]);

  if (!mine) return null;
  return (
    <section
      ref={cardRef}
      className={styles.card}
      aria-label="Read aloud"
      data-hidden={typing}
      data-testid="read-aloud"
    >
      {mine.kind === 'reading' && mine.status !== 'failed' ? (
        <Player view={mine} />
      ) : mine.kind === 'reading' ? (
        <Problem
          text="Reading stopped: the voice ran into a problem."
          onRetry={() => void readAloud.retry()}
        />
      ) : mine.kind === 'downloading' ? (
        <Download {...mine} />
      ) : mine.kind === 'download-failed' ? (
        <Problem
          text="The download stopped. It picks up where it left off when you try again."
          onRetry={() => void readAloud.download(mine.total)}
        />
      ) : (
        <Offer total={mine.total} />
      )}
    </section>
  );
};

const Offer = ({ total }: { total: number }) => {
  const readAloud = useService(ReadAloudService);
  const [licenceOpen, setLicenceOpen] = useState(false);
  const showLicence = useCallback(() => setLicenceOpen(true), []);

  return (
    <>
      <h2 className={styles.title}>Download a voice to read aloud?</h2>
      <p className={styles.text}>
        It is {megabytes(total)}, best on Wi-Fi. After that, notes are read on
        this phone, offline too. The voice is computer-made and speaks English.
      </p>
      <button
        type="button"
        className={styles.licenceLink}
        onClick={showLicence}
        data-testid="read-aloud-licence-open"
      >
        Supertonic 3 by Supertone: licence and limits on use
      </button>
      <div className={styles.actions}>
        <Button
          className={styles.action}
          variant="plain"
          size="extraLarge"
          onClick={() => readAloud.close()}
        >
          Not now
        </Button>
        <Button
          className={styles.action}
          size="extraLarge"
          onClick={() => void readAloud.download(total)}
          data-testid="read-aloud-download"
        >
          Download {megabytes(total)}
        </Button>
      </div>
      <VoiceLicenceDialog open={licenceOpen} onOpenChange={setLicenceOpen} />
    </>
  );
};

const Download = ({
  downloaded,
  total,
}: {
  downloaded: number;
  total: number;
}) => {
  const readAloud = useService(ReadAloudService);
  const percent = total ? Math.floor((downloaded / total) * 100) : 0;

  return (
    <>
      <p className={styles.text}>
        Downloading the voice: {percent}% of {megabytes(total)}. Reading starts
        when it is here.
      </p>
      <progress
        className={styles.progress}
        value={downloaded}
        max={total || 1}
        aria-label="Voice download"
      />
      <div className={styles.actions}>
        {/* The download itself goes on. */}
        <Button
          className={styles.action}
          variant="plain"
          size="extraLarge"
          onClick={() => readAloud.close()}
        >
          Hide, keep downloading
        </Button>
      </div>
    </>
  );
};

const Problem = ({ text, onRetry }: { text: string; onRetry: () => void }) => {
  const readAloud = useService(ReadAloudService);

  return (
    <>
      <p className={styles.text} role="alert">
        {text}
      </p>
      <div className={styles.actions}>
        <Button
          className={styles.action}
          variant="plain"
          size="extraLarge"
          onClick={() => readAloud.close()}
        >
          Close
        </Button>
        <Button
          className={styles.action}
          size="extraLarge"
          onClick={onRetry}
          data-testid="read-aloud-retry"
        >
          Try again
        </Button>
      </div>
    </>
  );
};

const Player = ({
  view: { sentences, index, status },
}: {
  view: Extract<ReadAloudView, { kind: 'reading' }>;
}) => {
  const readAloud = useService(ReadAloudService);
  const speed = useLiveData(readAloud.speed$);
  const paused = status === 'paused';
  const position = `sentence ${index + 1} of ${sentences.length}`;

  return (
    <>
      <div className={styles.position} data-testid="read-aloud-position">
        {status === 'preparing'
          ? `Getting ${position} ready`
          : paused
            ? `Paused at ${position}`
            : `Reading ${position}`}
      </div>
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.speed}
          aria-label={`Speed: ${speed} times. Change`}
          onClick={() => readAloud.changeSpeed()}
          data-testid="read-aloud-speed"
        >
          {speed}×
        </button>
        <button
          type="button"
          className={styles.control}
          aria-label="Previous sentence"
          onClick={() => readAloud.skip(-1)}
          data-testid="read-aloud-previous"
        >
          <BackwardPanelIcon aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.play}
          aria-label={paused ? 'Play' : 'Pause'}
          onClick={() => readAloud.toggle()}
          data-testid="read-aloud-toggle"
        >
          {paused ? (
            <PlayPanelIcon aria-hidden="true" />
          ) : (
            <PausePanelIcon aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className={styles.control}
          aria-label="Next sentence"
          disabled={index === sentences.length - 1}
          onClick={() => readAloud.skip(1)}
          data-testid="read-aloud-next"
        >
          <ForwardPanelIcon aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.control}
          aria-label="Stop reading"
          onClick={() => readAloud.close()}
          data-testid="read-aloud-close"
        >
          <CloseIcon aria-hidden="true" />
        </button>
      </div>
    </>
  );
};
