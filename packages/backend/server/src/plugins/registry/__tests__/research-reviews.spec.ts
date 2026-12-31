import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown, parseYDocToMarkdown } from '../../../native';
import {
  researchNoteOf,
  ResearchReviewService,
  REVIEW_AGENT_PREFIX,
  REVIEWERS,
} from '../research-reviews';

const NOTE = 'note-1';
const TITLE = 'Boats research (2026-12-28)';

const wrote = (title: string, docId = NOTE) => ({
  notes: { created: [{ docId, title }], edited: [], linked: [] },
});

/** The service over jobs and one note held in memory. */
function setup({ researchReviews = true, mayEdit = true } = {}) {
  const jobs = new Map<string, any>();
  const queued: { userId: string; deviceKey: string; body: any }[] = [];
  let note = Buffer.from(
    createDocWithMarkdown(TITLE, '## Findings\n\nBoats float.', NOTE)
  );
  const service = new ResearchReviewService(
    { registry: { researchReviews } } as any,
    {
      registryJob: {
        get: async (_ws: string, id: string) => jobs.get(id) ?? null,
        list: async (_ws: string, { parentJobId }: { parentJobId: string }) =>
          [...jobs.values()].filter(job => job.parentJobId === parentJobId),
      },
    } as any,
    {
      enqueue: async (
        workspaceId: string,
        userId: string,
        deviceKey: string,
        body: any,
        origin: any
      ) => {
        queued.push({ userId, deviceKey, body });
        const id = `job-${jobs.size}`;
        jobs.set(id, {
          ...body,
          id,
          workspaceId,
          deviceKey,
          createdBy: userId,
          parentJobId: origin.parentJobId,
          kind: 'agent',
          status: 'queued',
        });
      },
    } as any,
    {
      editDoc: async (
        _ws: string,
        _docId: string,
        edit: (binary: Buffer) => { update: Uint8Array | null }
      ) => {
        const { update } = edit(note);
        if (update) note = Buffer.from(Y.mergeUpdates([note, update]));
      },
    } as any,
    {
      user: () => ({
        workspace: () => ({ doc: () => ({ can: async () => mayEdit }) }),
      }),
    } as any,
    { link: (path: string) => `https://ng.example${path}` } as any
  );
  /** End a job, and let the service hear of it. */
  const finish = async (id: string, fields: object) => {
    const job = Object.assign(jobs.get(id) ?? {}, fields);
    jobs.set(id, job);
    await service.onJobFinished({
      workspaceId: 'ws',
      jobId: id,
      agentId: job.agentId,
      deviceKey: job.deviceKey,
      kind: job.kind,
      status: job.status,
      result: job.result ?? null,
      error: job.error ?? null,
    });
  };
  const research = (fields: object = {}) =>
    finish('research', {
      id: 'research',
      workspaceId: 'ws',
      agentId: 'agent-1',
      deviceKey: 'cloud',
      kind: 'agent',
      createdBy: 'u1',
      status: 'done',
      changes: wrote(TITLE),
      ...fields,
    });
  const reviewer = (key: string) =>
    [...jobs.values()].find(job => job.agentId === REVIEW_AGENT_PREFIX + key);
  const markdown = () => parseYDocToMarkdown(note, NOTE, false).markdown;
  return { queued, research, finish, reviewer, markdown };
}

/** The part of the note under a heading, up to the next review. */
const sectionOf = (markdown: string, heading: string) =>
  markdown.split(/^## /m).find(part => part.startsWith(heading)) ?? '';

test('a finished research note gets a read-only run per reviewer, each with its own brief', async t => {
  const { queued, research } = setup();
  await research();
  t.deepEqual(
    queued.map(({ body }) => body.agentId),
    ['sources', 'new', 'code'].map(key => REVIEW_AGENT_PREFIX + key)
  );
  for (const { userId, deviceKey, body } of queued) {
    t.is(userId, 'u1');
    t.is(deviceKey, 'cloud');
    t.is(body.docId, NOTE);
    t.is(body.access, 'read');
    t.true(body.instructions.includes(`docId "${NOTE}"`));
    const briefs = REVIEWERS.filter(r => body.instructions.includes(r.brief));
    t.is(briefs.length, 1);
  }
  t.is(new Set(queued.map(({ body }) => body.instructions)).size, 3);
});

test('hearing of the run again queues no second panel', async t => {
  const { queued, research } = setup();
  await Promise.all([research(), research()]);
  await research();
  t.is(queued.length, 3);
});

test('only a finished run that wrote a research note is reviewed', async t => {
  const none = async (fields: object, options = {}) => {
    const { queued, research } = setup(options);
    await research(fields);
    return queued.length === 0;
  };
  t.true(await none({ status: 'error' }));
  t.true(await none({ status: 'cancelled' }));
  t.true(await none({ changes: null }));
  t.true(await none({ changes: wrote('Trip planning') }));
  t.true(await none({ kind: 'automation' }));
  t.true(await none({ createdBy: null }));
  t.true(await none({}, { mayEdit: false }));
  t.true(await none({}, { researchReviews: false }));
});

test('a research note is known by its title', t => {
  t.is(researchNoteOf(wrote(TITLE)), NOTE);
  t.is(researchNoteOf(wrote('Research into boats')), null);
  t.is(researchNoteOf(wrote('Notes health check 2026-12-28')), null);
  t.is(researchNoteOf({ notes: { created: 'broken' } }), null);
  t.is(researchNoteOf({ notes: { created: [null, {}] } }), null);
  t.is(researchNoteOf(undefined), null);
});

test("each reviewer's findings are their own section, as written", async t => {
  const { research, finish, reviewer, markdown } = setup();
  await research();
  await Promise.all([
    finish(reviewer('code').id, {
      status: 'done',
      result: '- **Hulls** exist in `boat.ts:12`',
    }),
    finish(reviewer('sources').id, {
      status: 'done',
      result: '- Dead source: https://example.com/x',
    }),
    finish(reviewer('new').id, { status: 'error', error: 'out of budget' }),
  ]);

  const note = markdown();
  t.true(note.includes('Boats float.'));
  const code = sectionOf(note, 'Review: already in code');
  t.true(code.includes('**Hulls** exist in `boat.ts:12`'), code);
  t.true(code.includes(`agents?job=${reviewer('code').id}`), code);
  t.false(code.includes('Dead source'));
  t.true(sectionOf(note, 'Review: sources').includes('Dead source'));
  t.true(
    sectionOf(note, 'Review: new to us').includes(
      'This review did not finish: out of budget'
    )
  );
});

test('a reviewer heard of twice adds its section once, and starts no reviewers', async t => {
  const { queued, research, finish, reviewer, markdown } = setup();
  await research();
  const { id } = reviewer('sources');
  const end = { status: 'done', result: 'Sound.', changes: wrote(TITLE) };
  await finish(id, end);
  await finish(id, end);
  t.is(markdown().split('## Review: sources').length, 2);
  t.is(queued.length, 3);
});

test('a cancelled reviewer, or one whose starter lost access, adds nothing', async t => {
  const { research, finish, reviewer, markdown } = setup();
  await research();
  await finish(reviewer('sources').id, { status: 'cancelled' });
  t.false(markdown().includes('Review:'));

  const locked = setup({ mayEdit: false });
  await locked.finish('r', {
    id: 'r',
    workspaceId: 'ws',
    agentId: `${REVIEW_AGENT_PREFIX}sources`,
    kind: 'agent',
    createdBy: 'u1',
    docId: NOTE,
    status: 'done',
    result: 'Sound.',
  });
  t.false(locked.markdown().includes('Review:'));
});
