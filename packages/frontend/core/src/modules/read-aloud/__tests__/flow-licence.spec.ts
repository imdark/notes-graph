import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { flowLicence } from '../utils/flow-licence';

const licence = (name: string) =>
  readFileSync(join(__dirname, '../licenses', name), 'utf8');

test('every use restriction of the voice keeps its own line', () => {
  const shown = flowLicence(licence('supertonic-3-openrail-m.txt'));
  const restrictions = shown.slice(shown.lastIndexOf('Use Restrictions'));

  expect(
    restrictions.split('\n').flatMap(line => line.match(/^\([a-z]\)/) ?? [])
  ).toEqual([...'abcdefghijklm'].map(letter => `(${letter})`));
});

test('only line breaks change', () => {
  for (const name of ['supertonic-3-openrail-m.txt', 'openwhispr-mit.txt']) {
    const words = (text: string) => text.split(/\s+/);
    expect(words(flowLicence(licence(name)))).toEqual(words(licence(name)));
  }
});

test('a paragraph broken for a wide screen is one line', () => {
  expect(flowLicence(licence('openwhispr-mit.txt'))).toContain(
    'to permit persons to whom the Software is furnished to do so'
  );
});
