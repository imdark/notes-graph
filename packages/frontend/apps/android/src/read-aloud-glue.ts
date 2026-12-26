import type { ReadAloudProvider } from '@notesgraph/core/modules/read-aloud';

import { ReadAloud } from './plugins/read-aloud';

/** Reading aloud with the voice that runs on the phone (ReadAloudPlugin.kt). */
export const nativeReadAloud: ReadAloudProvider = {
  voiceStatus: () => ReadAloud.voiceStatus(),

  downloadVoice: async onProgress => {
    const listener = await ReadAloud.addListener('progress', onProgress);
    try {
      await ReadAloud.downloadVoice();
    } finally {
      listener.remove().catch(console.error);
    }
  },

  play: async (request, onState) => {
    // Events are matched by session, so the end of what was being read before
    // can't end this.
    let session: number | null = null;
    const listener = await ReadAloud.addListener('state', event => {
      if (event.session !== session) return;
      const { index, status } = event;
      if (status === 'ended' || status === 'failed') {
        listener.remove().catch(console.error);
      }
      onState({ index, status });
    });
    try {
      session = (await ReadAloud.play(request)).session;
    } catch (err) {
      listener.remove().catch(console.error);
      throw err;
    }
    return {
      pause: () => ReadAloud.pause(),
      resume: () => ReadAloud.resume(),
      skipTo: index => ReadAloud.skipTo({ index }),
      setSpeed: speed => ReadAloud.setSpeed({ speed }),
      stop: () => ReadAloud.stop(),
    };
  },
};
