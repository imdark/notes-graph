import { describe, expect, test } from 'vitest';

import { docSearchLabels } from './doc-keyword-search-result';

describe('the card of a doc search or a doc list', () => {
  test('a keyword search names its query', () => {
    expect(
      docSearchLabels(
        'doc_keyword_search',
        { query: 'plan' },
        {
          total: 2,
          shown: 2,
        }
      )
    ).toEqual({
      call: 'Searching workspace documents for "plan"',
      result: 'Found 2 pages for "plan"',
    });
  });

  test('a list of untitled notes says so, with no query to show', () => {
    const labels = docSearchLabels(
      'doc_list',
      { untitled: true },
      { total: 3, shown: 3 }
    );
    expect(labels.call).toBe('Listing untitled notes');
    expect(labels.result).toBe('Found 3 untitled notes');
  });

  test('one note is singular, and a cut list says how many it shows', () => {
    expect(
      docSearchLabels('doc_list', { title: 'trip' }, { total: 1, shown: 1 })
        .result
    ).toBe('Found 1 note titled "trip"');
    expect(
      docSearchLabels('doc_list', {}, { total: 420, shown: 50 }).result
    ).toBe('Found 420 notes, showing 50');
  });
});
