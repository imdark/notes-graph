import { describe, expect, test } from 'vitest';
import {
  applyUpdate,
  Doc as YDoc,
  encodeStateAsUpdate,
  type Transaction,
} from 'yjs';

import { isUserEdit, NON_EDIT_ORIGIN } from '../utils/edit-origin';

const lastTransaction = (yDoc: YDoc, run: () => void): Transaction => {
  let trx: Transaction | undefined;
  const handler = (t: Transaction) => (trx = t);
  yDoc.on('afterTransaction', handler);
  run();
  yDoc.off('afterTransaction', handler);
  if (!trx) throw new Error('no transaction');
  return trx;
};

describe('isUserEdit', () => {
  test('a plain local transaction is a user edit', () => {
    const yDoc = new YDoc();
    const trx = lastTransaction(yDoc, () =>
      yDoc.transact(() => yDoc.getMap('m').set('k', 'v'))
    );
    expect(isUserEdit(trx)).toBe(true);
  });

  test('a transaction tagged NON_EDIT_ORIGIN is not', () => {
    const yDoc = new YDoc();
    const trx = lastTransaction(yDoc, () =>
      yDoc.transact(() => yDoc.getMap('m').set('k', 'v'), NON_EDIT_ORIGIN)
    );
    expect(isUserEdit(trx)).toBe(false);
  });

  test('an update applied from elsewhere is not', () => {
    const source = new YDoc();
    source.getMap('m').set('k', 'v');
    const target = new YDoc();
    const trx = lastTransaction(target, () =>
      applyUpdate(target, encodeStateAsUpdate(source))
    );
    expect(isUserEdit(trx)).toBe(false);
  });
});
