import { expect, test } from 'vitest';

import { buildVocabulary } from '../utils/clean-dictation';
import { dictationHotwords } from '../utils/dictation-hotwords';

test('listens for the spoken commands, mid-sentence and after a pause', () => {
  const hotwords = dictationHotwords();
  expect(hotwords).toContain('undo that last line');
  expect(hotwords).toContain('Undo that last line');
  expect(hotwords).toContain('next task');
});

test("listens for the names in the user's notes", () => {
  const vocabulary = buildVocabulary(['NotesGraph ideas', 'LifeOS review']);
  expect(dictationHotwords(vocabulary)).toEqual(
    expect.arrayContaining(['NotesGraph', 'LifeOS'])
  );
});

test('leaves out short acronyms and words the model has no letters for', () => {
  const vocabulary = buildVocabulary(['PR for the TTS', 'ЗаметкиГраф']);
  expect(vocabulary.map(v => v.term)).toEqual(['PR', 'TTS', 'ЗаметкиГраф']);
  expect(dictationHotwords(vocabulary)).toEqual(dictationHotwords());
});

test('stops at a list length known to be harmless', () => {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const vocabulary = buildVocabulary(
    [...letters].flatMap(a => [...letters].map(b => `term${a}Name${b}`))
  );
  expect(vocabulary).toHaveLength(26 * 26);
  expect(dictationHotwords(vocabulary)).toHaveLength(400);
});
