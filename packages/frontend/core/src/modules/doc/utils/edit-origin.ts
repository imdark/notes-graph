import type { Transaction } from 'yjs';

/**
 * Transaction origin for writes the app makes to a doc on its own behalf
 * (bookkeeping such as the published-site manifest), as opposed to the user
 * editing it. These still sync like any other update, but they don't stamp
 * the doc's "Updated" time and don't join the editor's undo stack.
 */
export const NON_EDIT_ORIGIN = Symbol('notesgraph:non-edit');

/** Whether a transaction on a doc counts as the user editing it. */
export function isUserEdit(trx: Transaction): boolean {
  return trx.local && trx.origin !== NON_EDIT_ORIGIN;
}
