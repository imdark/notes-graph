import test from 'ava';
import { applyUpdate, Doc as YDoc, encodeStateAsUpdate } from 'yjs';

import {
  type DocRecord,
  DocStorageAdapter,
  type DocUpdate,
} from '../storage/doc';

/** Just enough of a doc store, in memory; its lock can be held by another writer. */
class MemoryAdapter extends DocStorageAdapter {
  snapshot: DocRecord | null = null;
  updates: DocUpdate[] = [];
  held = false;
  saved = 0;
  merged = 0;

  protected override async lockDocForUpdate(): Promise<AsyncDisposable> {
    if (this.held) throw new Error('Too many concurrent writings');
    return { [Symbol.asyncDispose]: async () => {} };
  }
  protected async getDocSnapshot() {
    return this.snapshot;
  }
  protected async setDocSnapshot(snapshot: DocRecord) {
    this.snapshot = snapshot;
    this.saved += 1;
    return true;
  }
  protected async getDocUpdates() {
    return this.updates;
  }
  protected async markUpdatesMerged(_s: string, _d: string, u: DocUpdate[]) {
    this.merged += u.length;
    this.updates = [];
    return u.length;
  }
  protected async createDocHistory() {
    return false;
  }
  async pushDocUpdates() {
    return 0;
  }
  async deleteDoc() {}
  async deleteSpace() {}
  async getSpaceDocTimestamps() {
    return null;
  }
  async listDocHistories() {
    return [];
  }
  async getDocHistory() {
    return null;
  }
  protected async lastDocHistory() {
    return null;
  }
}

function store() {
  const doc = new YDoc();
  const text = doc.getText('t');
  text.insert(0, 'hello');
  const a = new MemoryAdapter();
  a.snapshot = {
    spaceId: 'w',
    docId: 'w',
    bin: encodeStateAsUpdate(doc),
    timestamp: 1,
  };
  // An update after the snapshot, as an editor sends it.
  doc.on('update', (bin: Uint8Array) => a.updates.push({ bin, timestamp: 2 }));
  text.insert(5, ' world');
  return a;
}

const textOf = (bin: Uint8Array) => {
  const doc = new YDoc();
  applyUpdate(doc, bin);
  return doc.getText('t').toString();
};

test('a doc held by another writer is read with its updates, and nothing is saved', async t => {
  const a = store();
  a.held = true;
  const doc = await a.getDoc('w', 'w');
  t.is(textOf(doc!.bin), 'hello world');
  t.is(doc!.timestamp, 2);
  t.is(a.saved, 0);
  t.is(a.merged, 0);
  t.is(a.updates.length, 1);
  // (The writer that held it saves the merge; the next read sees it saved.)
});

test('a doc whose merge cannot be saved is still read with its updates', async t => {
  // (Here no transaction can be started, as when the database is too busy.)
  const a = store();
  const doc = await a.getDoc('w', 'w');
  t.is(textOf(doc!.bin), 'hello world');
  t.is(a.saved, 0);
  t.is(a.updates.length, 1);
});
