import {
  hear,
  heardText,
  noteDictationRules,
  previewText,
  restoreRemoved,
  type SpokenText,
  spokenText,
  startSession,
  typeText,
  type VocabularyTerm,
} from '@notesgraph/core/modules/voice-tasks';
import { useCallback, useRef, useState } from 'react';

export interface SpokenTextField {
  /** The textarea's value. */
  text: string;
  /** The live line: heardText(partial). */
  heard: string;
  /** Text plus live words with commands applied (previewText): what is saved or counted. */
  content: string;
  /** removed?.words ?? null */
  removed: string | null;
  /** previewText(..., { final: true }) from the latest state; read at Add or on leaving. */
  settle(): string;
  startSession(): void;
  hearPartial(value: string): void;
  /** Also clears the live words. */
  hearSegment(value: string): void;
  endPartial(): void;
  type(value: string): void;
  restore(): void;
  /** spokenText(''), live words cleared. */
  clear(): void;
}

interface Field {
  spoken: SpokenText;
  /** The utterance in progress, as the recognizer sent it. */
  partial: string;
}

const EMPTY: Field = { spoken: spokenText(''), partial: '' };

const withSpoken = (field: Field, spoken: SpokenText): Field =>
  spoken === field.spoken ? field : { ...field, spoken };

/**
 * A text box filled by dictation and typing, for Capture and the Dictate
 * tasks sheet: what was said goes in with spoken edits ("scratch that")
 * applied, typing makes the text the user's, and what a command removed can
 * be put back.
 *
 * The latest state is kept in a ref as well, so settle() is exact right after
 * a segment arrived, before React has rendered it.
 */
export function useSpokenText(
  vocabulary: { readonly current: readonly VocabularyTerm[] },
  lang: string
): SpokenTextField {
  const [field, setField] = useState(EMPTY);
  const fieldRef = useRef(field);
  const langRef = useRef(lang);
  langRef.current = lang;

  const rules = useCallback(
    () => noteDictationRules(langRef.current, vocabulary.current),
    [vocabulary]
  );

  const update = useCallback((change: (field: Field) => Field) => {
    const next = change(fieldRef.current);
    if (next === fieldRef.current) return;
    fieldRef.current = next;
    setField(next);
  }, []);

  const settle = useCallback(() => {
    const { spoken, partial } = fieldRef.current;
    return previewText(spoken, partial, rules(), { final: true });
  }, [rules]);

  const start = useCallback(
    () => update(f => withSpoken(f, startSession(f.spoken))),
    [update]
  );

  const hearPartial = useCallback(
    (value: string) =>
      update(f => (f.partial === value ? f : { ...f, partial: value })),
    [update]
  );

  const hearSegment = useCallback(
    (value: string) =>
      update(f => {
        const spoken = hear(f.spoken, value, rules());
        return spoken === f.spoken && !f.partial ? f : { spoken, partial: '' };
      }),
    [rules, update]
  );

  const endPartial = useCallback(
    () => update(f => (f.partial ? { ...f, partial: '' } : f)),
    [update]
  );

  const type = useCallback(
    (value: string) => update(f => withSpoken(f, typeText(f.spoken, value))),
    [update]
  );

  const restore = useCallback(
    () => update(f => withSpoken(f, restoreRemoved(f.spoken))),
    [update]
  );

  const clear = useCallback(() => update(() => EMPTY), [update]);

  const current = rules();
  return {
    text: field.spoken.text,
    heard: heardText(field.partial, current),
    content: previewText(field.spoken, field.partial, current),
    removed: field.spoken.removed?.words ?? null,
    settle,
    startSession: start,
    hearPartial,
    hearSegment,
    endPartial,
    type,
    restore,
    clear,
  };
}
