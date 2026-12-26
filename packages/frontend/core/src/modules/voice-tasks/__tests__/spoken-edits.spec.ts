import { describe, expect, test } from 'vitest';

import { buildVocabulary, isHesitation } from '../utils/clean-dictation';
import { splitDictatedTasks } from '../utils/split-tasks';
import {
  type DictationRules,
  hear,
  heardText,
  noteDictationRules,
  previewText,
  restoreRemoved,
  spokenCommandsOn,
  type SpokenText,
  spokenText,
  startSession,
  typeText,
} from '../utils/spoken-edits';

/** Capture and the Dictate tasks sheet. */
const note = noteDictationRules('en-US', []);

/** The chat box: words after what is there, one space between. */
const chat: DictationRules = {
  lang: 'en-US',
  append: (text, words) =>
    !words.trim()
      ? text
      : text.trim()
        ? `${text.trimEnd()} ${words.trim()}`
        : words.trim(),
};

/**
 * What a surface holds after a mic session that starts on `start` and hears
 * these utterances in turn, each a pause apart.
 */
const from = (start: string, rules: DictationRules, ...utterances: string[]) =>
  utterances.reduce(
    (state: SpokenText, utterance) => hear(state, utterance, rules),
    startSession(spokenText(start))
  );

const dictate = (rules: DictationRules, ...utterances: string[]) =>
  from('', rules, ...utterances);

describe('a command after a pause (AC-1, AC-3, AC-7)', () => {
  test('removes the phrase before it and is not written', () => {
    const state = dictate(note, 'buy milk', 'scratch that');
    expect(state.text).toBe('');
    expect(state.removed?.words).toBe('buy milk');
  });

  test('only the last phrase goes', () => {
    expect(dictate(note, 'call mom', 'buy milk', 'scratch that').text).toBe(
      'call mom'
    );
  });

  test('a sentence end inside one breath starts a phrase', () => {
    expect(dictate(note, 'Call mom. Buy milk.', 'scratch that').text).toBe(
      'Call mom.'
    );
    expect(dictate(note, 'Call mom. Buy milk, scratch that').text).toBe(
      'Call mom.'
    );
  });

  test('a repeat after a pause removes one more', () => {
    expect(
      dictate(note, 'call mom', 'buy milk', 'scratch that', 'scratch that').text
    ).toBe('');
  });

  test('a removed comma is not shown or left behind', () => {
    const state = dictate(chat, 'Buy milk,', 'call mom,', 'scratch that');
    expect(state.text).toBe('Buy milk');
    expect(state.removed?.words).toBe('call mom');
  });
});

describe('one breath (AC-2)', () => {
  test('reads as if only what followed was said', () => {
    expect(dictate(note, 'buy milk scratch that buy eggs').text).toBe(
      'buy eggs'
    );
    expect(dictate(chat, 'buy milk scratch that buy eggs').text).toBe(
      'buy eggs'
    );
  });

  test('a recognizer that capitalizes gets a capital, and no stray comma or period', () => {
    expect(dictate(note, 'Buy milk, scratch that, buy eggs.').text).toBe(
      'Buy eggs'
    );
    expect(dictate(chat, 'Buy milk, scratch that, buy eggs.').text).toBe(
      'Buy eggs.'
    );
    expect(dictate(note, 'Buy milk scratch that buy eggs').text).toBe(
      'Buy eggs'
    );
  });

  test('a lowercase recognizer stays lowercase', () => {
    expect(dictate(note, 'call mom. buy milk scratch that buy eggs').text).toBe(
      'call mom. buy eggs'
    );
  });
});

describe('however the recognizer splits it (AC-4)', () => {
  const splits = [
    ['buy milk scratch that buy eggs'],
    ['buy milk', 'scratch that', 'buy eggs'],
    ['buy milk', 'scratch that buy eggs'],
    ['buy milk scratch that', 'buy eggs'],
    ['buy milk scratch', 'that buy eggs'],
    ['buy milk', 'scratch', 'that', 'buy eggs'],
    ['buy milk', 'scratch', 'that buy eggs'],
  ];
  for (const rules of [note, chat]) {
    for (const utterances of splits) {
      test(`${rules === note ? 'note' : 'chat'}: ${utterances.join(' ‖ ')}`, () => {
        expect(dictate(rules, ...utterances).text).toBe('buy eggs');
      });
    }
  }

  const forms = [
    ['scratch that'],
    ['Scratch that.'],
    ['scratch that!'],
    ['Scratch, that'],
    ['scratch', 'that'],
    ['Scratch.', 'That.'],
    ['Scratch,', 'that'],
  ];
  for (const rules of [note, chat]) {
    for (const command of forms) {
      test(`${rules === note ? 'note' : 'chat'}: buy milk ‖ ${command.join(' ‖ ')}`, () => {
        const state = dictate(rules, 'buy milk', ...command);
        expect(state.text).toBe('');
        expect(state.removed?.words).toBe('buy milk');
      });
    }
  }
});

describe('the other commands (AC-5)', () => {
  const commands = [
    'cancel that',
    'Cancel that.',
    'delete that',
    'Delete that.',
    'undo that',
    'Undo that!',
    'undo that last line',
    'Undo that last line.',
  ];
  for (const command of commands) {
    test(`buy milk ‖ ${command}`, () => {
      expect(dictate(note, 'buy milk', command).text).toBe('');
      expect(dictate(chat, 'buy milk', command).text).toBe('');
    });
  }

  test('after a sentence end in the same breath', () => {
    expect(dictate(note, 'Buy milk. Cancel that.').text).toBe('');
    expect(dictate(note, 'Call mom. Buy milk. Delete that.').text).toBe(
      'Call mom.'
    );
  });
});

describe('a repeat in the same breath counts once (AC-6)', () => {
  const said =
    'Testing new audio capture. How well does this work? Does it read as much as well as';
  for (const rules of [note, chat]) {
    test(rules === note ? 'note' : 'chat', () => {
      const state = dictate(rules, said, 'Cancel that. Undo that last line.');
      expect(state.text).toBe(
        'Testing new audio capture. How well does this work?'
      );
      expect(state.removed?.words).toBe('Does it read as much as well as');
    });
  }

  test('hesitations between them still make one run', () => {
    expect(
      dictate(chat, 'call mom', 'buy milk', 'scratch that, um, scratch that')
        .text
    ).toBe('call mom');
  });
});

describe('task lines (AC-8, EC-13)', () => {
  test('the last task goes, and the next words start a new one', () => {
    const scratched = dictate(
      note,
      'buy milk next task call mom',
      'scratch that'
    );
    expect(scratched.text).toBe('buy milk\n');
    expect(splitDictatedTasks(scratched.text)).toEqual(['Buy milk']);
    expect(hear(scratched, 'buy eggs', note).text).toBe('buy milk\nbuy eggs');
  });

  test('an empty current line goes with the task before it', () => {
    expect(dictate(note, 'buy milk next task', 'scratch that').text).toBe('');
    expect(dictate(note, 'buy milk next task scratch that').text).toBe('');
  });

  test('a command, then the next task', () => {
    const state = dictate(note, 'buy milk scratch that next task buy eggs');
    expect(state.text).toBe('buy eggs');
    expect(splitDictatedTasks(state.text)).toEqual(['Buy eggs']);
  });

  test('"next" ‖ "task" across a pause still leaves the task before it', () => {
    expect(
      dictate(note, 'buy milk next', 'task call mom', 'scratch that').text
    ).toBe('buy milk\n');
  });
});

describe('earlier and typed text is never removed (AC-9, AC-10, AC-11, EC-1, EC-2)', () => {
  test('text from before the session stays', () => {
    const once = from(
      'Summarize this note',
      chat,
      'in three bullets',
      'scratch that'
    );
    expect(once.text).toBe('Summarize this note');
    expect(hear(once, 'scratch that', chat).text).toBe('Summarize this note');
    expect(
      from('buy milk', note, 'call mom', 'scratch that', 'scratch that').text
    ).toBe('buy milk');
  });

  test('typing ends what voice can remove', () => {
    const typed = typeText(dictate(note, 'buy milk'), 'buy milk now');
    const after = hear(typed, 'scratch that', note);
    expect(after).toBe(typed);
    expect(after.text).toBe('buy milk now');
  });

  test('words dictated after typing can be removed, the typing stays', () => {
    const typed = typeText(dictate(chat, 'buy milk'), 'Buy milk now.');
    expect(hear(hear(typed, 'and eggs', chat), 'scratch that', chat).text).toBe(
      'Buy milk now.'
    );
  });

  test('a command with nothing to remove writes nothing', () => {
    const empty = startSession(spokenText());
    expect(hear(empty, 'scratch that', note)).toBe(empty);
    const typed = startSession(spokenText('Typed'));
    expect(hear(typed, 'scratch that', chat)).toBe(typed);
  });

  test('more commands than phrases: the extra ones do nothing', () => {
    const state = from(
      'Typed',
      note,
      'buy milk',
      'scratch that',
      'scratch that',
      'scratch that'
    );
    expect(state.text).toBe('Typed');
    expect(state.removed?.words).toBe('buy milk');
  });

  test('a new session starts a new floor', () => {
    const first = dictate(note, 'buy milk');
    const second = hear(startSession(first), 'scratch that', note);
    expect(second.text).toBe('buy milk');
  });
});

describe('ordinary speech stays text (AC-14, EC-5)', () => {
  const ordinary = [
    'scratch that itch',
    'scratch that off the list',
    'cancel that meeting with Dan',
    'delete that branch',
    'undo that commit',
    "I'll do that last line",
    'Can you undo that?',
    'Please delete that.',
    'We need to cancel that.',
    'I need to scratch that',
    'Don’t scratch that.',
    'scratched that',
    'scratch the',
    'undo their flashlight',
    "scratch that's it",
  ];
  for (const rules of [note, chat]) {
    const off = { ...rules, lang: 'fr-FR' };
    for (const said of ordinary) {
      test(`${rules === note ? 'note' : 'chat'}: ${said}`, () => {
        const state = hear(spokenText(), said, rules);
        expect(state.text).toBe(hear(spokenText(), said, off).text);
        expect(state.removed).toBeNull();
      });
    }
  }
});

describe('fillers around it (EC-6)', () => {
  for (const rules of [note, chat]) {
    test(rules === note ? 'note' : 'chat', () => {
      expect(dictate(rules, 'uh, scratch that, um, buy eggs').text).toBe(
        'buy eggs'
      );
      expect(
        dictate(rules, 'buy milk', 'scratch scratch that buy eggs').text
      ).toBe('buy eggs');
      const state = dictate(
        rules,
        'buy milk',
        'uh, scratch that, um, buy eggs'
      );
      expect(state.text).toBe('buy eggs');
      expect(state.removed?.words).toBe('buy milk');
    });
  }
});

describe('workspace terms (EC-7)', () => {
  const rules = noteDictationRules('en-US', buildVocabulary(['ScratchPad']));

  test('"scratch that" still acts and is never respelled', () => {
    expect(dictate(rules, 'buy milk scratch that buy eggs').text).toBe(
      'buy eggs'
    );
    expect(heardText('the scratch pad scratch that', rules)).toBe(
      'the ScratchPad scratch that'
    );
    expect(dictate(rules, 'open the scratch pad').text).toBe(
      'open the ScratchPad'
    );
  });
});

describe('the live words (AC-12, EC-4, EC-9)', () => {
  test('a command still being said waits until the words are finished', () => {
    const state = dictate(note, 'buy milk');
    expect(previewText(state, 'scratch that', note)).toBe(
      'buy milk scratch that'
    );
    expect(previewText(state, 'scratch that', note, { final: true })).toBe('');
    expect(previewText(state, 'scratch that.', chat)).toBe('');
    expect(previewText(dictate(note), 'buy milk scratch that buy', note)).toBe(
      'buy'
    );
  });

  test('a half-heard command is kept as text', () => {
    const state = dictate(note);
    expect(previewText(state, 'buy milk scratch', note)).toBe(
      'buy milk scratch'
    );
    expect(previewText(state, 'buy milk scratch', note, { final: true })).toBe(
      'buy milk scratch'
    );
  });

  test('previewing keeps nothing', () => {
    const state = dictate(note, 'buy milk');
    previewText(state, 'scratch that', note, { final: true });
    expect(state.text).toBe('buy milk');
    expect(previewText(state, '', note)).toBe('buy milk');
  });

  test('a command removes only what was said before it', () => {
    expect(
      dictate(note, 'buy milk', 'scratch that buy eggs', 'and bread').text
    ).toBe('buy eggs and bread');
  });

  test('the live line shows the command as said', () => {
    expect(heardText('uh buy milk scratch that', note)).toBe(
      'buy milk scratch that'
    );
    expect(heardText(' hello ', chat)).toBe(' hello ');
  });
});

describe('a long run-on (EC-3)', () => {
  test('is one phrase, removed whole and restored whole', () => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const state = dictate(note, 'Earlier.', words, 'scratch that');
    expect(state.text).toBe('Earlier');
    expect(state.removed?.words).toBe(words);
    expect(restoreRemoved(state).text).toBe(`Earlier ${words}`);
  });
});

describe('other languages (EC-15)', () => {
  test('commands act only for English', () => {
    expect(spokenCommandsOn('en')).toBe(true);
    expect(spokenCommandsOn('en-US')).toBe(true);
    expect(spokenCommandsOn('EN-gb')).toBe(true);
    expect(spokenCommandsOn('fr-FR')).toBe(false);
    expect(spokenCommandsOn('eng')).toBe(false);
  });

  test('the words go in as said', () => {
    const french = noteDictationRules('fr-FR', []);
    expect(dictate(french, 'buy milk scratch that buy eggs').text).toBe(
      'buy milk scratch that buy eggs'
    );
    expect(dictate(french, 'buy milk', 'scratch that').text).toBe(
      'buy milk scratch that'
    );
  });
});

describe('Restore (AC-15)', () => {
  test('puts the words back where they were', () => {
    const restored = restoreRemoved(
      dictate(note, 'call mom', 'buy milk', 'scratch that')
    );
    expect(restored.text).toBe('call mom buy milk');
    expect(restored.removed).toBeNull();
  });

  test('anything dictated since stays in place', () => {
    const state = dictate(note, 'buy milk', 'scratch that', 'buy eggs');
    expect(restoreRemoved(state).text).toBe('buy milk buy eggs');
  });

  test('a removed task line comes back as its own line', () => {
    const state = dictate(
      note,
      'buy milk next task call mom',
      'scratch that',
      'buy eggs'
    );
    const restored = restoreRemoved(state);
    expect(restored.text).toBe('buy milk\ncall mom\nbuy eggs');
    expect(hear(restored, 'scratch that', note).text).toBe(
      'buy milk\ncall mom\n'
    );
  });

  test('after typing in front of them, they go at the end', () => {
    const state = typeText(
      dictate(note, 'call mom', 'buy milk', 'scratch that'),
      'Call mom!'
    );
    expect(restoreRemoved(state).text).toBe('Call mom! buy milk');
  });

  test('restored words can be removed by voice again', () => {
    const restored = restoreRemoved(
      dictate(note, 'call mom', 'buy milk', 'scratch that')
    );
    expect(hear(restored, 'scratch that', note).text).toBe('call mom');
  });

  test('a second removal replaces what Restore brings back', () => {
    const state = dictate(
      note,
      'call mom',
      'buy milk',
      'scratch that',
      'scratch that'
    );
    expect(state.removed?.words).toBe('call mom');
    expect(restoreRemoved(state).text).toBe('call mom');
  });

  test('the removed words survive typing and a new session', () => {
    const state = startSession(
      typeText(dictate(note, 'buy milk', 'scratch that'), 'typed')
    );
    expect(state.removed?.words).toBe('buy milk');
  });

  test('nothing removed, nothing to restore', () => {
    const state = dictate(note, 'buy milk');
    expect(restoreRemoved(state)).toBe(state);
  });
});

describe('state helpers', () => {
  test('return the same object when nothing changes', () => {
    const state = dictate(note, 'buy milk');
    expect(typeText(state, 'buy milk')).toBe(state);
    expect(hear(state, '  ', note)).toBe(state);
    const fresh = spokenText('typed');
    expect(startSession(fresh)).toBe(fresh);
  });

  test('isHesitation', () => {
    for (const word of ['uh', 'Um', 'umm', 'hmm', 'mhm', 'erm', 'ah']) {
      expect(isHesitation(word)).toBe(true);
    }
    for (const word of ['umbrella', 'her', 'the', 'a', 'scratch']) {
      expect(isHesitation(word)).toBe(false);
    }
  });
});
