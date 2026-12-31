/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { describe, expect, test, vi } from 'vitest';

import {
  matchSpecs,
  specBody,
  SpecsService,
  type SpecSummary,
  specTitle,
} from './specs';

const spec = (id: string, purpose = ''): SpecSummary => {
  const [area, name] = id.split('/');
  return { id, area, name, purpose };
};

const serviceOn = (server: unknown) => {
  const framework = new Framework();
  framework.service(SpecsService, () => new SpecsService({ server } as never));
  return framework.provider().get(SpecsService);
};

const serviceWith = (respond: (url: string) => Response) => {
  const fetch = vi.fn(async (url: string) => respond(url));
  return { service: serviceOn({ scope: { get: () => ({ fetch }) } }), fetch };
};

test('specTitle makes a title of a folder name', () => {
  expect(specTitle('virtual-views')).toBe('Virtual views');
  expect(specTitle('mcp-server')).toBe('MCP server');
  expect(specTitle('ai-chat')).toBe('AI chat');
  expect(specTitle('notes-api')).toBe('Notes API');
});

test('specBody drops the first heading only', () => {
  expect(specBody('# a Specification\n\n## Purpose\n# b\n')).toBe(
    '## Purpose\n# b\n'
  );
  expect(specBody('## Purpose\n# b')).toBe('## Purpose\n# b');
});

test('matchSpecs needs every word, in the id, title or purpose', () => {
  const specs = [
    spec('mcp/mcp-server', 'The endpoint agents call.'),
    spec('notes/journal', 'The daily page.'),
  ];
  const ids = (query: string) => matchSpecs(specs, query).map(s => s.id);
  expect(ids('  ')).toHaveLength(2);
  expect(ids('Daily')).toEqual(['notes/journal']);
  expect(ids('agents mcp')).toEqual(['mcp/mcp-server']);
  expect(ids('mcp daily')).toEqual([]);
});

describe('SpecsService', () => {
  test('reads the catalog, then one spec by its area and name', async () => {
    const catalog = { commit: 'abc', readme: null, specs: [spec('notes/a')] };
    const { service, fetch } = serviceWith(url =>
      Response.json(
        url === '/api/server/specs'
          ? catalog
          : { spec: { ...catalog.specs[0], markdown: '# a' } }
      )
    );
    await service.refresh();
    expect(service.catalog$.value).toEqual(catalog);
    expect((await service.spec(catalog.specs[0])).markdown).toBe('# a');
    expect(fetch).toHaveBeenLastCalledWith('/api/server/specs/notes/a');
  });

  test('says why a read failed and keeps what was shown', async () => {
    let body = JSON.stringify({ commit: 'abc', readme: null, specs: [] });
    const { service } = serviceWith(() => new Response(body));
    await service.refresh();
    body = '<!doctype html>';
    await service.refresh();
    expect(service.error$.value).toMatch(/older than this page/);
    expect(service.catalog$.value?.commit).toBe('abc');
  });

  test('a local workspace has no release to read', async () => {
    const service = serviceOn(undefined);
    expect(service.hasServer).toBe(false);
    await service.refresh();
    expect(service.error$.value).toMatch(/no server/);
    expect(service.catalog$.value).toBeUndefined();
  });
});
