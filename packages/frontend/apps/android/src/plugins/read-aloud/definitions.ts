import type { PluginListenerHandle } from '@capacitor/core';
import type {
  ReadAloudState,
  VoiceStatus,
} from '@notesgraph/core/modules/read-aloud';

export interface ReadAloudStateEvent extends ReadAloudState {
  /** The one `play` resolved with. */
  session: number;
}

export interface ReadAloudProgressEvent {
  downloaded: number;
  total: number;
}

/** Speech from a voice on the phone itself, in English. */
export interface ReadAloudPlugin {
  voiceStatus(): Promise<VoiceStatus>;
  /** Resolves once the voice is in place; a second call joins the first. Rejects with code `failed`. */
  downloadVoice(): Promise<void>;
  /**
   * Read sentences aloud, in place of anything being read. Rejects with code
   * `empty` or `unavailable` (no voice yet).
   */
  play(options: {
    /** Shown with the media controls. */
    title: string;
    sentences: string[];
    start?: number;
    speed?: number;
  }): Promise<{ session: number }>;
  // These act on what is being read, and do nothing when that is nothing.
  pause(): Promise<void>;
  resume(): Promise<void>;
  skipTo(options: { index: number }): Promise<void>;
  setSpeed(options: { speed: number }): Promise<void>;
  stop(): Promise<void>;
  addListener(
    eventName: 'state',
    listener: (event: ReadAloudStateEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'progress',
    listener: (event: ReadAloudProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}
