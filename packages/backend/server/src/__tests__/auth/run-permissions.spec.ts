import ava, { type TestFn } from 'ava';
import Sinon from 'sinon';
import request from 'supertest';

import { WEBSOCKET_OPTIONS } from '../../base/websocket';
import { agentRunTokenName, runTokenName } from '../../core/auth';
import { Models } from '../../models';
import { createTestingApp, type TestingApp, type TestUser } from '../utils';

const test = ava as TestFn<{
  app: TestingApp;
  models: Models;
  user: TestUser;
}>;

test.before(async t => {
  t.context.app = await createTestingApp();
  t.context.models = t.context.app.get(Models);
});

test.beforeEach(async t => {
  Sinon.restore();
  await t.context.app.initTestingDB();
  t.context.user = await t.context.app.createUser();
});

test.after.always(async t => {
  await t.context.app.close();
});

type Ctx = { app: TestingApp; models: Models; user: TestUser };

const tokenNamed = async ({ models, user }: Ctx, name: string) =>
  (await models.accessToken.create({ userId: user.id, name })).token;

/** What the guard says: its refusal, or anything a handler answered. */
async function refused(ctx: Ctx, token: string, path: string) {
  const res = await request(ctx.app.getHttpServer())
    .post(`/api/registry/workspaces/ws-1${path}`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  return res.status === 403 && res.body.message.startsWith('A run may not');
}

const gql = (ctx: Ctx, token: string, query: string) =>
  request(ctx.app.getHttpServer())
    .post('/graphql')
    .set('Authorization', `Bearer ${token}`)
    .set('x-operation-name', 'test')
    .send({ query });

test('an agent run may stop and resume itself, not another run', async t => {
  const token = await tokenNamed(t.context, agentRunTokenName('job-1'));
  for (const action of ['cancel', 'rerun', 'report']) {
    t.false(await refused(t.context, token, `/jobs/job-1/${action}`), action);
    t.true(await refused(t.context, token, `/jobs/job-2/${action}`), action);
  }
});

test('an automation run is known by the run its job carries', async t => {
  const token = await tokenNamed(t.context, runTokenName('auto-1', 'run-1'));
  const jobs: Record<string, any> = {
    mine: { kind: 'automation', payload: { runId: 'run-1' } },
    other: { kind: 'automation', payload: { runId: 'run-2' } },
    // An agent job's payload is its caller's to write.
    posing: { kind: 'agent', payload: { runId: 'run-1' } },
  };
  Sinon.stub(t.context.models.registryJob, 'get').callsFake(
    async (_ws: string, id: string) => jobs[id] ?? null
  );
  t.false(await refused(t.context, token, '/jobs/mine/cancel'));
  for (const id of ['other', 'posing', 'missing']) {
    t.true(await refused(t.context, token, `/jobs/${id}/cancel`), id);
  }
});

test('a run claims no job, so it reads no secret, and approves nothing', async t => {
  const token = await tokenNamed(t.context, agentRunTokenName('job-1'));
  for (const path of [
    '/devices/cloud/jobs/claim',
    '/jobs/job-1/allow-all',
    '/jobs/job-1/questions/q-1/answer',
  ]) {
    t.true(await refused(t.context, token, path), path);
  }
});

test("a person's own token is not limited", async t => {
  const token = await tokenNamed(t.context, 'my laptop');
  for (const path of [
    '/jobs/job-2/cancel',
    '/jobs/job-2/allow-all',
    '/devices/cloud/jobs/claim',
  ]) {
    t.false(await refused(t.context, token, path), path);
  }
});

const MINT = `mutation { generateUserAccessToken(input: { name: "x" }) { token } }`;
const SESSION = `query { currentUser { token { sessionToken } } }`;

test('a run mints no token and no session to get round this', async t => {
  const run = await tokenNamed(t.context, agentRunTokenName('job-1'));
  const own = await tokenNamed(t.context, 'my laptop');
  for (const query of [MINT, SESSION]) {
    const no = await gql(t.context, run, query);
    t.regex(no.body.errors?.[0]?.message ?? '', /^A run may not/, query);
    const yes = await gql(t.context, own, query);
    t.is(yes.body.errors, undefined, query);
  }
});

test("a person can't name a token like a run's", async t => {
  const own = await tokenNamed(t.context, 'my laptop');
  const res = await gql(
    t.context,
    own,
    MINT.replace('"x"', '"agent-run:job-1"')
  );
  t.regex(res.body.errors?.[0]?.message ?? '', /kept for the tokens of runs/);
});

test("a run's token opens no socket", async t => {
  const { canActivate } = t.context.app.get(WEBSOCKET_OPTIONS);
  const opens = async (name: string) =>
    canActivate({
      client: {
        request: {
          headers: {
            authorization: `Bearer ${await tokenNamed(t.context, name)}`,
          },
        },
      },
      handshake: { auth: {} },
    });
  t.true(await opens('my laptop'));
  t.false(await opens(agentRunTokenName('job-1')));
  t.false(await opens(runTokenName('auto-1', 'run-1')));
});

test("ending a run drops its token whoever it is for, and nobody else's", async t => {
  const run = await tokenNamed(t.context, agentRunTokenName('job-1'));
  const other = await tokenNamed(t.context, agentRunTokenName('job-2'));
  await t.context.models.accessToken.revokeAllNamed(agentRunTokenName('job-1'));
  t.is(await t.context.models.accessToken.getByToken(run), null);
  t.truthy(await t.context.models.accessToken.getByToken(other));
});
