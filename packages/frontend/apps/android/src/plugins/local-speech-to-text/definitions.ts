import type { PluginListenerHandle } from '@capacitor/core';

import type {
  SpeechToTextEndEvent,
  SpeechToTextTextEvent,
} from '../speech-to-text';

/**
 * `whisper` is Whisper small.en behind the Silero VAD; `streaming` is X-ASR,
 * which writes words as they are said and takes hotwords.
 */
export type LocalSpeechToTextModel = 'whisper' | 'streaming';

export interface LocalSpeechToTextProgressEvent {
  model: LocalSpeechToTextModel;
  downloaded: number;
  total: number;
}

/** Dictation on the phone itself, in English. `model` defaults to `whisper`. */
export interface LocalSpeechToTextPlugin {
  status(options: { model?: LocalSpeechToTextModel }): Promise<{
    state: 'missing' | 'downloading' | 'ready';
    downloaded: number;
    total: number;
  }>;
  /** Resolves once the model is in place; a second call joins the first. Rejects with code `failed`. */
  download(options: { model?: LocalSpeechToTextModel }): Promise<void>;
  /** Delete every downloaded model. */
  remove(): Promise<void>;
  /**
   * With `record`, `end` carries the session's audio as a WAV file. Rejects
   * with code `permission-denied`, `unavailable` or `failed`.
   */
  start(options: {
    lang: string;
    record?: boolean;
    model?: LocalSpeechToTextModel;
    /** Phrases likely to be said. Only the streaming model listens for them. */
    hotwords?: string[];
  }): Promise<{ session: number }>;
  stop(): Promise<void>;
  /** Delete a recording from `end` once it has been read. */
  deleteRecording(options: { path: string }): Promise<void>;
  addListener(
    eventName: 'partial' | 'segment',
    listener: (event: SpeechToTextTextEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'end',
    listener: (event: SpeechToTextEndEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'progress',
    listener: (event: LocalSpeechToTextProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}
