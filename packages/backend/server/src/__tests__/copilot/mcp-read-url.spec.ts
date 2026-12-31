import http from 'node:http';
import type { AddressInfo } from 'node:net';

import test from 'ava';

import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

/** read_url as an agent calls it, against a stand-in for the page reader. */
test.serial('read_url asks the page reader for every URL at once', async t => {
  const asked: unknown[] = [];
  const reader = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      const { urls, maxCharacters } = JSON.parse(body);
      asked.push({ path: req.url, urls, maxCharacters });
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          results: urls.map((url: string) =>
            url.includes('gone')
              ? { url, error: `Error fetching ${url}: HTTP 404` }
              : {
                  url,
                  finalUrl: url,
                  title: 'Story',
                  markdown: 'Text',
                  characters: 4,
                  truncated: false,
                }
          ),
        })
      );
    });
  });
  await new Promise<void>(resolve => reader.listen(0, '127.0.0.1', resolve));
  const before = process.env.NOTESGRAPH_LINK_CARD_URL;
  process.env.NOTESGRAPH_LINK_CARD_URL = `http://127.0.0.1:${(reader.address() as AddressInfo).port}`;
  t.teardown(() => {
    reader.close();
    if (before === undefined) delete process.env.NOTESGRAPH_LINK_CARD_URL;
    else process.env.NOTESGRAPH_LINK_CARD_URL = before;
  });

  const can = { assert: async () => {}, can: async () => true };
  const provider = new WorkspaceMcpProvider(
    { user: () => ({ workspace: () => can }) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {
      automation: { list: async () => [] },
      registryJob: { get: async () => null },
    } as any
  );
  const server = await provider.for('user', 'ws');
  const tool = server.tools.find(item => item.name === 'read_url');
  t.truthy(tool);
  const call = (args: Record<string, unknown>) =>
    tool!.execute(args, { signal: new AbortController().signal });

  const result = await call({
    urls: ['https://a.test/', 'https://gone.test/'],
  });
  t.falsy(result.isError);
  t.deepEqual(result.content, [
    {
      type: 'text',
      text: 'Title: Story\nURL: https://a.test/\n\nText\n\n---\n\nError fetching https://gone.test/: HTTP 404',
    },
  ]);
  t.true((await call({ urls: ['https://gone.test/'] })).isError);
  t.true((await call({ urls: [] })).isError);
  t.deepEqual(asked, [
    {
      path: '/clip/read',
      urls: ['https://a.test/', 'https://gone.test/'],
      maxCharacters: 3000,
    },
    { path: '/clip/read', urls: ['https://gone.test/'], maxCharacters: 3000 },
  ]);
});
