import type { Store } from '@blocksuite/notesgraph/store';
import { WorkspaceImpl } from '@notesgraph/core/modules/workspace/impls/workspace';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { applyUpdate, Doc as YDoc, encodeStateAsUpdate } from 'yjs';

import { projectBoardDocId, projectBoardSeed } from './project-board-seed';

const project = { id: 'p-ng', name: 'notes graph' };

const open = (...updates: Uint8Array[]): Store => {
  const workspace = new WorkspaceImpl({ rootDoc: new YDoc() });
  workspace.meta.initialize();
  const store = workspace.createDoc(projectBoardDocId(project.id)).getStore();
  store.load();
  for (const update of updates) applyUpdate(store.spaceDoc, update);
  return store;
};

const boards = (store: Store) =>
  store.getBlocksByFlavour('notesgraph:database').map(
    ({ model }) =>
      model.props as unknown as {
        queryProjectId: string;
        views: { mode: string }[];
      }
  );

afterEach(() => {
  vi.useRealTimers();
});

describe('projectBoardSeed', () => {
  test('is a note with one board of the project: a kanban and a Gantt', () => {
    const store = open(projectBoardSeed(project));
    expect(store.root?.props).toBeDefined();
    expect(
      (store.root?.props as { title: { toString(): string } }).title.toString()
    ).toBe('notes graph board');
    const [board, ...others] = boards(store);
    expect(others).toEqual([]);
    expect(board.queryProjectId).toBe('p-ng');
    expect(board.views.map(view => view.mode)).toEqual(['kanban', 'gantt']);
  });

  test('is the same whenever and wherever it is made', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T09:00:00'));
    const first = projectBoardSeed(project);
    vi.setSystemTime(new Date('2027-03-01T18:30:00'));
    expect(projectBoardSeed(project)).toEqual(first);
  });

  test('made on two devices, merges into one board with one title', () => {
    const phone = open(projectBoardSeed(project));
    const laptop = open(projectBoardSeed(project));
    applyUpdate(laptop.spaceDoc, encodeStateAsUpdate(phone.spaceDoc));
    expect(boards(laptop)).toHaveLength(1);
    expect(laptop.getBlocksByFlavour('notesgraph:page')).toHaveLength(1);
    expect(
      (laptop.root?.props as { title: { toString(): string } }).title.toString()
    ).toBe('notes graph board');
  });

  test('made under two names, still holds one board', () => {
    const store = open(
      projectBoardSeed(project),
      projectBoardSeed({ ...project, name: 'NotesGraph' })
    );
    expect(boards(store)).toHaveLength(1);
    expect(store.getBlocksByFlavour('notesgraph:page')).toHaveLength(1);
  });
});
