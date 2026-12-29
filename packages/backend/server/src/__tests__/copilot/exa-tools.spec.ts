import { Logger } from '@nestjs/common';
import test from 'ava';
import Exa, { ExaError } from 'exa-js';
import Sinon from 'sinon';

import type { Config } from '../../base';
import { TextStreamParser } from '../../plugins/copilot/providers/utils';
import {
  createExaCrawlTool,
  createExaSearchTool,
} from '../../plugins/copilot/tools';

const config = { copilot: { exa: { key: 'test-key' } } } as Config;
const search = createExaSearchTool(config);
const crawl = createExaCrawlTool(config);

const PAGE = {
  id: 'https://a.com',
  url: 'https://a.com',
  title: 'A',
  highlights: ['first', 'second'],
  text: 'page text',
};

let request: Sinon.SinonStub;

test.beforeEach(() => {
  request = Sinon.stub(Exa.prototype, 'request').resolves({ results: [PAGE] });
});

test.afterEach.always(() => {
  Sinon.restore();
});

const run = (
  tool: typeof search,
  args: Record<string, unknown>,
  signal?: AbortSignal
) => tool.execute!(args, { signal }) as Promise<any>;

const body = () => request.firstCall.args[2];

test.serial('a plain search asks for highlights and no filters', async t => {
  const result = await run(search, { query: 'q' });
  t.deepEqual(body(), {
    query: 'q',
    contents: { highlights: true },
    numResults: 10,
  });
  t.is(result[0].content, 'first\nsecond');
});

test.serial('a search passes its filters on', async t => {
  await run(search, {
    query: 'q',
    mode: 'MUST',
    numResults: 3,
    category: 'news',
    includeDomains: ['a.com'],
    excludeDomains: ['b.com'],
    publishedAfter: '2026-12-01',
  });
  t.deepEqual(body(), {
    query: 'q',
    contents: { highlights: true, maxAgeHours: 0 },
    numResults: 3,
    category: 'news',
    includeDomains: ['a.com'],
    excludeDomains: ['b.com'],
    startPublishedDate: '2026-12-01T00:00:00.000Z',
  });
});

test.serial('nulls, empty lists and odd counts fall back', async t => {
  await run(search, {
    query: 'q',
    mode: null,
    numResults: 1000,
    category: null,
    includeDomains: [],
    excludeDomains: null,
    publishedAfter: null,
  });
  t.deepEqual(body(), {
    query: 'q',
    contents: { highlights: true },
    numResults: 100,
  });
});

test.serial('a date that is not one is refused without a request', async t => {
  const result = await run(search, { query: 'q', publishedAfter: 'last week' });
  t.is(result.type, 'error');
  t.regex(result.message, /YYYY-MM-DD/);
  t.false(request.called);
});

test.serial('a crawl reads several pages, 3,000 characters each', async t => {
  await run(crawl, { urls: ['https://a.com', 'https://b.com'] });
  t.deepEqual(body(), {
    urls: ['https://a.com', 'https://b.com'],
    text: { maxCharacters: 3000 },
  });
});

test.serial('a crawl goes live and longer only when asked', async t => {
  await run(crawl, {
    urls: 'https://a.com',
    maxCharacters: 9000,
    livecrawl: true,
  });
  t.deepEqual(body(), {
    urls: ['https://a.com'],
    text: { maxCharacters: 9000 },
    maxAgeHours: 0,
  });
});

test.serial('a page cut at the limit is marked truncated', async t => {
  t.true(
    (await run(crawl, { urls: ['https://a.com'], maxCharacters: 9 }))[0]
      .truncated
  );
  t.false(
    'truncated' in
      (await run(crawl, { urls: ['https://a.com'], maxCharacters: 10 }))[0]
  );
});

test.serial('a crawl without a URL is refused', async t => {
  t.is((await run(crawl, {})).type, 'error');
  t.false(request.called);
});

test.serial('a page that failed is named beside the ones read', async t => {
  const statuses = [
    { id: 'https://a.com', status: 'success' },
    { id: 'https://b.com', status: 'error', error: { tag: 'NOT_FOUND' } },
  ];
  request.resolves({ results: [PAGE], statuses });
  const urls = ['https://a.com', 'https://b.com'];
  const some = await run(crawl, { urls });
  t.deepEqual(some.errors, ['https://b.com: NOT_FOUND']);
  t.is(some.results.length, 1);

  request.resolves({ results: [], statuses: statuses.slice(1) });
  const none = await run(crawl, { urls });
  t.is(none.type, 'error');
  t.is(none.message, 'https://b.com: NOT_FOUND');
});

test.serial('notices reach the model, warnings only the log', async t => {
  const warn = Sinon.stub(Logger.prototype, 'warn');
  request.resolves({
    results: [PAGE],
    notices: [{ code: 'RESTRICTIONS_RELAXED', message: 'Filter relaxed.' }],
    warnings: [{ code: 'IGNORED_FIELD', path: '/x', message: 'No effect.' }],
  });
  const result = await run(search, { query: 'q' });
  t.deepEqual(result.notices, ['Filter relaxed.']);
  t.is(result.results.length, 1);
  t.false(JSON.stringify(result).includes('No effect.'));
  t.true(
    warn.calledOnceWith('Exa API warning IGNORED_FIELD at /x: No effect.')
  );
});

test('the text stream names every URL and links results beside notices', t => {
  t.is(
    new TextStreamParser().parse({
      type: 'tool-call',
      toolName: 'web_crawl_exa',
      toolCallId: '1',
      input: { urls: ['https://a.com', 'https://b.com'] },
    }),
    '\n> [!]\n> \n> Crawling the web "https://a.com, https://b.com"\n> '
  );
  t.regex(
    new TextStreamParser().parse({
      type: 'tool-result',
      toolName: 'web_search_exa',
      toolCallId: '2',
      input: { query: 'q' },
      output: { notices: ['Filter relaxed.'], results: [PAGE] },
    }),
    /\[A\]\(https:\/\/a\.com\)/
  );
});

for (const [name, tool, args] of [
  ['search', search, { query: 'q' }],
  ['crawl', crawl, { urls: ['https://a.com'] }],
] as const) {
  test.serial(`a ${name} retries 5xx after 1 s and 2 s`, async t => {
    const clock = Sinon.useFakeTimers();
    request.onCall(0).rejects(new ExaError('down', 503));
    // What exa-js throws for a gateway's HTML error page.
    request.onCall(1).rejects(new SyntaxError('Unexpected token <'));
    const result = run(tool, args);
    await clock.tickAsync(999);
    t.is(request.callCount, 1);
    await clock.tickAsync(1);
    t.is(request.callCount, 2);
    await clock.tickAsync(1999);
    t.is(request.callCount, 2);
    await clock.tickAsync(1);
    t.is((await result)[0].title, 'A');
    t.is(request.callCount, 3);
  });

  test.serial(`a ${name} gives up after two retries`, async t => {
    const clock = Sinon.useFakeTimers();
    request.rejects(new ExaError('down', 502));
    const result = run(tool, args);
    await clock.tickAsync(10_000);
    t.is((await result).message, 'down');
    t.is(request.callCount, 3);
  });

  test.serial(`a ${name} does not retry a 4xx`, async t => {
    request.rejects(new ExaError('slow down', 429));
    t.is((await run(tool, args)).message, 'slow down');
    t.is(request.callCount, 1);
  });

  test.serial(`a ${name} times out at 60 s`, async t => {
    const clock = Sinon.useFakeTimers();
    request.returns(new Promise(() => {}));
    const result = run(tool, args);
    await clock.tickAsync(60_000);
    t.regex((await result).message, /within 60 s/);
  });

  test.serial(`a ${name} stops when the chat is stopped`, async t => {
    request.returns(new Promise(() => {}));
    const chat = new AbortController();
    const result = run(tool, args, chat.signal);
    chat.abort(new Error('stopped'));
    t.is((await result).message, 'stopped');
  });
}
