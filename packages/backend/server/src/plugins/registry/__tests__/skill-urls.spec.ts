import test from 'ava';

import { brokenSkillUrls } from '../skill-urls';

const skill = (name: string) => ({ name, url: `https://skills.test/${name}` });

/** Answers each URL's requests from its list in turn; an Error is thrown. */
async function withAnswers<T>(
  answers: Record<string, Array<number | Error>>,
  run: () => Promise<T>
): Promise<{ result: T; requests: string[] }> {
  const requests: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const name = String(url).split('/').pop()!;
    requests.push(`${init?.method} ${name}`);
    const answer = answers[name].shift()!;
    if (answer instanceof Error) throw answer;
    return new Response(null, { status: answer });
  }) as typeof fetch;
  try {
    return { result: await run(), requests };
  } finally {
    globalThis.fetch = original;
  }
}

test.serial('each dead URL is named, after one HEAD request', async t => {
  const { result, requests } = await withAnswers(
    { good: [200], gone: [404], 'gone-too': [410] },
    () => brokenSkillUrls(['good', 'gone', 'gone-too'].map(skill), [0, 0])
  );
  t.deepEqual(result, [
    'gone: 404 from https://skills.test/gone',
    'gone-too: 410 from https://skills.test/gone-too',
  ]);
  t.deepEqual(requests, ['HEAD good', 'HEAD gone', 'HEAD gone-too']);
});

test.serial('a passing failure is tried again', async t => {
  const { result } = await withAnswers(
    {
      busy: [429, 200],
      down: [503, 502, 200],
      offline: [new TypeError('fetch failed'), 200],
    },
    () => brokenSkillUrls(['busy', 'down', 'offline'].map(skill), [0, 0])
  );
  t.deepEqual(result, []);
});

test.serial('a failure that lasts is reported with its cause', async t => {
  const refused = () =>
    new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') });
  const { result, requests } = await withAnswers(
    { down: [500, 500, 500], offline: [refused(), refused(), refused()] },
    () => brokenSkillUrls(['down', 'offline'].map(skill), [0, 0])
  );
  t.deepEqual(result, [
    'down: 500 from https://skills.test/down',
    'offline: fetch failed: ECONNREFUSED from https://skills.test/offline',
  ]);
  t.is(requests.length, 6);
});
