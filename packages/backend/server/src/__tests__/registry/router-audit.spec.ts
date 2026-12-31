import ava, { TestFn } from 'ava';

import { ConfigFactory } from '../../base';
import { Models } from '../../models';
import { createTestingApp, TestingApp } from '../utils';

/** The router audit over HTTP, on the whole app: what it answers, and to whom. */

const test = ava as TestFn<{ app: TestingApp }>;

test.before(async t => {
  t.context.app = await createTestingApp();
  t.context.app.get(ConfigFactory).override({ registry: { enabled: true } });
});

test.after.always(async t => {
  await t.context.app.close();
});

test('a member reads the audit; a stranger and a signed-out caller do not', async t => {
  const { app } = t.context;
  const owner = await app.signupV1('owner@notesgraph.com');
  const workspace = await app.get(Models).workspace.create(owner.id);
  const path = `/api/registry/workspaces/${workspace.id}/router-audit`;

  const res = await app.GET(`${path}?days=7`);
  t.is(res.status, 200);
  t.is(res.body.audit.runs, 0);
  t.is(typeof res.body.markdown, 'string');
  t.false(res.body.truncated);

  await app.logout();
  t.is((await app.GET(path)).status, 401);

  await app.signupV1('stranger@notesgraph.com');
  t.is((await app.GET(path)).status, 403);
});
