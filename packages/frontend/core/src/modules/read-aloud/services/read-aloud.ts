import { LiveData, Service } from '@notesgraph/infra';

import type { EditorSettingService } from '../../editor-setting';
import type { FeatureFlagService } from '../../feature-flag';
import type {
  ReadAloudPlayback,
  ReadAloudProvider,
  ReadAloudState,
} from '../providers/read-aloud';
import type { Sentence } from '../utils/collect-sentences';

export interface ReadAloudRequest {
  docId: string;
  title: string;
  /** Asked when reading starts, which may be a long download later. */
  collect: () => Sentence[];
}

/** What the player shows. */
export type ReadAloudView = { docId: string } & (
  | { kind: 'offer'; total: number }
  | { kind: 'downloading'; downloaded: number; total: number }
  | { kind: 'download-failed'; total: number }
  | {
      kind: 'reading';
      sentences: Sentence[];
      index: number;
      status: Exclude<ReadAloudState['status'], 'ended'>;
    }
);

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/**
 * Reading a note aloud: asks before the voice is downloaded, then reads the
 * note's sentences and keeps track of where it is.
 */
export class ReadAloudService extends Service {
  constructor(
    private readonly featureFlagService: FeatureFlagService,
    private readonly editorSettingService: EditorSettingService,
    private readonly provider?: ReadAloudProvider
  ) {
    super();
  }

  readonly view$ = new LiveData<ReadAloudView | null>(null);

  /** Off without the feature flag, and where the platform has no voice. */
  readonly enabled$ = LiveData.computed(
    get =>
      !!this.provider &&
      !!get(this.featureFlagService.flags.enable_read_aloud.$)
  );

  /** Kept with the user's settings, so it follows them to another device. */
  readonly speed$ = this.editorSettingService.editorSetting.readAloudSpeed.$;

  private request: ReadAloudRequest | null = null;
  private playback: ReadAloudPlayback | null = null;

  /** Goes up with every open and close, so what an earlier one started is ignored. */
  private turn = 0;

  /** Read this note, or offer the voice if it isn't on the device yet. */
  async open(request: ReadAloudRequest) {
    const provider = this.provider;
    if (!provider) return;
    this.close();
    const mine = this.turn;
    this.request = request;
    const { state, total } = await provider.voiceStatus();
    if (mine !== this.turn) return;
    if (state === 'ready') await this.read();
    else if (state === 'downloading') await this.download(total);
    else this.view$.next({ docId: request.docId, kind: 'offer', total });
  }

  /** Fetch the voice, then read. Closed meanwhile, the download goes on. */
  async download(total: number) {
    const { provider, request } = this;
    if (!provider || !request) return;
    const mine = this.turn;
    const { docId } = request;
    const show = (view: ReadAloudView) => {
      if (mine === this.turn) this.view$.next(view);
    };
    show({ docId, kind: 'downloading', downloaded: 0, total });
    try {
      await provider.downloadVoice(progress =>
        show({ docId, kind: 'downloading', ...progress })
      );
    } catch (err) {
      console.error('read aloud: voice download', err);
      show({ docId, kind: 'download-failed', total });
      return;
    }
    if (mine === this.turn) await this.read();
  }

  /** From the first sentence, or from `from` after a failure. */
  private async read(from = 0) {
    const { provider, request } = this;
    if (!provider || !request) return;
    const mine = ++this.turn;
    this.playback = null;
    const { docId, title } = request;
    const sentences = request.collect();
    if (!sentences.length) {
      this.close();
      return;
    }
    // The note may have been cut shorter since it failed.
    const start = Math.min(from, sentences.length - 1);
    const show = ({ index, status }: ReadAloudState) => {
      if (mine !== this.turn) return;
      if (status === 'ended') this.close();
      else
        this.view$.next({ docId, kind: 'reading', sentences, index, status });
    };
    show({ index: start, status: 'preparing' });
    try {
      const playback = await provider.play(
        {
          title,
          sentences: sentences.map(({ text }) => text),
          start,
          speed: this.speed$.value,
        },
        show
      );
      if (mine !== this.turn) {
        // Closed before it had started.
        await playback.stop();
        return;
      }
      this.playback = playback;
    } catch (err) {
      console.error('read aloud: play', err);
      show({ index: start, status: 'failed' });
    }
  }

  /** After a failure: go on from the sentence it stopped at. */
  async retry() {
    const view = this.view$.value;
    if (view?.kind === 'reading') await this.read(view.index);
  }

  toggle() {
    const view = this.view$.value;
    if (view?.kind !== 'reading') return;
    this.tell(playback =>
      view.status === 'paused' ? playback.resume() : playback.pause()
    );
  }

  skip(by: 1 | -1) {
    const view = this.view$.value;
    if (view?.kind !== 'reading') return;
    const index = Math.min(
      Math.max(view.index + by, 0),
      view.sentences.length - 1
    );
    // Shown at once, so quick taps count from where the last one got to.
    this.view$.next({ ...view, index });
    this.tell(playback => playback.skipTo(index));
  }

  /** On to the next of READ_ALOUD_SPEEDS, and round again. */
  changeSpeed() {
    const at = READ_ALOUD_SPEEDS.indexOf(this.speed$.value);
    const speed = READ_ALOUD_SPEEDS[(at + 1) % READ_ALOUD_SPEEDS.length];
    this.editorSettingService.editorSetting.set('readAloudSpeed', speed);
    this.tell(playback => playback.setSpeed(speed));
  }

  /** Stop reading and put the player away. A download goes on. */
  close() {
    this.turn++;
    this.request = null;
    this.tell(playback => playback.stop());
    this.playback = null;
    this.view$.next(null);
  }

  private tell(command: (playback: ReadAloudPlayback) => Promise<void>) {
    if (!this.playback) return;
    command(this.playback).catch(err => console.error('read aloud', err));
  }
}
