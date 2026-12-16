import { describe, expect, test } from 'vitest';

import {
  extractTopics,
  normalizeTitle,
  titlesAreNearDuplicate,
  titleTokens,
} from './title-words';

const anyTitle = () => true;
const topicsFor = (title: string, body = '') =>
  extractTopics(title, body, anyTitle, 3);

describe('extractTopics on titles outside English letters', () => {
  test('does not cut a word at an accented letter', () => {
    // One long word: the whole title, so there is no topic to offer, and
    // never the tail after "ü" ("Bersicht").
    expect(
      topicsFor('Benachrichtigungseinstellungenverwaltungsübersicht')
    ).toEqual([]);
  });

  test('keeps accented Latin words whole', () => {
    expect(topicsFor('Café Müller Öffnungszeiten')).toEqual([
      'Café',
      'Müller',
      'Öffnungszeiten',
    ]);
  });

  test('keeps decomposed (NFD) accents inside the word', () => {
    const uebersicht = 'Übersicht'.normalize('NFD');
    expect(topicsFor(`${uebersicht} Planung`)).toEqual([uebersicht, 'Planung']);
  });

  test('reads Cyrillic words', () => {
    expect(topicsFor('Москва поездка планы')).toEqual([
      'Москва',
      'Поездка',
      'Планы',
    ]);
  });

  test('reads CJK words', () => {
    expect(topicsFor('機械学習 プロジェクト')).toEqual([
      '機械学習',
      'プロジェクト',
    ]);
  });

  test('finds capitalized names that start with an accented or Cyrillic capital', () => {
    expect(
      topicsFor('Spenden', 'Wir spenden an Ärzte Ohne Grenzen jedes Jahr.')
    ).toContain('Ärzte Ohne Grenzen');
    expect(
      topicsFor('Встреча', 'Обед и встреча с Иваном Петровым в среду.')
    ).toContain('Иваном Петровым');
  });
});

describe('titleTokens on titles outside English letters', () => {
  test('keeps accented, Cyrillic and CJK words whole', () => {
    expect(titleTokens(normalizeTitle('Übersicht Café'))).toEqual([
      'übersicht',
      'café',
    ]);
    expect(titleTokens(normalizeTitle('Поездка в Москву'))).toEqual([
      'поездка',
      'в',
      'москву',
    ]);
    expect(titleTokens(normalizeTitle('機械学習 ノート'))).toEqual([
      '機械学習',
      'ノート',
    ]);
  });

  test('English titles tokenize as before', () => {
    expect(titleTokens(normalizeTitle("Bob's VXLAN_MTU notes"))).toEqual([
      'bob',
      's',
      'vxlan',
      'mtu',
      'note',
    ]);
    expect(
      titlesAreNearDuplicate(
        titleTokens(normalizeTitle('Anelizing network')),
        titleTokens(normalizeTitle('analyzing networks'))
      )
    ).toBe(true);
    expect(topicsFor('Planning the garden hose repair')).toEqual([
      'Planning',
      'Garden',
      'Hose',
    ]);
  });

  test('matches near-duplicate Cyrillic titles', () => {
    const a = titleTokens(normalizeTitle('Поездка в Москву'));
    const b = titleTokens(normalizeTitle('Поездки в Москву'));
    expect(titlesAreNearDuplicate(a, b)).toBe(true);
  });
});
