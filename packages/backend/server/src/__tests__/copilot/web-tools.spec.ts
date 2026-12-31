import test from 'ava';

import { ToolRuntime } from '../../plugins/copilot/runtime/tool-runtime';
import {
  createWebCrawlTool,
  createWebSearchTool,
} from '../../plugins/copilot/tools';
import { resultJson } from '../../plugins/research/omniseek';

// The AI chat searches and reads the web through OmniSeek, our own service.
// The answers below have the shape OmniSeek 0.2 gives (seen 2026-12-30).

type Call = { name: string; args: Record<string, unknown> };

function stub(answer: unknown) {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      callToolJson: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
}

const run = (tool: ReturnType<typeof createWebSearchTool>, args: object) =>
  tool.execute?.(args as never, {}) as Promise<any>;

test('a search gives the chat a list of pages', async t => {
  const { client, calls } = stub({
    count: 2,
    documents: [
      {
        source: 'hackernews',
        url: 'https://news.ycombinator.com/item?id=1',
        title: 'Automerge',
        content: 'Yjs has its own gc',
        author: 'someone',
        date: '2026-12-01',
      },
      { source: 'odd', url: 'local:1', title: 'No page', content: 'x' },
    ],
  });
  t.deepEqual(await run(createWebSearchTool(client), { query: 'yjs gc' }), [
    {
      title: 'Automerge',
      url: 'https://news.ycombinator.com/item?id=1',
      content: 'Yjs has its own gc',
      publishedDate: '2026-12-01',
      author: 'someone',
    },
  ]);
  t.is(calls[0].name, 'omniseek_search');
  t.is(calls[0].args.query, 'yjs gc');
  // Naming no sources keeps OmniSeek's paid ones, Exa among them, out.
  t.false('sources' in calls[0].args);
});

test('a search that fails is an error, not an empty list', async t => {
  for (const answer of [new Error('fetch failed'), { error: 'busy' }, null]) {
    t.like(
      await run(createWebSearchTool(stub(answer).client), { query: 'q' }),
      { type: 'error', name: 'Web Search Failed' }
    );
  }
});

test('a page and a document file are both read as one page', async t => {
  const url = 'https://example.com/a';
  const page = stub({
    matched: true,
    document: { title: 'A', url, content: 'body', author: null, date: null },
  });
  t.like((await run(createWebCrawlTool(page.client), { url }))[0], {
    title: 'A',
    url,
    content: 'body',
  });
  // A text file has no title, so OmniSeek sends the name of its own temp file.
  for (const title of [null, 'omniseek-doc-x1pgqmm0.txt']) {
    const file = stub({ source: url, format: 'txt', title, text: 'words' });
    t.like((await run(createWebCrawlTool(file.client), { url }))[0], {
      title: url,
      content: 'words',
    });
  }
});

test('a page that could not be read says why', async t => {
  const url = 'https://example.com/a';
  for (const [answer, message] of [
    [{ matched: false, document: null, reason: 'walled' }, 'walled'],
    [{ source: url, error: '404 Not Found' }, '404 Not Found'],
  ] as const) {
    t.like(await run(createWebCrawlTool(stub(answer).client), { url }), {
      type: 'error',
      name: 'Web Crawl Failed',
      message,
    });
  }
});

test('a file path never reaches OmniSeek, which would open it', async t => {
  const { client, calls } = stub({ text: 'secret' });
  for (const url of [
    '/root/.omniseek/credentials/omniseek_http.json',
    'omniseek-inbox/report.pdf',
    'file:///etc/passwd.txt',
    '',
  ]) {
    t.like(await run(createWebCrawlTool(client), { url }), { type: 'error' });
  }
  t.is(calls.length, 0);
});

test('stopping the chat stops the search', async t => {
  const stop = new AbortController();
  const client = {
    callToolJson: (_name: string, _args: object, signal?: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      }),
  };
  const answer = createWebSearchTool(client).execute?.(
    { query: 'q' },
    { signal: stop.signal }
  );
  stop.abort(new Error('stopped'));
  t.like(await answer, { type: 'error', message: 'stopped' });
});

test('a long answer is parsed whole, and a failed tool throws', t => {
  const long = { text: 'x'.repeat(90_000) };
  const content = [{ type: 'text', text: JSON.stringify(long) }];
  t.deepEqual(resultJson({ content }), long);
  t.throws(
    () =>
      resultJson({ isError: true, content: [{ type: 'text', text: 'no' }] }),
    { message: 'no' }
  );
});

test('the chat has web tools only when OmniSeek is set up', async t => {
  const names = async (configured: boolean) => {
    const none = {} as any;
    const runtime = new ToolRuntime(
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      { configured } as any
    );
    return Object.keys(
      await runtime.getTools({ tools: ['webSearch'] } as any, 'gpt-4o-mini')
    );
  };
  t.deepEqual(await names(true), ['web_search', 'web_crawl']);
  t.deepEqual(await names(false), []);
});
