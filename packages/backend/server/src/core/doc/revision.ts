import { createHash } from 'node:crypto';

import * as Y from 'yjs';

/**
 * A short name for the state a doc binary is in: a hash of its state vector
 * and delete set, so any insert or delete since makes another one. Two
 * binaries of the same state (merged in another order, compacted) get the
 * same revision, which comparing their bytes would not.
 *
 * read_document hands it out and update_document takes it back as
 * `baseRevision`, to refuse a write over changes the agent never read.
 */
export function docRevision(bin: Uint8Array): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, bin);
  return revisionOf(doc);
}

export function revisionOf(doc: Y.Doc): string {
  return createHash('sha256')
    .update(Y.encodeSnapshot(Y.snapshot(doc)))
    .digest('base64url')
    .slice(0, 16);
}
