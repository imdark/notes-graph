import type { PublicReply } from '@notesgraph/link-card/public-fetch';
import { describe, expect, test } from 'vitest';

import {
  decodeBody,
  DEFAULT_READ_CHARS,
  PageError,
  type ReadFailure,
  type ReadPage,
  readPages,
} from './read-pages';

const sentence = 'Some words that make up a sentence, and then some. ';
const article = (paragraphs: number) =>
  `<html><head><title>News</title></head><body><nav>Menu</nav><article>${`<p>${sentence.repeat(6)}</p>`.repeat(paragraphs)}</article></body></html>`;

const page = (
  body: string,
  { status = 200, type = 'text/html', url = 'https://example.com/a' } = {}
): PublicReply => ({
  status,
  ok: status < 300,
  finalUrl: url,
  headers: new Headers({ 'content-type': type }),
  body: Buffer.from(body),
});

describe('readPages', () => {
  test('one failure has its line and leaves the others', async () => {
    const pages: Record<string, () => PublicReply> = {
      'https://ok.test/': () => page(article(3)),
      'https://gone.test/': () => page('nope', { status: 404 }),
      'https://pdf.test/': () => page('%PDF', { type: 'application/pdf' }),
      'https://empty.test/': () => page('<html><body></body></html>'),
      'https://bug.test/': () => {
        throw new Error('secret detail');
      },
      'https://inside.test/': () => {
        throw new PageError('it is a private address');
      },
    };
    const results = await readPages(
      Object.keys(pages),
      {},
      { fetchPage: async url => pages[url]() }
    );
    expect(results[0]).toMatchObject({
      url: 'https://ok.test/',
      finalUrl: 'https://example.com/a',
      title: 'News',
      isArticle: true,
      truncated: false,
    });
    expect((results[0] as ReadPage).markdown).not.toContain('Menu');
    expect(results.slice(1).map(r => (r as ReadFailure).error)).toEqual([
      'Error fetching https://gone.test/: HTTP 404',
      'Error fetching https://pdf.test/: it is not a web page (application/pdf)',
      'Error fetching https://empty.test/: it has no readable text',
      'Error fetching https://bug.test/: the page could not be read',
      'Error fetching https://inside.test/: it is a private address',
    ]);
  });

  test('refuses a private address with the real fetch', async () => {
    expect(await readPages(['http://169.254.169.254/latest/'])).toEqual([
      {
        url: 'http://169.254.169.254/latest/',
        error:
          'Error fetching http://169.254.169.254/latest/: it is a private address',
      },
    ]);
  });

  test('cuts each page at maxCharacters, by default 3000', async () => {
    const deps = { fetchPage: async () => page(article(20)) };
    const [byDefault] = (await readPages(['u'], {}, deps)) as ReadPage[];
    expect(byDefault.markdown.length).toBeLessThanOrEqual(DEFAULT_READ_CHARS);
    expect(byDefault.truncated).toBe(true);
    expect(byDefault.characters).toBeGreaterThan(5000);
    const [whole] = (await readPages(
      ['u'],
      { maxCharacters: 50_000 },
      deps
    )) as ReadPage[];
    expect(whole.truncated).toBe(false);
    expect(whole.markdown).toHaveLength(whole.characters);
  });

  test("reads an aggregator link's article, or says it can't", async () => {
    const asked: string[] = [];
    const results = await readPages(
      ['https://news.google.com/x', 'https://news.google.com/y'],
      {},
      {
        resolveUrl: async url =>
          url.endsWith('x') ? 'https://paper.test/story' : null,
        fetchPage: async url => {
          asked.push(url);
          return page(article(2), { url });
        },
      }
    );
    expect(asked).toEqual(['https://paper.test/story']);
    expect(results[0]).toMatchObject({
      url: 'https://news.google.com/x',
      finalUrl: 'https://paper.test/story',
    });
    expect((results[1] as ReadFailure).error).toContain('Google News');
  });

  test('plain text and JSON come as they are', async () => {
    const [result] = await readPages(
      ['u'],
      {},
      { fetchPage: async () => page('{"a": 1}', { type: 'application/json' }) }
    );
    expect(result).toMatchObject({ markdown: '{"a": 1}', isArticle: false });
  });
});

test('decodeBody reads the charset from the header or the page', () => {
  const latin = Buffer.from('caf\u00e9', 'latin1');
  expect(decodeBody(latin, 'text/html; charset=ISO-8859-1')).toBe('café');
  expect(
    decodeBody(
      Buffer.concat([Buffer.from('<meta charset="windows-1252">'), latin]),
      'text/html'
    )
  ).toContain('café');
  expect(decodeBody(Buffer.from('café'), 'text/html')).toBe('café');
});
