import { describe, expect, test } from 'vitest';

import { webCrawlSites, webToolPages } from './tool-result-utils';

const PAGE = { title: 'A', url: 'https://a.com', content: 'text' };

describe('the answer of a web tool', () => {
  test('is a bare list, or a list beside notices and errors', () => {
    expect(webToolPages([PAGE])).toEqual([PAGE]);
    expect(webToolPages({ notices: ['Relaxed.'], results: [PAGE] })).toEqual([
      PAGE,
    ]);
  });

  test('has no pages when the tool failed', () => {
    expect(webToolPages(null)).toBeNull();
    expect(
      webToolPages({ type: 'error', name: 'Exa Crawl Failed', message: 'x' })
    ).toBeNull();
  });
});

test('a crawl names its site, or counts them', () => {
  expect(webCrawlSites({ urls: ['https://a.com'] })).toBe(
    'the website "https://a.com"'
  );
  expect(webCrawlSites({ urls: ['https://a.com', 'https://b.com'] })).toBe(
    '2 websites'
  );
  expect(webCrawlSites({ url: 'https://old.com' })).toBe(
    'the website "https://old.com"'
  );
});
