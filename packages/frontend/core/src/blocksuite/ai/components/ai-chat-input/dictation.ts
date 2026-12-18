import type {
  DictationRules,
  SpeechToTextError,
  SpeechToTextHandlers,
  SpeechToTextSession,
  SpokenText,
} from '@notesgraph/core/modules/voice-tasks';
// The pure rules alone: the module's index brings its services along.
import {
  hear,
  previewText,
  restoreRemoved,
  spokenText,
  startSession,
  typeText,
} from '@notesgraph/core/modules/voice-tasks/utils/spoken-edits';

/** The app's recognizer, as the chat input needs it (see ./speech). */
export interface ChatSpeechToText {
  /** BCP 47 tag the recognizer listens in (VoiceTasksService.lang). */
  lang: string;
  listen(handlers: SpeechToTextHandlers): Promise<SpeechToTextSession>;
}

/** Words go after what is in the box, one space between. */
const append = (text: string, words: string) => {
  if (!words.trim()) return text;
  return text.trim() ? `${text.trimEnd()} ${words.trim()}` : words.trim();
};

/**
 * Dictating into the chat's message box: what was said goes after what is
 * already there, the utterance in progress showing as the recognizer revises
 * it, and "scratch that" removes what was just said. The box stays editable
 * while listening; an edit becomes the text that later words follow, and
 * voice never removes it.
 */
export class ChatDictation {
  private session: SpeechToTextSession | null = null;
  /** Bumped by every start and stop, so a stale recognizer is ignored. */
  private run = 0;
  /** The box's text, and how much of it voice may remove. */
  private spoken: SpokenText = spokenText();
  /** The utterance in progress. */
  private partial = '';
  private rules: DictationRules = { lang: 'en', append };
  /** What this last put in the box; anything else there is the user's edit. */
  private written: string | null = null;

  listening = false;

  constructor(
    private readonly box: {
      read(): string;
      write(text: string): void;
    },
    private readonly onChange: (
      listening: boolean,
      error?: SpeechToTextError
    ) => void,
    /** The words the latest command removed, or null once there is nothing to restore. */
    private readonly onRemoved?: (words: string | null) => void
  ) {}

  get removed(): string | null {
    return this.spoken.removed?.words ?? null;
  }

  async toggle(speech: ChatSpeechToText) {
    if (this.listening) {
      await this.stop();
      return;
    }
    const run = ++this.run;
    this.rules = { lang: speech.lang, append };
    this.update(startSession(typeText(this.spoken, this.box.read())));
    this.written = this.box.read();
    this.partial = '';
    this.setListening(true);

    const live = () => run === this.run;
    const session = await speech.listen({
      onPartial: text => {
        if (!live()) return;
        this.partial = text;
        this.show();
      },
      onSegment: text => {
        if (!live()) return;
        this.adoptEdit();
        this.update(hear(this.spoken, text, this.rules));
        this.partial = '';
        this.show();
      },
      onEnd: error => {
        if (!live()) return;
        this.session = null;
        this.setListening(false, error);
      },
    });
    // Stopped, or ended on its own, while the recognizer was starting.
    if (!live() || !this.listening) {
      session.stop().catch(console.error);
      return;
    }
    this.session = session;
  }

  /**
   * Stop listening; the words already heard stay in the box. The utterance in
   * progress counts as finished, so a "…scratch that" just said still acts.
   */
  async stop() {
    if (!this.listening) return;
    this.adoptEdit();
    if (this.partial) {
      this.update(hear(this.spoken, this.partial, this.rules));
      this.partial = '';
      this.show();
    }
    const session = this.session;
    this.session = null;
    this.run++;
    this.setListening(false);
    await session?.stop().catch(console.error);
  }

  /** Puts the removed words back and writes the box. */
  restore() {
    this.adoptEdit();
    this.update(restoreRemoved(this.spoken));
    this.show();
  }

  /** Forgets the removed words (after Send). */
  clearRemoved() {
    if (this.spoken.removed) this.update({ ...this.spoken, removed: null });
  }

  private show() {
    this.adoptEdit();
    const text = previewText(this.spoken, this.partial, this.rules);
    this.written = text;
    this.box.write(text);
  }

  /** The user typed in the box since the last write: carry on from that. */
  private adoptEdit() {
    const current = this.box.read();
    if (current !== this.written) {
      this.update(typeText(this.spoken, current));
      this.written = current;
    }
  }

  private update(spoken: SpokenText) {
    const before = this.spoken.removed;
    this.spoken = spoken;
    if (spoken.removed !== before) this.onRemoved?.(this.removed);
  }

  private setListening(listening: boolean, error?: SpeechToTextError) {
    this.listening = listening;
    this.onChange(listening, error);
  }
}

export const dictationErrorMessage: Record<SpeechToTextError, string> = {
  'permission-denied':
    'The microphone is blocked. Allow it for NotesGraph to dictate.',
  unavailable: "This device can't turn speech into text.",
  failed: 'Dictation stopped unexpectedly. Try again.',
};
