import test from 'ava';

import { linkCardUrl, readUrls } from '../read-url';

const answering = (body: unknown, status = 200) => {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status }
    );
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
};

const page = (url: string, more: object = {}) => ({
  url,
  finalUrl: url,
  title: 'A story',
  markdown: '## Part\n\nText',
  characters: 13,
  truncated: false,
  ...more,
});

test('pages come in order, a failed one as its own line', async t => {
  const { calls, fetchImpl } = answering({
    results: [
      page('https://a.test/'),
      {
        url: 'https://b.test/',
        error: 'Error fetching https://b.test/: HTTP 404',
      },
      page('https://c.test/', { title: '', characters: 9000, truncated: true }),
    ],
  });
  const urls = ['https://a.test/', 'https://b.test/', 'https://c.test/'];
  const { text, failed } = await readUrls(
    'http://linkcard:8088',
    urls,
    3000,
    undefined,
    fetchImpl
  );
  t.false(failed);
  t.is(
    text,
    [
      'Title: A story\nURL: https://a.test/\n\n## Part\n\nText',
      'Error fetching https://b.test/: HTTP 404',
      'URL: https://c.test/\n\n## Part\n\nText\n\n[Cut at 13 of 9000 characters. Pass a larger maxCharacters for more.]',
    ].join('\n\n---\n\n')
  );
  t.deepEqual(calls, [
    {
      url: 'http://linkcard:8088/clip/read',
      body: { urls, maxCharacters: 3000 },
    },
  ]);
});

test('it is an error only when no page could be read', async t => {
  const { fetchImpl } = answering({
    results: [{ url: 'x', error: 'Error fetching x: it is not a URL' }],
  });
  t.deepEqual(await readUrls('http://s', ['x'], 10, undefined, fetchImpl), {
    text: 'Error fetching x: it is not a URL',
    failed: true,
  });
});

test('a missing, older or unreachable reader is said to be so', async t => {
  const down = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  for (const fetchImpl of [
    answering({ error: 'Not found' }, 404).fetchImpl,
    answering('<!doctype html>').fetchImpl,
    down,
  ]) {
    const { text, failed } = await readUrls(
      'http://s',
      ['https://a.test/'],
      10,
      undefined,
      fetchImpl
    );
    t.true(failed);
    t.regex(text, /page reader didn't answer/);
  }
});

test.serial('linkCardUrl: the setting, the app, the dev port', t => {
  const before = process.env.NOTESGRAPH_LINK_CARD_URL;
  t.teardown(() => {
    if (before === undefined) delete process.env.NOTESGRAPH_LINK_CARD_URL;
    else process.env.NOTESGRAPH_LINK_CARD_URL = before;
  });
  delete process.env.NOTESGRAPH_LINK_CARD_URL;
  t.is(linkCardUrl('https://app.test/', false), 'https://app.test');
  t.is(linkCardUrl('http://localhost:3010', true), 'http://localhost:8088');
  t.is(linkCardUrl(undefined, false), 'http://localhost:8088');
  process.env.NOTESGRAPH_LINK_CARD_URL = 'http://linkcard:8088/';
  t.is(linkCardUrl('https://app.test', false), 'http://linkcard:8088');
});
