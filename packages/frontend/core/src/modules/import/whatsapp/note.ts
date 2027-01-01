import type { Store } from '@blocksuite/notesgraph/store';

import type { DocsService } from '../../doc';

export const whatsAppNoteTitle = (chatName: string) => `WhatsApp: ${chatName}`;

/** The chat's note, found by its title: an import and the sync share one. */
export function findWhatsAppNote(docsService: DocsService, title: string) {
  return docsService.list.docs$.value.find(
    record => !record.trash$.value && record.title$.value === title
  );
}

/** Open the note once it is fully loaded, and let it go after `write`. */
export async function withWhatsAppNote<T>(
  docsService: DocsService,
  docId: string,
  write: (store: Store, noteId: string) => Promise<T>
): Promise<T> {
  const { doc, release } = docsService.open(docId);
  try {
    const disposePriorityLoad = doc.addPriorityLoad(10);
    await doc.waitForSyncReady();
    disposePriorityLoad();
    const store = doc.blockSuiteDoc;
    const noteId =
      store.getModelsByFlavour('notesgraph:note')[0]?.id ??
      store.addBlock('notesgraph:note', {}, store.root?.id);
    return await write(store, noteId);
  } finally {
    release();
  }
}
