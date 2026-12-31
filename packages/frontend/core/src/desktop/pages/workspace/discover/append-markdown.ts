import { MarkdownTransformer } from '@blocksuite/notesgraph/widgets/linked-doc';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import type { DocsService } from '@notesgraph/core/modules/doc';

/** Adds markdown after what a note already holds. */
export async function appendMarkdown(
  docsService: DocsService,
  docId: string,
  markdown: string
) {
  const { doc, release } = docsService.open(docId);
  try {
    await doc.waitForSyncReady();
    const [note] = doc.blockSuiteDoc.getBlocksByFlavour('notesgraph:note');
    if (!note) return;
    await MarkdownTransformer.importMarkdownToBlock({
      doc: doc.blockSuiteDoc,
      blockId: note.id,
      markdown,
      extensions: getStoreManager().config.init().value.get('store'),
    });
  } finally {
    release();
  }
}
