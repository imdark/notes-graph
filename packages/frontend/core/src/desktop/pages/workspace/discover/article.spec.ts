import { afterEach, describe, expect, test, vi } from 'vitest';

import { fetchArticle } from './article';

const answer = (result: unknown, ok = true) =>
  vi.fn(async () => ({ ok, json: async () => ({ results: [result] }) }));

describe('fetchArticle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('gives the markdown of a page that is an article', async () => {
    const fetch = answer({ markdown: '# A', isArticle: true });
    vi.stubGlobal('fetch', fetch);
    expect(await fetchArticle('https://e.com/a')).toBe('# A');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/clip\/read$/);
    expect(JSON.parse(init.body as string)).toEqual({
      urls: ['https://e.com/a'],
      maxCharacters: 100_000,
    });
  });

  test.each([
    ['a home page', answer({ markdown: 'links', isArticle: false })],
    ['a page that failed', answer({ error: 'Error fetching u: HTTP 403' })],
    ['a server without the reader', answer({}, false)],
    [
      'no network',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    ],
  ])('gives nothing for %s', async (_, fetch) => {
    vi.stubGlobal('fetch', fetch);
    expect(await fetchArticle('https://e.com/a')).toBeNull();
  });
});
