import { createIdentifier } from '@notesgraph/infra';

export type SpeechToTextError =
  /** The user said no to the microphone. */
  | 'permission-denied'
  /** No recognizer on this device. */
  | 'unavailable'
  | 'failed';

export interface SpeechToTextHandlers {
  /** The utterance in progress, replaced as the recognizer revises it. */
  onPartial(text: string): void;
  /** A finished utterance; the speaker paused. */
  onSegment(text: string): void;
  /** Listening stopped, on request or because of `error`. */
  onEnd(error?: SpeechToTextError): void;
}

export interface SpeechToTextSession {
  /** Stop listening; the utterance in progress still arrives as a segment. */
  stop(): Promise<void>;
  /**
   * What the mic heard, for a session started with `record`. Settles once
   * listening has ended; null when nothing could be recorded.
   */
  recording?: Promise<Blob | null>;
}

export interface SpeechToTextOptions {
  /** A BCP 47 tag. */
  lang: string;
  /** Keep the audio as well as the words, as `session.recording`. */
  record?: boolean;
  /** Phrases likely to be said, for a recognizer that can listen out for them. */
  hotwords?: string[];
}

export interface OnDeviceModelStatus {
  state: 'missing' | 'downloading' | 'ready';
  /** Bytes on the device so far, and in all. */
  downloaded: number;
  total: number;
}

/**
 * A recognizer that runs on the device once its model is downloaded. Until
 * then the provider falls back to the platform's recognizer.
 */
export interface OnDeviceSpeechModel {
  status(): Promise<OnDeviceModelStatus>;
  /** Resolves once the model is in place; a cut-off download picks up again. */
  download(
    onProgress: (progress: { downloaded: number; total: number }) => void
  ): Promise<void>;
  /** Whether it can listen in this language at all. */
  supportsLanguage(lang: string): boolean;
}

/**
 * Continuous dictation from a native recognizer. The Android WebView has no
 * Web Speech recognition, so the app provides this; elsewhere the browser's
 * own recognizer is used when it has one (see web-speech-to-text.ts).
 */
export interface SpeechToTextProvider {
  isAvailable(): Promise<boolean>;
  start(
    handlers: SpeechToTextHandlers,
    options: SpeechToTextOptions
  ): Promise<SpeechToTextSession>;
  /** Present where a better, on-device recognizer can be downloaded. */
  onDeviceModel?: OnDeviceSpeechModel;
}

export const SpeechToTextProvider = createIdentifier<SpeechToTextProvider>(
  'SpeechToTextProvider'
);
