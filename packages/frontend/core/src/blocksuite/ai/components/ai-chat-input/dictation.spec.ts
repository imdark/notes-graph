import type {
  SpeechToTextError,
  SpeechToTextHandlers,
} from '@notesgraph/core/modules/voice-tasks';
import { describe, expect, test, vi } from 'vitest';

import { ChatDictation, type ChatSpeechToText } from './dictation';

/** A message box, and a recognizer the test speaks through. */
function setup(initial = '', lang = 'en-US') {
  const box = { text: initial };
  const changes: Array<[boolean, SpeechToTextError | undefined]> = [];
  const removals: Array<string | null> = [];
  const dictation = new ChatDictation(
    {
      read: () => box.text,
      write: text => {
        box.text = text;
      },
    },
    (listening, error) => changes.push([listening, error]),
    words => removals.push(words)
  );

  let handlers: SpeechToTextHandlers | null = null;
  const stop = vi.fn(async () => {});
  const speech: ChatSpeechToText = {
    lang,
    listen: async given => {
      handlers = given;
      return { stop };
    },
  };
  const mic = () => handlers as unknown as SpeechToTextHandlers;
  /** What the input's Send does with the box: stop, then take the text. */
  const send = async () => {
    await dictation.stop();
    const value = box.text.trim();
    if (!value) return null;
    dictation.clearRemoved();
    box.text = '';
    return value;
  };
  return { box, dictation, speech, mic, stop, changes, removals, send };
}

describe('dictating into the chat box', () => {
  test('words go after what is already typed, revised as they come', async () => {
    const { box, dictation, speech, mic } = setup('Summarize this note');
    await dictation.toggle(speech);
    expect(dictation.listening).toBe(true);

    mic().onPartial('and list');
    expect(box.text).toBe('Summarize this note and list');
    mic().onPartial('and list the open');
    expect(box.text).toBe('Summarize this note and list the open');
    mic().onSegment('and list the open tasks');
    expect(box.text).toBe('Summarize this note and list the open tasks');

    mic().onPartial('by owner');
    mic().onSegment('by owner');
    expect(box.text).toBe(
      'Summarize this note and list the open tasks by owner'
    );
  });

  test('an empty box holds only what was said', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onPartial(' hello ');
    expect(box.text).toBe('hello');
  });

  test('typing while listening is kept, and later words follow it', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('send it to Dana');
    box.text = 'Send it to Dana.';
    mic().onPartial('today');
    expect(box.text).toBe('Send it to Dana. today');
    mic().onSegment('today please');
    expect(box.text).toBe('Send it to Dana. today please');
  });

  test('clearing the box while listening starts over', async () => {
    const { box, dictation, speech, mic } = setup('old');
    await dictation.toggle(speech);
    mic().onSegment('first');
    box.text = '';
    mic().onSegment('second');
    expect(box.text).toBe('second');
  });

  test('a second press stops listening and keeps the words', async () => {
    const { box, dictation, speech, mic, stop, changes } = setup();
    await dictation.toggle(speech);
    mic().onSegment('hello');
    await dictation.toggle(speech);

    expect(stop).toHaveBeenCalledTimes(1);
    expect(dictation.listening).toBe(false);
    expect(box.text).toBe('hello');
    expect(changes).toEqual([
      [true, undefined],
      [false, undefined],
    ]);
  });

  test('nothing heard after stopping reaches the box', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('hello');
    const late = mic();
    await dictation.stop();
    box.text = '';
    late.onPartial('late word');
    late.onSegment('late word');
    late.onEnd();
    expect(box.text).toBe('');
  });

  test('the recognizer ending on its own, with its error, is reported', async () => {
    const { dictation, speech, mic, changes } = setup();
    await dictation.toggle(speech);
    mic().onEnd('permission-denied');
    expect(dictation.listening).toBe(false);
    expect(changes.at(-1)).toEqual([false, 'permission-denied']);
  });

  test('a recognizer that ends before it has started is not left running', async () => {
    const { dictation, stop } = setup();
    const speech: ChatSpeechToText = {
      lang: 'en-US',
      listen: async handlers => {
        handlers.onEnd('unavailable');
        return { stop };
      },
    };
    await dictation.toggle(speech);
    expect(dictation.listening).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('stopping when not listening does nothing', async () => {
    const { dictation, changes } = setup();
    await dictation.stop();
    expect(changes).toEqual([]);
  });
});

describe('"scratch that" in the chat box', () => {
  test('scratch that removes what was just said', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('call mom');
    mic().onSegment('buy milk');
    mic().onSegment('scratch that');
    expect(box.text).toBe('call mom');
    expect(dictation.removed).toBe('buy milk');

    mic().onSegment('buy eggs scratch that and bread');
    expect(box.text).toBe('call mom and bread');
  });

  test('a command still being said waits for the words to finish', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('buy milk');
    mic().onPartial('scratch that');
    expect(box.text).toBe('buy milk scratch that');
    mic().onPartial('scratch that itch');
    expect(box.text).toBe('buy milk scratch that itch');
    mic().onSegment('scratch that itch');
    expect(box.text).toBe('buy milk scratch that itch');
  });

  test('text in the box before the mic is never removed', async () => {
    const { box, dictation, speech, mic } = setup('Summarize this note');
    await dictation.toggle(speech);
    mic().onSegment('in three bullets');
    mic().onSegment('scratch that');
    expect(box.text).toBe('Summarize this note');
    mic().onSegment('scratch that');
    expect(box.text).toBe('Summarize this note');
  });

  test('after an edit a command removes nothing', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('buy milk');
    box.text = 'buy milk now';
    mic().onSegment('scratch that');
    expect(box.text).toBe('buy milk now');
    expect(dictation.removed).toBeNull();
  });

  test('a command with nothing said yet writes nothing', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('scratch that');
    expect(box.text).toBe('');
  });

  test('Send right after a command sends neither phrase', async () => {
    const { box, dictation, speech, mic, send } = setup();
    await dictation.toggle(speech);
    mic().onSegment('Summarize this note');
    mic().onSegment('in three bullets scratch that');
    expect(await send()).toBe('Summarize this note');
    expect(box.text).toBe('');
  });

  test('Send with the command still in the live words: nothing left, nothing sent', async () => {
    const { dictation, speech, mic, send } = setup();
    await dictation.toggle(speech);
    mic().onPartial('buy milk scratch that');
    expect(await send()).toBeNull();
  });

  test('Restore puts the words back, and onRemoved follows', async () => {
    const { box, dictation, speech, mic, removals } = setup();
    await dictation.toggle(speech);
    mic().onSegment('buy milk');
    mic().onSegment('scratch that');
    mic().onSegment('buy eggs');
    expect(removals).toEqual(['buy milk']);

    dictation.restore();
    expect(box.text).toBe('buy milk buy eggs');
    expect(dictation.removed).toBeNull();
    expect(removals).toEqual(['buy milk', null]);
  });

  test('Restore after the mic stopped and the box was edited', async () => {
    const { box, dictation, speech, mic } = setup();
    await dictation.toggle(speech);
    mic().onSegment('call mom');
    mic().onSegment('buy milk');
    mic().onSegment('scratch that');
    await dictation.stop();
    box.text = 'Call mom!';
    dictation.restore();
    expect(box.text).toBe('Call mom! buy milk');
  });

  test('after Send a new session starts clean', async () => {
    const { box, dictation, speech, mic, send, removals } = setup();
    await dictation.toggle(speech);
    mic().onSegment('buy milk');
    mic().onSegment('scratch that');
    mic().onSegment('call mom');
    expect(await send()).toBe('call mom');
    expect(dictation.removed).toBeNull();
    expect(removals.at(-1)).toBeNull();

    await dictation.toggle(speech);
    mic().onSegment('scratch that');
    expect(box.text).toBe('');
    expect(dictation.removed).toBeNull();
  });

  test('in another language the words go in as said', async () => {
    const { box, dictation, speech, mic } = setup('', 'fr-FR');
    await dictation.toggle(speech);
    mic().onSegment('buy milk');
    mic().onSegment('scratch that');
    expect(box.text).toBe('buy milk scratch that');
  });
});
