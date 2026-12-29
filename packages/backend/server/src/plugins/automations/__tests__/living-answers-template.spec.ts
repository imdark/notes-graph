import { runInNewContext } from 'node:vm';

import test from 'ava';

import { AUTOMATION_TEMPLATES } from '../hooks';
import { LIVING_ANSWERS_TEMPLATE } from '../living-answers-template';
import { parseTriggers } from '../triggers';

const API = '/api/notes/workspaces/ws1/living-answers';

/** Runs the template as the sandbox does; `refresh` answers for each note. */
async function run(ids: string[], refresh: (docId: string) => unknown) {
  const calls: string[] = [];
  const output = await runInNewContext(
    `(async () => {\n${LIVING_ANSWERS_TEMPLATE}\n})`,
    {
      console: { log: () => {} },
      notesgraph: {
        workspaceId: 'ws1',
        fetch: async (path: string, init: { method?: string } = {}) => {
          calls.push(`${init.method ?? 'GET'} ${path}`);
          if (path === API) {
            return {
              answers: ids.map(docId => ({
                docId,
                title: docId,
                question: '?',
              })),
            };
          }
          return refresh(path.slice(API.length + 1, -'/refresh'.length));
        },
      },
      encodeURIComponent,
      Error,
    }
  )();
  return { output, calls };
}

const result = (status: string, added = 0, retracted = 0) => ({
  status,
  added,
  replaced: 0,
  removed: 0,
  retracted,
});

test('it is offered with the other templates, on a schedule', t => {
  const template = AUTOMATION_TEMPLATES.find(a => a.id === 'living-answers')!;
  t.is(parseTriggers(template.triggers)[0].type, 'interval');
});

test('refreshes each living answer and says what changed', async t => {
  const { output, calls } = await run(['a', 'b', 'c'], id =>
    id === 'a'
      ? result('answered', 2)
      : id === 'b'
        ? result('unchanged')
        : result('unchanged', 0, 1)
  );
  t.deepEqual(calls, [
    `GET ${API}`,
    `POST ${API}/a/refresh`,
    `POST ${API}/b/refresh`,
    `POST ${API}/c/refresh`,
  ]);
  t.is(output.summary, '2 of 3 living answers changed, 1 re-read, 0 failed');
});

test('one note failing leaves the rest to be answered; all failing fails the run', async t => {
  const fail = () => {
    throw new Error('no model');
  };
  const { output } = await run(['a', 'b'], id =>
    id === 'a' ? fail() : result('answered', 1)
  );
  t.deepEqual([...output.changed], ['b']);
  t.is(output.failed.length, 1);
  await t.throwsAsync(run(['a'], fail), { message: /no model/ });
});

test('a workspace with no living answers is a quiet run', async t => {
  const { output } = await run([], () => null);
  t.is(output.summary, '0 of 0 living answers changed, 0 re-read, 0 failed');
});
