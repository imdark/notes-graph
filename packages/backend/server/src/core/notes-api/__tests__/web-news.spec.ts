import test from 'ava';

import { mapAnyError } from '../../../base';
import {
  DAILY_SEARCHES,
  parseRequest,
  publishedAfter,
  searchWithRetry,
  toNewsItems,
  WebNewsController,
} from '../web-news';

/** The news a "Web search" view gets from Exa, and what is asked of Exa. */

const NOW = Date.parse('2026-12-29T15:30:00Z');
const from = new Date('2026-12-29T00:00:00Z');
const day = (iso: string) => publishedAfter(Date.parse(iso), NOW).toISOString();

test('a first run looks back a week, from the start of a day', t => {
  t.is(publishedAfter(null, NOW).toISOString(), '2026-12-22T00:00:00.000Z');
});

test('a later run starts at the day of the last one, or the day before in its morning', t => {
  t.is(day('2026-12-28T20:00:00Z'), '2026-12-28T00:00:00.000Z');
  // stories from the evening of the 27th may have been indexed since
  t.is(day('2026-12-28T06:00:00Z'), '2026-12-27T00:00:00.000Z');
});

test('no run looks back over 30 days, or starts in the future', t => {
  t.is(day('2025-01-01T00:00:00Z'), '2026-11-29T00:00:00.000Z');
  t.is(day('2027-06-01T00:00:00Z'), '2026-12-29T00:00:00.000Z');
});

test('results become stories with their own URL and matching passages', t => {
  t.deepEqual(
    toNewsItems([
      {
        title: ' Chips ',
        url: 'https://example.com/chips',
        publishedDate: '2026-12-28T00:00:00.000Z',
        image: 'https://example.com/c.png',
        highlights: ['One\n passage', 'another'],
      },
      { title: 'Bare', url: 'https://example.com/bare', publishedDate: 'soon' },
      { title: null, url: 'https://example.com/untitled' },
      { title: 'Script', url: 'javascript:alert(1)' },
    ]),
    [
      {
        title: 'Chips',
        url: 'https://example.com/chips',
        snippet: 'One passage … another',
        image: 'https://example.com/c.png',
        publishedAt: Date.parse('2026-12-28T00:00:00Z'),
      },
      { title: 'Bare', url: 'https://example.com/bare' },
    ]
  );
});

const failing = (statusCode: number, times: number) => {
  let calls = 0;
  return {
    calls: () => calls,
    search: async () => {
      calls++;
      if (calls <= times) {
        throw Object.assign(new Error(`status ${statusCode}`), { statusCode });
      }
      return { results: [{ title: 'A', url: 'https://a.test/' }] };
    },
  };
};

test('a 5xx is tried twice more, then given up on', async t => {
  const recovers = failing(503, 2);
  t.is((await searchWithRetry(recovers.search, 'q', from, [0, 0])).length, 1);
  t.is(recovers.calls(), 3);
  const down = failing(503, 9);
  await t.throwsAsync(searchWithRetry(down.search, 'q', from, [0, 0]));
  t.is(down.calls(), 3);
});

test('a refusal such as a bad key is not tried again', async t => {
  const refused = failing(401, 9);
  await t.throwsAsync(searchWithRetry(refused.search, 'q', from, [0, 0]));
  t.is(refused.calls(), 1);
});

test('a request needs a query, and a time when it has one', t => {
  t.deepEqual(parseRequest({ query: ' Rust ' }), {
    query: 'Rust',
    since: null,
  });
  t.deepEqual(parseRequest({ query: 'Rust', since: 5 }), {
    query: 'Rust',
    since: 5,
  });
  t.throws(() => parseRequest({ query: ' ' }));
  t.throws(() => parseRequest({ query: 'x'.repeat(201) }));
  t.throws(() => parseRequest({ query: 'Rust', since: 'yesterday' }));
});

function controller(key: string, cached?: unknown, count = 1) {
  return new WebNewsController(
    { copilot: { exa: { key } } } as any,
    {
      get: async () => cached,
      set: async () => true,
      increase: async () => count,
      expire: async () => true,
    } as any
  );
}
const user = { id: 'u1' } as any;

/** What the app is sent: an error of another kind loses its message to a 500. */
const reply = async (work: () => unknown) => {
  try {
    await work();
  } catch (err) {
    const { status, message } = mapAnyError(err);
    return { status, message };
  }
  throw new Error('nothing was thrown');
};

test('the app is told why a search was refused', async t => {
  t.deepEqual(await reply(() => parseRequest({ query: '' })), {
    status: 400,
    message: 'query must be 1-200 characters',
  });
  const noKey = await reply(() =>
    controller('').webSearch(user, { query: 'Rust' })
  );
  t.regex(noKey.message, /no Exa key/);
  const spent = await reply(() =>
    controller('k', undefined, DAILY_SEARCHES + 1).webSearch(user, {
      query: 'Rust',
    })
  );
  t.is(spent.status, 429);
  t.regex(spent.message, /200 web searches/);
});

test('with no Exa key it says so', async t => {
  await t.throwsAsync(controller('').webSearch(user, { query: 'Rust' }), {
    message: /no Exa key/,
  });
});

test('a search made lately is answered without asking Exa', async t => {
  const items = [{ title: 'A', url: 'https://a.test/' }];
  t.deepEqual(await controller('k', items).webSearch(user, { query: 'Rust' }), {
    items,
  });
});

test('a user over the daily count is refused', async t => {
  await t.throwsAsync(
    controller('k', undefined, DAILY_SEARCHES + 1).webSearch(user, {
      query: 'Rust',
    }),
    { message: /today's 200 web searches/ }
  );
});
