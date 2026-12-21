import { Capacitor } from '@capacitor/core';
import type {
  OnDeviceSpeechModel,
  SpeechToTextError,
  SpeechToTextHandlers,
  SpeechToTextOptions,
  SpeechToTextProvider,
  SpeechToTextSession,
} from '@notesgraph/core/modules/voice-tasks';

import {
  LocalSpeechToText,
  type LocalSpeechToTextModel,
} from './plugins/local-speech-to-text';
import {
  SpeechToText,
  type SpeechToTextEndEvent,
} from './plugins/speech-to-text';

/** What both native recognizers have in common. */
type NativeRecognizer = Pick<typeof SpeechToText, 'stop' | 'addListener'> & {
  start(options: {
    lang: string;
    record?: boolean;
    model?: LocalSpeechToTextModel;
    hotwords?: string[];
  }): Promise<{ session: number }>;
};

type RecordingFile = NonNullable<SpeechToTextEndEvent['recording']>;

/** Read a recording out of the app's cache, and have the file deleted. */
async function readRecording({ path, mimeType }: RecordingFile) {
  try {
    const response = await fetch(Capacitor.convertFileSrc(path));
    if (!response.ok) {
      throw new Error(`Couldn't read the recording (${response.status})`);
    }
    return new Blob([await response.arrayBuffer()], { type: mimeType });
  } finally {
    // Only the on-device recognizer records.
    LocalSpeechToText.deleteRecording({ path }).catch(console.error);
  }
}

/**
 * Run one session on a native recognizer. Events are matched to this session
 * by id, so a late `end` from an earlier session can't end this one.
 */
async function listenOn(
  plugin: NativeRecognizer,
  handlers: SpeechToTextHandlers,
  options: SpeechToTextOptions & { model?: LocalSpeechToTextModel }
): Promise<SpeechToTextSession> {
  let session: number | null = null;
  let ended = false;
  let recorded: (audio: Blob | null) => void = () => {};
  const recording = new Promise<Blob | null>(resolve => (recorded = resolve));

  const listeners = await Promise.all([
    plugin.addListener('partial', event => {
      if (event.session === session) handlers.onPartial(event.text);
    }),
    plugin.addListener('segment', event => {
      if (event.session === session) handlers.onSegment(event.text);
    }),
    plugin.addListener('end', event => {
      if (event.session === session) end(event.error, event.recording);
    }),
  ]);

  const end = (error?: SpeechToTextError, file?: RecordingFile) => {
    if (ended) return;
    ended = true;
    listeners.forEach(listener => {
      listener.remove().catch(console.error);
    });
    handlers.onEnd(error);
    if (!file) return recorded(null);
    readRecording(file).then(recorded, err => {
      console.error('speech: lost the recording', err);
      recorded(null);
    });
  };

  try {
    session = (await plugin.start(options)).session;
  } catch (err) {
    const code = (err as { code?: string }).code;
    end(
      code === 'permission-denied' || code === 'unavailable' ? code : 'failed'
    );
  }

  return {
    stop: async () => {
      if (!ended) await plugin.stop();
    },
    recording: options.record ? recording : undefined,
  };
}

/** Whisper small.en only knows English. The streaming model also knows Chinese, untried here. */
const onDeviceLanguage = (lang: string) => /^en\b/i.test(lang);

async function modelReady(model: LocalSpeechToTextModel) {
  try {
    return (await LocalSpeechToText.status({ model })).state === 'ready';
  } catch (err) {
    console.error('speech: on-device model status', err);
    return false;
  }
}

/**
 * Speech recognition for the web layer, which has none of its own in the
 * Android WebView. Once an on-device model is downloaded it does the
 * listening (noise filtered out, sharper than the system's); before that, or
 * in a language it doesn't know, Android's own recognizer does.
 *
 * `streaming` says whether the streaming model is the one wanted. Until it is
 * downloaded, Whisper goes on listening if it is there.
 */
export function createNativeSpeechToText(
  streaming: () => boolean
): SpeechToTextProvider {
  const wanted = (): LocalSpeechToTextModel =>
    streaming() ? 'streaming' : 'whisper';

  /** The downloaded model to listen with, or null for Android's recognizer. */
  const pickModel = async (): Promise<LocalSpeechToTextModel | null> => {
    if (await modelReady(wanted())) return wanted();
    return streaming() && (await modelReady('whisper')) ? 'whisper' : null;
  };

  const onDeviceModel: OnDeviceSpeechModel = {
    status: () => LocalSpeechToText.status({ model: wanted() }),
    supportsLanguage: onDeviceLanguage,
    download: async onProgress => {
      const model = wanted();
      const listener = await LocalSpeechToText.addListener(
        'progress',
        event => {
          if (event.model === model) onProgress(event);
        }
      );
      try {
        await LocalSpeechToText.download({ model });
      } finally {
        listener.remove().catch(console.error);
      }
    },
  };

  return {
    isAvailable: async () =>
      (await SpeechToText.isAvailable()).available ||
      (await pickModel()) !== null,

    start: async (handlers, options) => {
      const model = onDeviceLanguage(options.lang) ? await pickModel() : null;
      return model
        ? listenOn(LocalSpeechToText, handlers, { ...options, model })
        : listenOn(SpeechToText, handlers, options);
    },

    onDeviceModel,
  };
}
