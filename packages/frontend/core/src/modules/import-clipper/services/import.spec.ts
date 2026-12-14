import { LiveData } from '@notesgraph/infra';
import { NEVER, of } from 'rxjs';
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
vi.mock('../../projects', () => ({
  ProjectsService: class ProjectsService {},
}));
vi.mock('../../special-tags', () => ({
  SpecialTagsService: class SpecialTagsService {},
}));
vi.mock('../../workspace', () => ({
  getNotesGraphWorkspaceSchema: () => ({}),
}));

import { DocsService } from '../../doc';
import { ProjectsService } from '../../projects';
import { SpecialTagsService } from '../../special-tags';
import { clipUrlKey, ImportClipperService } from './import';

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

// The stand-ins below carry the services' own names (doc$, title$, ...).
/* eslint-disable rxjs/finnish */

/** A workspace whose services are the given ones, with the clip listed. */
function workspaceWith(services: {
  docs?: object;
  projects?: object;
  specialTags?: object;
}) {
  const waitForSynced = vi.fn(async () => {});
  const waitForDocReady = vi.fn(
    async (_docId: string, _abort?: AbortSignal) => {}
  );
  const dispose = vi.fn();
  const docsService = {
    list: {
      doc$: () => new LiveData<object | undefined>({}),
    },
    ...services.docs,
  };
  const byToken = new Map<unknown, object>([
    [DocsService, docsService],
    [ProjectsService, services.projects ?? {}],
    [SpecialTagsService, services.specialTags ?? {}],
  ]);
  const workspacesService = {
    open: () => ({
      dispose,
      workspace: {
        id: 'ws',
        scope: { get: (token: unknown) => byToken.get(token) },
        engine: {
          doc: {
            waitForDocReady,
            addPriority: vi.fn(),
            waitForSynced,
          },
        },
      },
    }),
  };
  return {
    service: Object.assign(Object.create(ImportClipperService.prototype), {
      workspacesService,
    }) as ImportClipperService,
    waitForSynced,
    waitForDocReady,
    dispose,
  };
}

const workspaceMetadata = { id: 'ws', flavour: 'notesgraph-cloud' };

function record(
  id: string,
  title: string,
  editedAt: number,
  trash = false
): object {
  return {
    id,
    title$: { value: title },
    trash$: { value: trash },
    updatedAt$: { value: editedAt },
    createdAt$: { value: 0 },
  };
}

describe('what the clipper offers to file a clip under', () => {
  test('lists notes by recency, without the clip, trash, records and untitled notes', async () => {
    const { service, dispose } = workspaceWith({
      docs: {
        list: {
          doc$: () => new LiveData<object | undefined>({}),
          docs$: {
            value: [
              record('clip', 'The clipped page', 9),
              record('old', 'Older topic', 1),
              record('new', '  Newer topic ', 5),
              record('trashed', 'Thrown away', 8, true),
              record('journal', 'A journal page', 7),
              record('day', '2026-11-30', 6),
              record('blank', '   ', 4),
            ],
          },
        },
      },
      specialTags: { notParentIds$: of(new Set(['journal'])) },
      projects: {
        projects: {
          revalidate: async () => {},
          projects$: {
            value: [{ id: 'pr1', name: 'Alpha', docIds: [], members: [] }],
          },
        },
      },
    });

    expect(await service.listClipTargets(workspaceMetadata, 'clip')).toEqual({
      parents: [
        { id: 'new', title: 'Newer topic' },
        { id: 'old', title: 'Older topic' },
      ],
      projects: [{ id: 'pr1', name: 'Alpha' }],
    });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test('still lists notes when the index never says which are records', async () => {
    vi.useFakeTimers();
    try {
      const { service } = workspaceWith({
        docs: {
          list: {
            doc$: () => new LiveData<object | undefined>({}),
            docs$: { value: [record('topic', 'A topic', 1)] },
          },
        },
        specialTags: { notParentIds$: NEVER },
        projects: {
          projects: {
            revalidate: async () => {},
            projects$: { value: undefined },
          },
        },
      });
      const listed = service.listClipTargets(workspaceMetadata, 'clip');
      await vi.advanceTimersByTimeAsync(2500);
      expect(await listed).toEqual({
        parents: [{ id: 'topic', title: 'A topic' }],
        projects: [],
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('matching a page to an earlier clip of it', () => {
  test('ignores the # part, a trailing slash and the host case', () => {
    expect(clipUrlKey('https://Example.com/a/#top')).toBe(
      clipUrlKey('https://example.com/a')
    );
    expect(clipUrlKey('https://example.com/a?x=1')).not.toBe(
      clipUrlKey('https://example.com/a?x=2')
    );
    expect(clipUrlKey('not a url')).toBeNull();
    expect(clipUrlKey(undefined)).toBeNull();
  });

  function clipRecord(
    id: string,
    clipSource: { url?: string; clippedAt?: string } | undefined,
    trash = false
  ): object {
    return {
      id,
      trash$: { value: trash },
      getProperties: () => ({ clipSource }),
    };
  }

  test('finds the latest clip of the page, not one in the trash', async () => {
    const { service, dispose } = workspaceWith({
      docs: {
        list: {
          docs$: {
            value: [
              clipRecord('older', {
                url: 'https://example.com/a',
                clippedAt: '2026-11-01T00:00:00Z',
              }),
              clipRecord('other', { url: 'https://example.com/b' }),
              clipRecord('mine', undefined),
              clipRecord('newer', {
                url: 'https://example.com/a/#x',
                clippedAt: '2026-12-01T00:00:00Z',
              }),
              clipRecord(
                'trashed',
                {
                  url: 'https://example.com/a',
                  clippedAt: '2026-12-05T00:00:00Z',
                },
                true
              ),
            ],
          },
        },
      },
    });
    expect(
      await service.findClippedDoc(workspaceMetadata, 'https://example.com/a')
    ).toBe('newer');
    expect(
      await service.findClippedDoc(workspaceMetadata, 'https://example.com/c')
    ).toBeNull();
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  test('looks at what is here when the server is slow to answer', async () => {
    const { service, waitForSynced } = workspaceWith({
      docs: {
        list: {
          docs$: {
            value: [clipRecord('clip', { url: 'https://example.com/a' })],
          },
        },
      },
    });
    waitForSynced.mockRejectedValueOnce(new Error('TimeoutError'));
    expect(
      await service.findClippedDoc(workspaceMetadata, 'https://example.com/a')
    ).toBe('clip');
    // The cloud workspace's properties live in their rebuilt doc.
    expect(waitForSynced).toHaveBeenCalledWith(
      'db$docProperties2',
      expect.anything()
    );
  });

  test('gives up waiting when the properties doc never gets ready', async () => {
    vi.useFakeTimers();
    try {
      const { service, waitForDocReady } = workspaceWith({
        docs: {
          list: {
            docs$: {
              value: [clipRecord('clip', { url: 'https://example.com/a' })],
            },
          },
        },
      });
      // Ready only when told to stop, as nbstore's wait is.
      waitForDocReady.mockImplementation(async (docId, abort) => {
        if (docId === 'ws') return;
        await new Promise((_, reject) =>
          abort?.addEventListener('abort', () => reject(abort.reason))
        );
      });
      const found = service.findClippedDoc(
        workspaceMetadata,
        'https://example.com/a'
      );
      await vi.advanceTimersByTimeAsync(6000);
      expect(await found).toBe('clip');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('filing a clipped note', () => {
  /** `projectOf`: the project each note is in; a note left out is in none. */
  function filingWorkspace(
    projectOf: Record<string, { id: string; name: string }> = {},
    records: object[] = []
  ) {
    const calls: string[] = [];
    const docs = {
      list: {
        doc$: () => new LiveData<object | undefined>({}),
        docs$: { value: records },
      },
      createDoc: vi.fn(({ title }: { title: string }) => {
        calls.push(`create ${title}`);
        return { id: 'made' };
      }),
      removeLinkedDoc: vi.fn(async (parent: string, child: string) => {
        calls.push(`unlink ${parent} ${child}`);
      }),
      addLinkedDoc: vi.fn(async (parent: string, child: string) => {
        calls.push(`link ${parent} ${child}`);
      }),
    };
    const projects = {
      projects: { revalidate: vi.fn(async () => {}) },
      getProjectForDoc: vi.fn((doc: string) => projectOf[doc]),
      assignDocToProject: vi.fn(async (doc: string, project: string) => {
        calls.push(`assign ${doc} ${project}`);
      }),
      removeDocFromProject: vi.fn(async (project: string, doc: string) => {
        calls.push(`unassign ${project} ${doc}`);
      }),
    };
    return { ...workspaceWith({ docs, projects }), calls };
  }

  const alpha = { id: 'pr1', name: 'Alpha' };
  const beta = { id: 'pr2', name: 'Beta' };

  test('a new parent takes the place of the one picked before', async () => {
    const { service, calls, waitForSynced } = filingWorkspace();
    await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
      previousParentId: 'earlier',
    });
    // The same parent is unlinked first, so a repeated request links once.
    expect(calls).toEqual([
      'unlink earlier clip',
      'unlink topic clip',
      'link topic clip',
    ]);
    expect(waitForSynced.mock.calls).toEqual([['earlier'], ['topic']]);
  });

  test("the clip goes into its parent's project", async () => {
    const { service, calls } = filingWorkspace({ topic: alpha });
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
    });
    expect(calls).toEqual([
      'unlink topic clip',
      'link topic clip',
      'assign clip pr1',
    ]);
    expect(filed).toEqual({ project: alpha });
  });

  test('a parent in another project moves the clip there', async () => {
    const { service, calls } = filingWorkspace({ topic: alpha, clip: beta });
    await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
    });
    expect(calls.at(-1)).toBe('assign clip pr1');
  });

  test('a clip already in its parent’s project is not assigned again', async () => {
    const { service, calls } = filingWorkspace({ topic: alpha, clip: alpha });
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
    });
    expect(calls).toEqual(['unlink topic clip', 'link topic clip']);
    expect(filed).toEqual({ project: alpha });
  });

  test('a parent in no project takes the clip out of its project', async () => {
    const { service, calls } = filingWorkspace({ clip: beta });
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
    });
    expect(calls).toEqual([
      'unlink topic clip',
      'link topic clip',
      'unassign pr2 clip',
    ]);
    expect(filed).toEqual({ project: null });
  });

  test("no parent ('') leaves the clip in the Inbox: out of its parent and project", async () => {
    const { service, calls } = filingWorkspace({ earlier: alpha, clip: alpha });
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: '',
      previousParentId: 'earlier',
    });
    expect(calls).toEqual(['unlink earlier clip', 'unassign pr1 clip']);
    expect(filed).toEqual({ project: null });
  });

  test('a project an older clipper sends is kept over the parent’s', async () => {
    const { service, calls } = filingWorkspace({ topic: alpha });
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      parentId: 'topic',
      projectId: 'pr2',
    });
    expect(calls.at(-1)).toBe('assign clip pr2');
    expect(filed).toEqual({});
  });

  test('a parent asked for by title is made and the clip linked under it', async () => {
    const { service, calls, waitForSynced } = filingWorkspace();
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      newParentTitle: ' Reading list ',
      previousParentId: 'earlier',
    });
    // A note just made is in no project, so neither is the clip.
    expect(filed).toEqual({ parentId: 'made', project: null });
    expect(calls).toEqual([
      'create Reading list',
      'unlink earlier clip',
      'unlink made clip',
      'link made clip',
    ]);
    // The root doc, which lists the new note, then the notes changed.
    expect(waitForSynced.mock.calls).toEqual([['ws'], ['earlier'], ['made']]);
  });

  test('a note that has the title is used, not made again', async () => {
    const { service, calls } = filingWorkspace({ topic: alpha }, [
      record('clip', 'Reading list', 3),
      record('binned', 'Reading list', 2, true),
      record('topic', 'reading LIST', 1),
    ]);
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      newParentTitle: 'Reading list',
    });
    expect(filed).toEqual({ parentId: 'topic', project: alpha });
    expect(calls).toEqual([
      'unlink topic clip',
      'link topic clip',
      'assign clip pr1',
    ]);
  });

  test('a project is set and the parent left alone when only it is sent', async () => {
    const { service, calls, dispose } = filingWorkspace();
    const filed = await service.fileClippedDoc(workspaceMetadata, 'clip', {
      projectId: 'pr2',
    });
    expect(filed).toEqual({});
    expect(calls).toEqual(['assign clip pr2']);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
