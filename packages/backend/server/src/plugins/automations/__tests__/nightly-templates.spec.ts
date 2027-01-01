import { webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';

import test, { type ExecutionContext } from 'ava';

import {
  LEARN_FROM_RUNS_TEMPLATE,
  NIGHTLY_TEMPLATES,
  ROUTER_AUDIT_TEMPLATE,
  TITLE_UNTITLED_NOTES_TEMPLATE,
} from '../nightly-templates';

/** Path prefixes of the server routes the templates use (notes-api, registry). */
const REAL_ROUTES = [
  '/api/notes/workspaces/ws1/',
  '/api/note-edits/workspaces/ws1/batches',
  '/api/registry/workspaces/ws1/',
];

/**
 * Runs a template the way the runner's sandbox does: as the body of an
 * async function with `notesgraph`, `console` and the few web globals the
 * sandbox provides. `routes` answers `notesgraph.fetch` by method and path.
 */
async function run(
  code: string,
  routes: (method: string, path: string, body: unknown) => unknown
) {
  const log: string[] = [];
  const calls: { method: string; path: string; body: unknown }[] = [];
  const context = {
    console: { log: (...a: unknown[]) => log.push(a.join(' ')) },
    notesgraph: {
      url: 'https://notes.test',
      workspaceId: 'ws1',
      fetch: async (
        path: string,
        init: { method?: string; body?: unknown } = {}
      ) => {
        const method = init.method ?? 'GET';
        // Only routes the server really has: these templates once called
        // /api/workspaces/:id/docs, which the server answers with the web
        // app's HTML, and the loose fake below didn't notice.
        if (!REAL_ROUTES.some(prefix => path.startsWith(prefix))) {
          throw new Error(`no such server route: ${method} ${path}`);
        }
        calls.push({ method, path, body: init.body });
        return routes(method, path, init.body);
      },
    },
    TextEncoder,
    crypto: webcrypto,
    encodeURIComponent,
    Date,
    Map,
    Set,
    String,
    RegExp,
    Uint8Array,
  };
  const fn = runInNewContext(`(async () => {\n${code}\n})`, context);
  const output = await fn();
  return { output, log, calls };
}

const stamp = '[2026-11-06T03:00:00.000Z] ';
const transcript = (lines: string[]) => lines.map(l => stamp + l).join('\n');
const failing = (n: number) =>
  Array.from({ length: n }, () => [
    '→ Bash  {"command":"yarn vitest run packages/x","description":"Run tests"}',
    '  ✗ <tool_use_error>Exit code 127 /bin/sh: vitest: command not found</tool_use_error>',
  ]).flat();

test('the templates are offered with a cron trigger and a long timeout', t => {
  t.deepEqual(
    NIGHTLY_TEMPLATES.map(x => [x.id, x.triggers[0], x.timeoutSeconds]),
    [
      ['title-untitled-notes', { type: 'cron', expr: '0 3 * * *' }, 600],
      ['learn-from-runs', { type: 'cron', expr: '0 4 * * *' }, 600],
      ['model-router-audit', { type: 'cron', expr: '0 5 * * 1' }, 600],
    ]
  );
});

test('the router audit writes one dated note a week, and again into the same one', async t => {
  const title = `Model router audit ${new Date().toISOString().slice(0, 10)}`;
  const DOCS = '/api/notes/workspaces/ws1/docs';
  const audited = (docs: { docId: string; title: string }[], judged = 30) =>
    run(ROUTER_AUDIT_TEMPLATE, (method, path) => {
      if (path === '/api/registry/workspaces/ws1/router-audit?days=28') {
        return {
          audit: {
            runs: 40,
            judged,
            routes: [{}],
            words: [{ verdict: 'drop' }, { verdict: 'keep' }],
          },
          markdown: 'the audit',
        };
      }
      if (path.startsWith(`${DOCS}?q=`)) return { docs };
      if (method === 'POST' && path === DOCS) return { docId: 'new' };
      if (method === 'PUT' && path === `${DOCS}/today`) return { ok: true };
      throw new Error(`unexpected ${method} ${path}`);
    });
  const writes = ({ calls }: Awaited<ReturnType<typeof run>>) =>
    calls.filter(c => c.method !== 'GET');

  const lastWeek = { docId: 'old', title: 'Model router audit 2026-01-05' };
  const first = await audited([lastWeek]);
  t.deepEqual(writes(first), [
    {
      method: 'POST',
      path: DOCS,
      body: { title, markdown: 'the audit', folder: ['ai', 'proposals'] },
    },
  ]);
  t.deepEqual(first.output, { judged: 30, proposals: 2, docId: 'new' });

  const again = await audited([lastWeek, { docId: 'today', title }]);
  t.deepEqual(writes(again), [
    {
      method: 'PUT',
      path: `${DOCS}/today`,
      body: { markdown: 'the audit' },
    },
  ]);

  t.deepEqual(writes(await audited([], 0)), []);
});

const BATCHES = '/api/note-edits/workspaces/ws1/batches';

interface Proposal {
  key: string;
  edits: { kind: string; docId: string; title?: string }[];
}

/** The proposals a run sent; it must send nothing else that writes. */
function proposals(
  t: ExecutionContext,
  calls: { method: string; path: string; body: unknown }[]
) {
  const writes = calls.filter(c => c.method !== 'GET');
  t.true(writes.every(c => c.method === 'POST' && c.path === BATCHES));
  return writes.map(c => c.body as Proposal);
}

test('titling proposes titles from the body and the trash for empty notes', async t => {
  const bodies: Record<string, string> = {
    a: '# \nThe fastest drone simulator. Made for RL.\nmore',
    b: '',
    d: '---',
    c: 'A very long first sentence that keeps going on and on well past the sixty character mark',
  };
  const { output, calls, log } = await run(
    TITLE_UNTITLED_NOTES_TEMPLATE,
    (method, path, body) => {
      if (path.startsWith('/api/notes/workspaces/ws1/docs?')) {
        return {
          docs: [
            { docId: 'ws1', title: '' },
            { docId: 'titled', title: 'Has one' },
            { docId: 'a', title: '' },
            { docId: 'b', title: ' ' },
            { docId: 'c', title: '' },
            { docId: 'd', title: '' },
          ],
        };
      }
      const md = /\/docs\/([^/?]+)\/markdown$/.exec(path);
      if (md) return { markdown: bodies[md[1]] };
      if (path === BATCHES) return { batch: { id: 'b1', body }, skipped: [] };
      throw new Error(`unexpected ${method} ${path}`);
    }
  );
  const [proposal, ...others] = proposals(t, calls);
  t.is(others.length, 0);
  t.is(proposal.key, 'title-untitled-notes');
  t.deepEqual(proposal.edits, [
    { kind: 'title', docId: 'a', title: 'The fastest drone simulator' },
    { kind: 'trash', docId: 'b' },
    {
      kind: 'title',
      docId: 'c',
      title: 'A very long first sentence that keeps going on and on well…',
    },
  ]);
  t.deepEqual(output, {
    summary: '2 titles and 1 empty notes to trash proposed, of 4 untitled',
    batchId: 'b1',
    titled: [
      { docId: 'a', title: 'The fastest drone simulator' },
      {
        docId: 'c',
        title: 'A very long first sentence that keeps going on and on well…',
      },
    ],
    empty: ['b'],
    unnamed: ['d'],
  });
  t.true(log.some(line => line.includes('2 titles and 1 empty notes')));
});

test('titling also names notes whose title is the word Untitled', async t => {
  // An older server answers untitled=1 with the plain list, where a note
  // nobody titled shows as "Untitled".
  const bodies: Record<string, string> = {
    blank: 'From a blank title.',
    u1: '* Note app on Android does not currently allow sharing images\n',
    u2: '- [ ] Get a better bed cover #goal\n',
    u3: '\n\n',
    // a ticked to-do and a task line with its status keyword
    u4: '- [x] [X] Ng capture the microphone is orange\n',
    u5: '* MERGED If I open the Capture app from a cold start\n',
  };
  const { output, calls } = await run(
    TITLE_UNTITLED_NOTES_TEMPLATE,
    (method, path) => {
      if (path === '/api/notes/workspaces/ws1/docs?untitled=1&limit=1000') {
        return {
          docs: [
            { docId: 'blank', title: '' },
            { docId: 'u1', title: 'Untitled' },
            { docId: 'u2', title: ' untitled ' },
            { docId: 'u3', title: 'Untitled' },
            { docId: 'u4', title: 'Untitled' },
            { docId: 'u5', title: 'Untitled' },
            { docId: 'kept', title: 'Untitled ideas for the garden' },
          ],
        };
      }
      const md = /\/docs\/([^/?]+)\/markdown$/.exec(path);
      if (md) return { markdown: bodies[md[1]] };
      if (path === BATCHES) return { batch: { id: 'b1' }, skipped: [] };
      throw new Error(`unexpected ${method} ${path}`);
    }
  );
  t.deepEqual(output, {
    summary: '5 titles and 1 empty notes to trash proposed, of 6 untitled',
    batchId: 'b1',
    titled: [
      { docId: 'blank', title: 'From a blank title' },
      {
        docId: 'u1',
        title: 'Note app on Android does not currently allow sharing images',
      },
      { docId: 'u2', title: 'Get a better bed cover #goal' },
      { docId: 'u4', title: 'Ng capture the microphone is orange' },
      { docId: 'u5', title: 'If I open the Capture app from a cold start' },
    ],
    empty: ['u3'],
    unnamed: [],
  });
  t.false(JSON.stringify(calls).includes('kept'));
});

test('titling asks for the untitled notes, not the first 1000 by title', async t => {
  // As prod answers: the title-sorted list stores a note nobody titled as
  // "Untitled" and cuts off at 1000, so it misses them; untitled=1 lists
  // them from the app's own note list, trashed ones left out.
  const { output, calls } = await run(
    TITLE_UNTITLED_NOTES_TEMPLATE,
    (method, path) => {
      if (path === '/api/notes/workspaces/ws1/docs?untitled=1&limit=1000') {
        return { docs: [{ docId: 'bed', title: '' }] };
      }
      if (path.startsWith('/api/notes/workspaces/ws1/docs?')) {
        return {
          docs: [
            { docId: 'trashed', title: '' },
            { docId: 'bed', title: 'Untitled' },
          ],
        };
      }
      if (path.endsWith('/docs/bed/markdown')) {
        return { title: '', markdown: '- [ ] Get a better bed cover #goal\n' };
      }
      if (path === BATCHES) return { batch: { id: 'b1' }, skipped: [] };
      throw new Error(`unexpected ${method} ${path}`);
    }
  );
  t.deepEqual(
    proposals(t, calls).map(p => p.edits.map(edit => edit.docId)),
    [['bed']]
  );
  t.is(
    (output as { summary: string }).summary,
    '1 titles and 0 empty notes to trash proposed, of 1 untitled'
  );
});

test('titling leaves a titled note alone even if the server ignores untitled=1', async t => {
  // An older server answers untitled=1 with the plain list.
  const { calls } = await run(TITLE_UNTITLED_NOTES_TEMPLATE, (method, path) => {
    if (path.startsWith('/api/notes/workspaces/ws1/docs?')) {
      return { docs: [{ docId: 'titled', title: 'Has one' }] };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  t.false(calls.some(c => c.method !== 'GET'));
});

test('titling gets past the edits the user turned down before', async t => {
  const docs = Array.from({ length: 230 }, (_, i) => ({
    docId: `d${i}`,
    title: '',
  }));
  const { output, calls } = await run(
    TITLE_UNTITLED_NOTES_TEMPLATE,
    (_method, path, body) => {
      if (path.includes('/docs?')) return { docs };
      if (path.endsWith('/markdown')) return { markdown: 'Some words.' };
      if (path === BATCHES) {
        const { edits } = body as Proposal;
        t.true(edits.length <= 200);
        // d0 to d219 were turned down on earlier nights
        const skipped = edits.flatMap((edit, index) =>
          Number(edit.docId.slice(1)) < 220
            ? [{ index, reason: 'the user turned this down' }]
            : []
        );
        return {
          batch: skipped.length < edits.length ? { id: 'b1' } : null,
          skipped,
        };
      }
      throw new Error(`unexpected ${path}`);
    }
  );
  t.is(proposals(t, calls).length, 2);
  t.deepEqual(
    (output as { titled: { docId: string }[] }).titled.map(e => e.docId),
    docs.slice(220).map(doc => doc.docId)
  );
  t.is((output as { batchId: string }).batchId, 'b1');
});

test('titling proposes nothing when every edit was turned down', async t => {
  const { output, calls } = await run(
    TITLE_UNTITLED_NOTES_TEMPLATE,
    (_method, path) => {
      if (path.includes('/docs?')) return { docs: [{ docId: 'a', title: '' }] };
      if (path.endsWith('/markdown')) return { markdown: 'Some words.' };
      if (path === BATCHES) {
        return { batch: null, skipped: [{ index: 0, reason: 'turned down' }] };
      }
      throw new Error(`unexpected ${path}`);
    }
  );
  t.is(proposals(t, calls).length, 1);
  t.like(output, { batchId: null, titled: [], empty: [] });
});

test('learn finds a stuck run and writes the proposals note under ai / proposals', async t => {
  const jobs = [
    { id: 'run-a', title: 'Run A', status: 'done' },
    { id: 'run-b', title: 'Run B', status: 'done' },
    { id: 'run-c', title: 'Still going', status: 'running' },
  ];
  const logs: Record<string, string> = {
    'run-a': transcript(failing(3)),
    'run-b': transcript([
      '? asking you: Which workspace should the note go in?  (answer in NotesGraph)',
      '→ WebFetch  {"url":"https://example.com"}',
      '  ← page text',
    ]),
  };
  const { output, calls, log } = await run(
    LEARN_FROM_RUNS_TEMPLATE,
    (method, path) => {
      if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) {
        t.regex(path, /kind=agent&since=\d{4}-\d{2}-\d{2}T.*&limit=200$/);
        return { jobs };
      }
      const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
      if (one) {
        return {
          job: {
            ...jobs.find(j => j.id === one[1]),
            log: logs[one[1]] ?? '',
            questions:
              one[1] === 'run-a'
                ? [
                    {
                      kind: 'question',
                      text: 'which workspace should the note go in',
                    },
                  ]
                : [],
          },
        };
      }
      if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
        return { docs: [] };
      if (method === 'POST' && path === '/api/notes/workspaces/ws1/docs') {
        return { docId: 'note-1', folderId: 'f' };
      }
      throw new Error(`unexpected ${method} ${path}`);
    }
  );
  // The running job was skipped: only finished runs are read.
  t.deepEqual(
    calls
      .filter(c => /\/jobs\/[^/?]+\?logFrom=0$/.test(c.path))
      .map(c => c.path.split('/').pop()),
    ['run-a?logFrom=0', 'run-b?logFrom=0']
  );
  const post = calls.find(c => c.method === 'POST')!;
  const created = post.body as {
    title: string;
    markdown: string;
    folder: string[];
  };
  t.is(created.title, 'Proposed harness changes');
  t.deepEqual(created.folder, ['ai', 'proposals']);
  t.regex(created.markdown, /2 runs and 0 conversations scanned/);
  t.regex(
    created.markdown,
    /- \[ \] `F-[0-9a-f]{6}` \*\*stuck\*\*: Bash failed 3\+ times \(up to 3\) in one run/
  );
  t.regex(
    created.markdown,
    /- \[ \] `F-[0-9a-f]{6}` \*\*repeated question\*\*: Asked the user in 2 runs/
  );
  // Run B read web content, and the question finding spans it.
  t.regex(created.markdown, /repeated question[\s\S]*review closely/);
  t.regex(created.markdown, /e\.g\. `yarn vitest run packages\/x`/);
  // Confidence grows with the runs behind a finding, and each kind says
  // what to do next time.
  t.regex(
    created.markdown,
    /\*\*stuck\*\*[^\n]*(?:\n {2}- [^\n]*)*\n {2}- confidence 0\.3 \(1 run\)\n {2}- next time: after the second identical failure, stop retrying/
  );
  t.regex(
    created.markdown,
    /\*\*repeated question\*\*[^\n]*(?:\n {2}- [^\n]*)*\n {2}- confidence 0\.45 \(2 runs\)\n {2}- next time: write the answer into Agent memory/
  );
  t.notRegex(created.markdown, /repos \(/);
  t.is((output as { docId: string }).docId, 'note-1');
  t.true(
    log.some(line =>
      /2 findings; "Proposed harness changes" is up to date/.test(line)
    )
  );
});

test('learn ends a finding with the repo its runs worked in', async t => {
  const failingIn = (dir: string) =>
    transcript([
      ...[1, 2, 3].flatMap(() => [
        `→ Bash  {"command":"cd ${dir} && make lint"}`,
        '  ✗ Exit code 2 make: lint target broke',
      ]),
      `→ Read  {"file_path":"${dir}/README.md"}`,
      '  ← ok',
    ]);
  const logs: Record<string, string> = {
    // A task worktree: the repo is the name without the task suffix.
    worktree: failingIn(
      '/Users/someone/code/notes-graph-personal-12-Fix-the-thing'
    ),
    // A plain checkout on another machine.
    checkout: transcript(
      [1, 2, 3].flatMap(() => [
        '→ Bash  {"command":"pytest /home/ubuntu/code/robots_realtime/tests"}',
        '  ✗ Exit code 1 pytest: collection error',
      ])
    ),
    // No path under a code folder: nothing to say.
    nowhere: transcript(
      [1, 2, 3].flatMap(() => [
        '→ Bash  {"command":"curl https://example.com/x"}',
        '  ✗ Exit code 7 curl: could not connect',
      ])
    ),
    // Half in one repo, half in another: not clearly either.
    split: transcript(
      [1, 2, 3].flatMap(() => [
        '→ Bash  {"command":"diff /Users/someone/code/workflow/a /Users/someone/code/notes-graph/a"}',
        '  ✗ Exit code 3 diff: files differ',
      ])
    ),
  };
  const jobs = Object.keys(logs).map(id => ({
    id,
    title: id,
    status: 'done',
  }));
  const { calls } = await run(LEARN_FROM_RUNS_TEMPLATE, (method, path) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) return { jobs };
    const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
    if (one) {
      return {
        job: {
          ...jobs.find(j => j.id === one[1]),
          log: logs[one[1]],
          questions: [],
        },
      };
    }
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    if (method === 'POST' && path === '/api/notes/workspaces/ws1/docs') {
      return { docId: 'note-1', folderId: 'f' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const { markdown } = calls.find(c => c.method === 'POST')!.body as {
    markdown: string;
  };
  const item = (run: string) =>
    markdown
      .split('\n\n')
      .find(block => block.includes(`seen in: ${run}`))!
      .split('\n')[0];
  t.regex(item('worktree'), / #repo:notes-graph$/);
  t.regex(item('checkout'), / #repo:robots_realtime$/);
  t.notRegex(item('nowhere'), /#repo:/);
  t.notRegex(item('split'), /#repo:/);
});

test('learn blanks tokens and passwords in the examples it writes', async t => {
  // Assembled at runtime so this file holds no token-shaped literal.
  const ghp = 'ghp' + '_' + 'aB1cD2eF3g'.repeat(4).slice(0, 36);
  const bearer =
    'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.' + 'Qw3rTy'.repeat(3);
  const logs: Record<string, string> = {
    gh: transcript(
      [1, 2, 3].flatMap(() => [
        `→ Bash  {"command":"curl -H \\"Authorization: token ${ghp}\\" https://api.github.com/user"}`,
        '  ✗ Exit code 22 curl: (22) The requested URL returned error: 401',
      ])
    ),
    db: transcript(
      [1, 2, 3].flatMap(() => [
        '→ Bash  {"command":"psql postgres://app@db/app password=hunter2xx -c select"}',
        '  ✗ Exit code 2 psql: connection refused',
      ])
    ),
    api: transcript(
      [1, 2, 3].flatMap(() => [
        `→ Bash  {"command":"curl -H \\"Authorization: Bearer ${bearer}\\" https://notes.test/api"}`,
        '  ✗ Exit code 7 curl: could not resolve host',
      ])
    ),
  };
  const jobs = Object.keys(logs).map(id => ({ id, title: id, status: 'done' }));
  const { calls } = await run(LEARN_FROM_RUNS_TEMPLATE, (method, path) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) return { jobs };
    const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
    if (one) return { job: { id: one[1], log: logs[one[1]], questions: [] } };
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    if (method === 'POST' && path === '/api/notes/workspaces/ws1/docs') {
      return { docId: 'note-1', folderId: 'f' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const { markdown } = calls.find(c => c.method === 'POST')!.body as {
    markdown: string;
  };
  t.regex(markdown, /e\.g\. `curl -H .*<token>.* https:\/\/api\.github\.com/);
  t.false(markdown.includes('ghp_'));
  t.false(markdown.includes('hunter2xx'));
  t.false(markdown.includes(bearer.slice(0, 20)));
});

test('learn says when a finding was seen in more than one repo', async t => {
  const stuckIn = (repo: string) =>
    transcript(
      [1, 2, 3].flatMap(() => [
        `→ Bash  {"command":"cd /Users/someone/code/${repo}/app && make lint"}`,
        '  ✗ Exit code 2 make: lint target broke',
      ])
    );
  const logs: Record<string, string> = {
    one: stuckIn('notes-graph'),
    two: stuckIn('workflow'),
  };
  const jobs = Object.keys(logs).map(id => ({ id, title: id, status: 'done' }));
  const { calls } = await run(LEARN_FROM_RUNS_TEMPLATE, (method, path) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) return { jobs };
    const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
    if (one) {
      return {
        job: {
          ...jobs.find(j => j.id === one[1]),
          log: logs[one[1]],
          questions: [],
        },
      };
    }
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    if (method === 'POST' && path === '/api/notes/workspaces/ws1/docs') {
      return { docId: 'note-1', folderId: 'f' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const { markdown } = calls.find(c => c.method === 'POST')!.body as {
    markdown: string;
  };
  const block = markdown.split('\n\n').find(b => b.includes('**stuck**'))!;
  // One finding over both runs: no single repo to tag it with.
  t.regex(block, /in 2 runs/);
  t.notRegex(block.split('\n')[0], /#repo:/);
  t.regex(block, /- confidence 0\.45 \(2 runs\)/);
  t.regex(
    block,
    /- in 2 repos \(notes-graph, workflow\): a rule for every repo, not for one of them/
  );
});

test('learn keeps a ticked finding ticked on the next night and updates in place', async t => {
  let previous = '';
  const route = (method: string, path: string, body: unknown) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) {
      return { jobs: [{ id: 'run-a', title: 'Run A', status: 'done' }] };
    }
    if (path.endsWith('/jobs/run-a?logFrom=0')) {
      return {
        job: {
          id: 'run-a',
          title: 'Run A',
          status: 'done',
          log: transcript(failing(3)),
          questions: [],
        },
      };
    }
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q=')) {
      return {
        docs: previous
          ? [{ docId: 'note-1', title: 'Proposed harness changes' }]
          : [],
      };
    }
    if (path.endsWith('/docs/note-1/markdown')) return { markdown: previous };
    if (method === 'POST') {
      previous = (body as { markdown: string }).markdown;
      return { docId: 'note-1' };
    }
    if (method === 'PUT') {
      previous = (body as { markdown: string }).markdown;
      return { ok: true };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  await run(LEARN_FROM_RUNS_TEMPLATE, route);
  const id = /`(F-[0-9a-f]{6})`/.exec(previous)![1];
  // The person ticks it off in the note.
  previous = previous.replace(`- [ ] \`${id}\``, `- [x] \`${id}\``);
  const { calls } = await run(LEARN_FROM_RUNS_TEMPLATE, route);
  const put = calls.find(c => c.method === 'PUT')!;
  t.truthy(put, 'the existing note is updated, not recreated');
  t.regex(
    (put.body as { markdown: string }).markdown,
    new RegExp(`- \\[x\\] \`${id}\``)
  );
});

test('learn counts the same read three times as a reread, but not a file read in parts', async t => {
  // As the runner logs a call: JSON, cut at 160 characters.
  const read = (input: object) => {
    const json = JSON.stringify(input);
    return '→ Read  ' + (json.length <= 160 ? json : json.slice(0, 159) + '…');
  };
  const long =
    '/work/cache/checkout-cloud-91-Mobile-clicking-on-the-last-block-in-a-no/blocksuite/notesgraph/widgets/slash-menu/src/widget.ts';
  const lines = [
    ...[0, 200, 400].map(offset =>
      read({ file_path: '/src/a.ts', offset, limit: 200 })
    ),
    ...[0, 200, 400].map(offset =>
      read({ file_path: long, offset, limit: 200 })
    ),
    ...[1, 2, 3].map(() => read({ file_path: '/src/same.ts' })),
  ];
  let markdown = '';
  await run(LEARN_FROM_RUNS_TEMPLATE, (method, path, body) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) {
      return { jobs: [{ id: 'run-a', title: 'Run A', status: 'done' }] };
    }
    if (path.endsWith('/jobs/run-a?logFrom=0')) {
      return {
        job: {
          id: 'run-a',
          title: 'Run A',
          status: 'done',
          log: transcript(lines),
          questions: [],
        },
      };
    }
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    if (method === 'POST') {
      markdown = (body as { markdown: string }).markdown;
      return { docId: 'note-1' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const rereads = markdown.match(/\*\*reread\*\*: [^\n]*/g) ?? [];
  t.deepEqual(rereads, [
    '**reread**: /src/same.ts read 3 times in one run (Read), no write in between',
  ]);
});

/** A log whose lines are stamped at the given seconds. */
const timed = (lines: [seconds: number, line: string][]) =>
  lines
    .map(([s, line]) => {
      const at = new Date(Date.UTC(2026, 10, 6, 3) + s * 1000).toISOString();
      return `[${at}] ${line}`;
    })
    .join('\n');

interface LearnRun {
  log: string;
  questions?: object[];
}

/** The findings learn writes for these runs and conversations, in order. */
async function learned(
  runs: Record<string, LearnRun>,
  conversations: Record<string, string> = {}
) {
  let markdown = '';
  await run(LEARN_FROM_RUNS_TEMPLATE, (method, path, body) => {
    const jobs = Object.keys(runs).map(id => ({
      id,
      title: id,
      status: 'done',
    }));
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) return { jobs };
    const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
    if (one) return { job: { id: one[1], questions: [], ...runs[one[1]] } };
    if (path === '/api/notes/workspaces/ws1/docs?q=&limit=1000') {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      return {
        docs: Object.keys(conversations).map(id => ({
          docId: id,
          title: `${day} TASK-1 · ${id}`,
        })),
      };
    }
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    const note = /\/docs\/([^/?]+)\/markdown$/.exec(path);
    if (note) return { markdown: conversations[note[1]] };
    if (method === 'POST') {
      markdown = (body as { markdown: string }).markdown;
      return { docId: 'note-1' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  return markdown
    .split('\n\n')
    .filter(block => block.startsWith('- [ ]'))
    .map(block => ({
      summary: /\*\*.*/.exec(block)![0],
      lost: /\n {2}- time lost: (.*)/.exec(block)?.[1],
      block,
    }));
}

test('learn reports a name that does not exist, called twice', async t => {
  const once = (tool: string, input: string, error: string) =>
    transcript([`→ ${tool}  ${input}`, `  ✗ ${error}`]);
  const cases: [tool: string, name: string, errors: [string, string]][] = [
    [
      'mcp__notes__find',
      'mcp__notes__find',
      [
        '<tool_use_error>Error: No such tool available: mcp__notes__find</tool_use_error>',
        '<tool_use_error>Error: No such tool available: mcp__notes__find</tool_use_error>',
      ],
    ],
    [
      'Read',
      'lines',
      [
        '<tool_use_error>InputValidationError: An unexpected parameter `lines` was provided</tool_use_error>',
        '<tool_use_error>InputValidationError: An unexpected parameter `lines` was provided</tool_use_error>',
      ],
    ],
    // One name, two errors: grouped by the name.
    [
      'Bash',
      '--fast',
      [
        "Exit code 1 error: unknown option '--fast'",
        'Exit code 2 app: error: unrecognized arguments: --fast',
      ],
    ],
    [
      'Bash',
      'docs.fetchAll',
      [
        'Exit code 1 TypeError: docs.fetchAll is not a function',
        'Exit code 1 file:///x.mjs:3 TypeError: docs.fetchAll is not a function',
      ],
    ],
    [
      'Bash',
      'get_all',
      [
        "Exit code 1 AttributeError: 'Client' object has no attribute 'get_all'",
        "Exit code 1 AttributeError: 'Client' object has no attribute 'get_all'",
      ],
    ],
  ];
  for (const [tool, name, [first, second]] of cases) {
    const found = await learned({
      a: { log: once(tool, '{"n":1}', first) },
      b: { log: once(tool, '{"n":2}', second) },
    });
    t.deepEqual(
      found.map(f => f.summary.replace(/\\/g, '')),
      [
        `**invented api**: ${tool} was given ${name}, which does not exist, 2 times in 2 runs`,
      ]
    );
    t.regex(found[0].block, /next time: look the name up before calling it/);
  }
});

test('learn does not call a missing install, a null or a type error an invented api', async t => {
  for (const error of [
    'Exit code 127 /bin/sh: jq: command not found',
    "Exit code 1 AttributeError: 'NoneType' object has no attribute 'id'",
    "Exit code 2 typecheck FAILED src/a.ts(1,2): error TS2339: Property 'x' does not exist on type 'Y'.",
  ]) {
    const log = transcript(['→ Bash  {"command":"make"}', `  ✗ ${error}`]);
    t.deepEqual(await learned({ a: { log }, b: { log } }), []);
  }
});

test('learn reports an invented name once, not again as stuck', async t => {
  const found = await learned({
    a: {
      log: transcript(
        [1, 2, 3].flatMap(() => [
          '→ Bash  {"command":"app --fast"}',
          "  ✗ Exit code 1 error: unknown option '--fast'",
        ])
      ),
    },
  });
  t.is(found.length, 1);
  t.regex(found[0].summary, /invented api.* 3 times in one run/);
});

test('learn reports one call failing again with nothing changed in between', async t => {
  const fail = ['→ Bash  {"command":"make lint"}', '  ✗ Exit code 2 broke'];
  const between = (...lines: string[]) =>
    learned({ a: { log: transcript([...fail, ...lines, ...fail]) } });

  const [found, ...others] = await between();
  t.is(others.length, 0);
  t.regex(
    found.summary,
    /\*\*repeated failure\*\*: The same Bash call failed 2 times in one run, nothing changed in between, with: broke/
  );
  t.regex(found.block, /next time: do not send a call that just failed again/);

  // Looking changes nothing.
  t.is((await between('→ Read  {"file_path":"/a.ts"}', '  ← ok')).length, 1);
  // These could have fixed it.
  t.deepEqual(await between('→ Edit  {"file_path":"/a.ts"}', '  ← ok'), []);
  t.deepEqual(await between('→ Bash  {"command":"make fix"}', '  ← ok'), []);
  t.deepEqual(
    await between('? asking you: Is it up now?  (answer in NotesGraph)'),
    []
  );
  // Another input is another call, and a cut one may be.
  t.deepEqual(
    await between(
      '→ Edit  {"file_path":"/a.ts"}',
      '  ← ok',
      fail[0],
      fail[1]
    ).then(f => f.length),
    1
  );
  const cut = ['→ Bash  {"command":"make a long…', '  ✗ Exit code 2 broke'];
  t.deepEqual(await learned({ a: { log: transcript([...cut, ...cut]) } }), []);
});

test('learn sorts findings by the time they cost, not by runs or count', async t => {
  const quick = timed([
    [0, '→ Bash  {"command":"rg x /a"}'],
    [1, '  ✗ Exit code 2 no such directory'],
    [3, '→ Bash  {"command":"ls"}'],
    [4, '  ← ok'],
  ]);
  const found = await learned({
    q1: { log: quick },
    q2: { log: quick },
    q3: { log: quick },
    q4: { log: quick },
    slow: {
      log: timed([
        [0, '→ Bash  {"command":"make all"}'],
        [100, '  ✗ Exit code 2 build broke'],
        // to the next step: 120 s
        [120, '→ Bash  {"command":"make all"}'],
        [220, '  ✗ Exit code 2 build broke'],
        [240, '→ Bash  {"command":"make all"}'],
        [340, '  ✗ Exit code 2 build broke'],
        [360, '→ Bash  {"command":"ls"}'],
        [361, '  ← ok'],
      ]),
    },
  });
  t.deepEqual(
    found.map(f => [/\*\*(.*)\*\*/.exec(f.summary)![1], f.lost]),
    [
      ['stuck', '6 min'],
      ['recurring error', '12 s'],
    ]
  );
});

test('learn counts calls side by side once and one call for 15 minutes at most', async t => {
  const call = '→ Bash  {"command":"make"}';
  const fail = '  ✗ Exit code 2 broke';
  const parallel = await learned({
    a: {
      log: timed([
        [0, call],
        [0, call],
        [0, call],
        [60, fail],
        [60, fail],
        [60, fail],
        [120, '→ Bash  {"command":"ls"}'],
      ]),
    },
  });
  t.is(parallel[0].lost, '2 min');
  const asleep = await learned({
    a: {
      log: timed([
        [0, call],
        [10, fail],
        [10, call],
        [20, fail],
        [20, call],
        [36000, fail],
      ]),
    },
  });
  t.is(asleep[0].lost, '15 min');
});

test('learn charges only the repeats of a read and the wait for an answer', async t => {
  const read = '→ Read  {"file_path":"/src/same.ts"}';
  const reread = await learned({
    a: {
      log: timed([
        [0, read],
        [100, '  ← ok'],
        [100, read],
        [105, '  ← ok'],
        [110, read],
        [115, '  ← ok'],
        [120, '→ Bash  {"command":"ls"}'],
      ]),
    },
  });
  t.is(reread[0].lost, '20 s');
  const question = (createdAt: number, answeredAt: number | null) => [
    { kind: 'question', text: 'Which workspace is it?', createdAt, answeredAt },
  ];
  const asked = await learned({
    a: { log: '', questions: question(1000, 1090) },
    b: { log: '', questions: question(2000, null) },
  });
  t.is(asked[0].lost, '2 min in 1 of 2 runs, the rest not measured');
});

test('learn puts findings it could not time last and says so', async t => {
  const fence = '```';
  const failed = [
    `### Tool call: \`Bash\`\n\n${fence}\n{"command": "make docs"}\n\n${fence}`,
    `### Tool result\n\n${fence}\nExit code 2\ndocs broke\n${fence}`,
  ].join('\n\n');
  const conversation = Array.from({ length: 5 }, () => failed).join('\n\n');
  const found = await learned(
    {
      a: {
        log: timed([
          [0, '→ Bash  {"command":"make"}'],
          [1, '  ✗ Exit code 2 broke'],
          [2, '→ Bash  {"command":"make"}'],
          [3, '  ✗ Exit code 2 broke'],
        ]),
      },
    },
    { abcdef01: conversation, abcdef02: conversation }
  );
  t.deepEqual(
    found.map(f => [/\*\*(.*)\*\*/.exec(f.summary)![1], f.lost]),
    [
      ['repeated failure', '1 s'],
      ['stuck', 'not measured (no start and end time on record)'],
    ]
  );
});

test('learn with no runs and no note writes nothing', async t => {
  const { output, calls } = await run(LEARN_FROM_RUNS_TEMPLATE, (_m, path) => {
    if (path.startsWith('/api/registry/workspaces/ws1/jobs?'))
      return { jobs: [] };
    if (path.startsWith('/api/notes/workspaces/ws1/docs?q='))
      return { docs: [] };
    throw new Error(`unexpected ${path}`);
  });
  t.deepEqual(output, { runs: 0, conversations: 0, findings: [] });
  t.false(calls.some(c => c.method !== 'GET'));
});

test('learn reads recent Claude Code conversations wf published as notes', async t => {
  const day = (ago: number) =>
    new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
  const fence = '```';
  const call = (tool: string, input: string) =>
    `### Tool call: \`${tool}\`\n\n${fence}\n${input}\n\n${fence}\n`;
  const result = (text: string) =>
    `### Tool result\n\n${fence}\n${text}\n${fence}\n`;
  const failingCall = [
    call('Bash', '{"command": "yarn vitest run packages/x"}'),
    result(
      'Exit code 127\nnpm warn Unknown project config "shell-emulator".\n/bin/sh: vitest: command not found'
    ),
  ].join('\n');
  const conversation = [
    '# TASK-1 — abcdef12',
    '## Transcript',
    '### User',
    'run the tests',
    failingCall,
    failingCall,
    failingCall,
    call('Read', '{"file_path": "/repo/a.ts"}'),
    result('1\tconst a = 1;'),
  ].join('\n\n');
  const recent = `${day(1)} TASK-1 · abcdef12`;
  const old = `${day(30)} TASK-0 · 00000000`;
  const { output, calls } = await run(
    LEARN_FROM_RUNS_TEMPLATE,
    (method, path, body) => {
      if (path.startsWith('/api/registry/workspaces/ws1/jobs?')) {
        return { jobs: [] };
      }
      if (path === '/api/notes/workspaces/ws1/docs?q=&limit=1000') {
        return {
          docs: [
            { docId: 'conv-new', title: recent },
            { docId: 'conv-old', title: old },
            { docId: 'plain', title: 'trip to canada' },
          ],
        };
      }
      if (path.startsWith('/api/notes/workspaces/ws1/docs?q=')) {
        return { docs: [] };
      }
      if (path === '/api/notes/workspaces/ws1/docs/conv-new/markdown') {
        return { markdown: conversation };
      }
      if (method === 'POST' && path === '/api/notes/workspaces/ws1/docs') {
        return { docId: 'note-1', body };
      }
      throw new Error(`unexpected ${method} ${path}`);
    }
  );
  // only the recent conversation is read
  t.false(calls.some(c => c.path.includes('conv-old')));
  const post = calls.find(c => c.method === 'POST')!;
  const markdown = (post.body as { markdown: string }).markdown;
  t.regex(markdown, /0 runs and 1 conversations/);
  t.regex(
    markdown,
    /\*\*stuck\*\*: Bash failed 3\+ times \(up to 3\) in one run with: \\<path\\>: vitest: command not found/
  );
  t.true(markdown.includes(`seen in: ${recent}`));
  t.like(output as object, { runs: 0, conversations: 1 });
});

interface Night {
  jobs?: Record<string, unknown>[];
  logs?: Record<string, string>;
  /** Notes by title; a note's id is its title with dashes for spaces. */
  notes?: Record<string, string>;
  /** Daily notes by how many days ago they are. */
  days?: Record<number, string>;
  broken?: RegExp;
}

/** One night of learn over these runs and notes, and the note it writes. */
async function night({
  jobs = [],
  logs = {},
  notes = {},
  days = {},
  broken,
}: Night) {
  const ended = jobs.map(job => ({
    title: job.id,
    status: 'done',
    createdAt: 1_790_000_000,
    ...job,
  })) as Record<string, unknown>[];
  const idOf = (title: string) => title.replaceAll(' ', '-');
  const dayOf = (ago: number) =>
    new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
  let markdown = '';
  const result = await run(LEARN_FROM_RUNS_TEMPLATE, (method, path, body) => {
    if (broken?.test(path)) throw new Error('HTTP 500');
    const query = new URL(path, 'https://notes.test').searchParams;
    if (path.includes('/jobs?')) {
      const until = query.get('createdUntil');
      return {
        jobs: ended
          .filter(
            j => !until || (j.createdAt as number) * 1000 <= Date.parse(until)
          )
          .slice(0, Number(query.get('limit'))),
      };
    }
    const one = /\/jobs\/([^/?]+)\?logFrom=0$/.exec(path);
    if (one) {
      const job = ended.find(j => j.id === one[1]);
      return { job: { questions: [], log: logs[one[1]] ?? '', ...job } };
    }
    if (path.includes('/journal?')) {
      const ago = Object.keys(days).find(
        d => dayOf(Number(d)) === query.get('date')
      );
      return { docId: null, markdown: ago ? days[Number(ago)] : '' };
    }
    if (path.includes('/docs?')) {
      const q = query.get('q')!;
      return {
        docs: Object.keys(notes)
          .filter(title => q && title.includes(q))
          .map(title => ({ docId: idOf(title), title })),
      };
    }
    const read = /\/docs\/([^/?]+)\/markdown$/.exec(path);
    if (read) {
      const title = Object.keys(notes).find(x => idOf(x) === read[1])!;
      return { docId: read[1], title, markdown: notes[title] };
    }
    if (method === 'POST' || method === 'PUT') {
      markdown = (body as { markdown: string }).markdown;
      return { docId: 'note-1' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const [filed, known = ''] = markdown.split('\n## Already written down\n');
  return { ...result, markdown, filed, known };
}

/** `n` runs that ended with this error. */
const failedRuns = (n: number, error: string, more: object = {}) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${error.slice(0, 12).replace(/\W/g, '')}-${i}`,
    status: 'error',
    agentName: 'Coder',
    error,
    ...more,
  }));
const goodRuns = (n: number, agentName = 'Coder') =>
  Array.from({ length: n }, (_, i) => ({
    id: `${agentName}-ok-${i}`,
    agentName,
  }));

const PRESTART =
  'Prestart automation "Keep this Mac awake" timed out: No runner finished it in time';

test('learn reports runs that keep ending with the same error', async t => {
  const { filed } = await night({
    jobs: [
      ...failedRuns(3, PRESTART),
      ...goodRuns(5),
      // another agent's runs say nothing about this one's rate
      ...goodRuns(80, 'Researcher'),
    ],
  });
  t.regex(
    filed,
    /\*\*failed runs\*\*: 3 of 8 runs of one agent ended with: Prestart automation \\<q\\> timed out/
  );
  t.regex(filed, /e\.g\. `Prestart automation "Keep this Mac awake" timed out/);
  t.regex(filed, /next time: fix what stops these runs/);
});

test('learn leaves out a run failure seen twice or in under 5% of runs', async t => {
  const twice = await night({ jobs: failedRuns(2, PRESTART) });
  t.deepEqual(
    twice.calls.filter(c => c.method !== 'GET'),
    []
  );
  const rare = await night({
    jobs: [...failedRuns(3, PRESTART), ...goodRuns(58)],
  });
  t.deepEqual(
    rare.calls.filter(c => c.method !== 'GET'),
    []
  );
});

test('learn sets infrastructure failures aside before counting', async t => {
  const call = (error: string) =>
    transcript(
      [1, 2, 3].flatMap(() => [
        '→ Bash  {"command":"wf notes read x"}',
        `  ✗ ${error}`,
      ])
    );
  const { filed, log } = await night({
    jobs: [
      ...failedRuns(40, 'Credit balance is too low'),
      ...failedRuns(
        3,
        'registry unreachable at https://notes.test: Connection reset by peer'
      ),
      ...failedRuns(4, "OmniSeek isn't running for the cloud runner"),
      ...failedRuns(3, "You've hit your session limit · resets 3pm"),
      ...failedRuns(3, PRESTART),
      { id: 'throttled' },
      { id: 'overloaded' },
      { id: 'refused' },
    ],
    logs: {
      throttled: call('Could not reach NotesGraph to ask: HTTP Error 429'),
      overloaded: call('API Error: 529 overloaded_error'),
      // may be a server the run should have started: still counted
      refused: call('Exit code 7 curl: connection refused'),
    },
  });
  // The 50 set aside don't dilute the rate of the failure that is real.
  t.regex(filed, /\*\*failed runs\*\*: 3 of 3 runs/);
  t.regex(filed, /\*\*stuck\*\*: Bash failed .* curl: connection refused/);
  t.is(filed.match(/^- \[ \]/gm)!.length, 2);
  t.regex(
    filed,
    /set aside before counting: 50 failed runs \(40 no API credit, 7 a service the runner needs was down, 3 usage limit\) and 6 failed calls/
  );
  t.true(
    log.some(line => line.startsWith('Infrastructure failures set aside'))
  );
});

test('learn still counts a request the server refused', async t => {
  const refused =
    'Could not reach NotesGraph to ask: HTTP Error 400: Bad Request';
  const { filed } = await night({
    jobs: ['a', 'b', 'c'].map(id => ({ id })),
    logs: Object.fromEntries(
      ['a', 'b', 'c'].map(id => [
        id,
        transcript(['→ Bash  {"command":"ls"}', `  ✗ ${refused}`]),
      ])
    ),
  });
  t.regex(
    filed,
    /\*\*recurring error\*\*: Bash failed in 3 runs with: Could not/
  );
  t.notRegex(filed, /set aside/);
});

test('learn ranks a stuck error by every run that hit it', async t => {
  const { filed } = await night({
    jobs: ['a', 'b', 'c', 'd'].map(id => ({ id })),
    logs: {
      a: lintBroke('tsc ran out of heap'),
      b: lintBroke('tsc ran out of heap', 1),
      c: lintBroke('tsc ran out of heap', 1),
      d: lintBroke('tsc ran out of heap', 1),
    },
  });
  t.regex(
    filed,
    /\*\*stuck\*\*: Bash failed 3\+ times \(up to 3\) in one run, and at least once in 4 runs, with: tsc/
  );
  t.regex(filed, /confidence 0\.75 \(4 runs\)/);
});

const lintBroke = (words: string, times = 3) =>
  transcript(
    Array.from({ length: times }, () => [
      '→ Bash  {"command":"make lint"}',
      `  ✗ Exit code 2 ${words}`,
    ]).flat()
  );

test('learn does not file what a rule, a lesson or an open task already says', async t => {
  const { filed, known, output, log } = await night({
    jobs: ['rule', 'lesson', 'task', 'merged', 'fresh'].map(id => ({ id })),
    logs: {
      rule: lintBroke('prettier refused stale cache manifest'),
      lesson: lintBroke('gradle daemon vanished mid build'),
      task: lintBroke('xcodebuild wants signing team'),
      merged: lintBroke('docker builder pruned layers'),
      fresh: lintBroke('tsc ran out of heap'),
    },
    notes: {
      'Agent rules':
        '* When prettier says "refused: stale cache manifest", delete the cache. (L-1)\n* Keep notes short.',
      'Agent lessons': '[](/workspace/ws1/Android-builds)',
      'Android builds':
        'Applies to: android\n* If the gradle daemon vanished mid build, run it again with --no-daemon.',
    },
    days: {
      3: '- [ ] [-] xcodebuild wants a signing team on the Mac #work',
      4: '- [x] MERGED docker builder pruned layers\n- [ ] MERGED docker builder pruned layers',
      // one word in common with "tsc ran out of heap"
      5: '- [ ] Tidy the heap of papers',
    },
  });
  t.regex(known, /stale cache manifest \(in Agent rules: When prettier/);
  t.regex(known, /mid build \(in Agent lessons: Android builds: If the gradle/);
  t.regex(
    known,
    /signing team \(in an open task of \d{4}-\d\d-\d\d: xcodebuild/
  );
  t.is(known.match(/^- `F-/gm)!.length, 3);
  t.regex(filed, /docker builder pruned layers/);
  t.regex(filed, /tsc ran out of heap/);
  t.is(filed.match(/^- \[ \]/gm)!.length, 2);
  t.is((output as { findings: string[] }).findings.length, 2);
  t.true(log.some(line => line.startsWith('2 findings, 3 already written')));
});

test('learn knows a finding from a rule that quotes the start of its error', async t => {
  const under = async (rule: string) =>
    (
      await night({
        jobs: [{ id: 'a' }],
        logs: {
          a: lintBroke(
            'npm warning: unknown project config shell-emulator. This will stop working in the next major version, see npmrc for supported options'
          ),
        },
        notes: { 'Agent rules': `* ${rule}` },
      })
    ).filed.includes('**stuck**');
  t.false(
    await under('The line "npm warning: Unknown project config" is harmless.')
  );
  t.true(await under('Call it "project config" in the docs.'));
});

test('learn knows its own finding by the id put in a task', async t => {
  const runs = {
    jobs: [{ id: 'a' }],
    logs: { a: lintBroke('tsc ran out of heap') },
  };
  const first = await night(runs);
  const id = /`(F-[0-9a-f]{6})`/.exec(first.filed)![1];
  const { filed, known } = await night({
    ...runs,
    days: { 0: `- [ ] Give the compiler more memory (${id})` },
  });
  t.regex(filed, /No new repeated mistakes found/);
  t.true(known.includes(id));
});

test('learn matches an invented name whole, and an ordinary word only beside its tool', async t => {
  const wrong = (arg: string) =>
    transcript(
      [1, 2].flatMap(() => [
        '→ Read  {"file_path":"/a"}',
        `  ✗ InputValidationError: An unexpected parameter \`${arg}\` was provided`,
      ])
    );
  const filedWith = async (arg: string, rule: string) =>
    (
      await night({
        jobs: [{ id: 'a' }],
        logs: { a: wrong(arg) },
        notes: { 'Agent rules': `* ${rule}` },
      })
    ).filed.includes('**invented api**');
  t.false(await filedWith('lines', 'Read takes offset and limit, not lines.'));
  t.true(await filedWith('lines', 'Commit messages are two lines at most.'));
  t.false(await filedWith('max_lines', 'There is no max_lines anywhere.'));
  t.true(await filedWith('max_lines', 'Use max_lines_total in the config.'));
});

test('learn files findings even when the rules and daily notes cannot be read', async t => {
  const { filed, log } = await night({
    jobs: [{ id: 'a' }],
    logs: { a: lintBroke('tsc ran out of heap') },
    broken: /journal|q=Agent/,
  });
  t.regex(filed, /tsc ran out of heap/);
  t.true(log.some(line => line.startsWith('could not check Agent rules')));
});

test('learn keeps a tick when the counts change, and one from before', async t => {
  const TITLE = 'Proposed harness changes';
  const over = (times: number, previous?: string) =>
    night({
      jobs: [{ id: 'a' }],
      logs: { a: lintBroke('tsc ran out of heap', times) },
      notes: previous ? { [TITLE]: previous } : {},
    });
  const first = await over(3);
  const ticked = first.markdown.replace('- [ ] `F-', '- [x] `F-');
  const second = await over(5, ticked);
  t.regex(second.filed, /- \[x\] `F-[0-9a-f]{6}` \*\*stuck\*\*: .*up to 5/);

  // The id an older version gave it: the summary hashed, counts and all.
  const summary =
    'Bash failed 3+ times (up to 3) in one run with: tsc ran out of heap';
  const digest = await webcrypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`stuck\0${summary}`)
  );
  const old = `F-${Buffer.from(digest).toString('hex').slice(0, 6)}`;
  t.false(first.markdown.includes(old));
  const upgraded = await over(3, `- [x] \`${old}\` **stuck**: ${summary}`);
  t.regex(upgraded.filed, /- \[x\] `F-/);
});

test('learn reads every run of the 14 days and skips plain commands', async t => {
  const { output, calls } = await night({
    jobs: Array.from({ length: 450 }, (_, i) => ({
      id: `job-${i}`,
      // four runs to a second, so pages end between runs of one moment
      createdAt: 1_790_000_000 - Math.floor(i / 4),
      model: i % 3 ? 'command' : 'workflow',
    })),
  });
  t.is(calls.filter(c => c.path.includes('/jobs?')).length, 3);
  t.is((output as { runs: number }).runs, 150);
  t.is(calls.filter(c => c.path.includes('logFrom=0')).length, 150);
});
