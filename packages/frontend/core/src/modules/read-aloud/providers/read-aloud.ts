import { createIdentifier } from '@notesgraph/infra';

export interface VoiceStatus {
  state: 'missing' | 'downloading' | 'ready';
  /** Bytes on the device so far, and in all. */
  downloaded: number;
  total: number;
}

export interface ReadAloudState {
  /** Which of the sentences is being read. */
  index: number;
  /** `preparing`: silent until enough speech is made to go on without a break. */
  status: 'preparing' | 'playing' | 'paused' | 'ended' | 'failed';
}

export interface ReadAloudPlayback {
  pause(): Promise<void>;
  resume(): Promise<void>;
  skipTo(index: number): Promise<void>;
  setSpeed(speed: number): Promise<void>;
  stop(): Promise<void>;
}

/** Speech from a voice that runs on the device, once it is downloaded. */
export interface ReadAloudProvider {
  voiceStatus(): Promise<VoiceStatus>;
  /** Resolves once the voice is in place; a cut-off download picks up again. */
  downloadVoice(
    onProgress: (progress: { downloaded: number; total: number }) => void
  ): Promise<void>;
  /** Read sentences aloud, in place of anything being read. */
  play(
    request: {
      title: string;
      sentences: string[];
      /** The sentence to begin with. */
      start: number;
      /** Times the voice's usual pace. */
      speed: number;
    },
    onState: (state: ReadAloudState) => void
  ): Promise<ReadAloudPlayback>;
}

export const ReadAloudProvider =
  createIdentifier<ReadAloudProvider>('ReadAloudProvider');
