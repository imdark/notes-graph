import { randomUUID } from 'node:crypto';

import test from 'ava';

import { createModule } from '../../__tests__/create-module';
import { Mockers } from '../../__tests__/mocks';
import { EventBus } from '../../base';
import { Models } from '../index';

// The real EventBus, not the mock: what is under test is the context its
// listeners run in, which the mock never builds.
const module = await createModule({
  tapModule: builder => {
    builder.overrideProvider(EventBus).useClass(EventBus);
  },
});

const models = module.get(Models);
const event = module.get(EventBus);
const owner = await module.create(Mockers.User);

test.after.always(async () => {
  await module.close();
});

/**
 * Runs `upsertMeta` with a doc.updated listener that reads the database the
 * way AutomationService.dispatch does, and gives what that read came to.
 */
async function listenerReadAfterUpsert(): Promise<string> {
  const workspace = await module.create(Mockers.Workspace, { owner });
  const docId = randomUUID();
  let outcome = 'listener never ran';
  let heard!: () => void;
  const done = new Promise<void>(resolve => (heard = resolve));
  const off = event.on('doc.updated', async payload => {
    if (payload.docId !== docId) return;
    try {
      // A real listener has awaited something before its query runs.
      await new Promise(resolve => setImmediate(resolve));
      await models.automation.listWithEventTriggers(payload.workspaceId);
      outcome = 'read';
    } catch (err) {
      outcome = (err as Error).message;
    } finally {
      heard();
    }
  });
  try {
    await models.doc.upsertMeta(workspace.id, docId, { title: 'A note' });
    await done;
  } finally {
    off();
  }
  return outcome;
}

// PERSONAL-587: upsertMeta is @Transactional, and a plain emit let its
// listeners reuse the transaction, so the automations dispatcher's query ran
// on it after it had committed: "Transaction already closed".
test('a doc.updated listener can read the database after upsertMeta', async t => {
  const outcome = await listenerReadAfterUpsert();
  t.is(outcome, 'read');
});
