import { LiveData } from '@notesgraph/infra';
import { describe, expect, test, vi } from 'vitest';

const importMarkdownToBlock = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@blocksuite/notesgraph/widgets/linked-doc', () => ({
  MarkdownTransformer: { importMarkdownToBlock },
}));
vi.mock('@notesgraph/core/blocksuite/manager/store', () => ({
  getStoreManager: () => ({
    config: { init: () => ({ value: { get: () => [] } }) },
  }),
}));
// Players for clipped video have their own tests (playable-video.spec.ts).
vi.mock('../utils/playable-video', () => ({
  addPlayableVideos: async () => [],
  isPlayableMedia: () => false,
}));
vi.mock('../../doc', () => ({ DocsService: class DocsService {} }));
vi.mock('../../workspace', () => ({
  getNotesGraphWorkspaceSchema: () => ({}),
}));

import { ImportClipperService } from './import';

/** A workspace as `fillClippedDoc` uses it, opened with no notes listed. */
function openedWorkspace(docId: string) {
  const record$ = new LiveData<object | undefined>(undefined);
  let rootReady!: () => void;
  const rootDocReady = new Promise<void>(resolve => (rootReady = resolve));
  const note = { id: 'note', model: { children: [] } };
  const docsService = {
    list: {
      // The name is DocRecordList's.
      // eslint-disable-next-line rxjs/finnish
      doc$(id: string) {
        return id === docId ? record$ : new LiveData(undefined);
      },
    },
    open: vi.fn(() => {
      if (!record$.value) throw new Error('Doc record not found');
      return {
        release: vi.fn(),
        doc: {
          waitForSyncReady: async () => {},
          blockSuiteDoc: {
            getBlocksByFlavour: () => [note],
            transact: (fn: () => void) => fn(),
            deleteBlock: vi.fn(),
          },
        },
      };
    }),
    changeDocTitle: vi.fn(async () => {}),
  };
  const dispose = vi.fn();
  const workspacesService = {
    open: () => ({
      dispose,
      workspace: {
        id: 'ws',
        scope: { get: () => docsService },
        engine: {
          doc: {
            waitForDocReady: () => rootDocReady,
            addPriority: vi.fn(),
            waitForSynced: async () => {},
          },
        },
      },
    }),
  };
  return {
    // A Service is built by the framework; the method needs only this field.
    service: Object.assign(Object.create(ImportClipperService.prototype), {
      workspacesService,
    }) as ImportClipperService,
    docsService,
    dispose,
    /** The root doc loads and the note shows up in the list. */
    load: () => {
      rootReady();
      record$.value = {};
    },
  };
}

const clip = {
  title: 'A video',
  contentMarkdown: '# A video',
  contentHtml: '',
  attachments: {},
};

describe('filling a note made from a pending clip', () => {
  test('waits for the note when the workspace had to be opened again', async () => {
    const { service, docsService, dispose, load } = openedWorkspace('doc1');
    const filled = service.fillClippedDoc(
      { id: 'ws', flavour: 'notesgraph-cloud' },
      'doc1',
      clip
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    // Nothing is listed yet: opening the note now is what used to fail.
    expect(docsService.open).not.toHaveBeenCalled();

    load();
    await filled;
    expect(docsService.changeDocTitle).toHaveBeenCalledWith('doc1', 'A video');
    expect(importMarkdownToBlock).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: 'note', markdown: '# A video' })
    );
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
