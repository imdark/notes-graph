import {
  addProjectBoardBlock,
  pickHits,
  QueryListDataSource,
  withStatusLanes,
} from '@blocksuite/notesgraph/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/notesgraph/model';
import {
  type BlockTaskHit,
  BlockTaskIndexProvider,
  ProjectsProvider,
} from '@blocksuite/notesgraph/shared/services';
import { type Store, Text } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { BehaviorSubject, map, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const extensions = getStoreManager().config.init().value.get('store');
const STORED = [
  { id: 'task-status-todo', value: 'Todo', color: 'blue' },
  { id: 'task-status-in-progress', value: 'In Progress', color: 'yellow' },
  { id: 'task-status-done', value: 'Done', color: 'green' },
];

describe('withStatusLanes', () => {
  test('adds a lane per status in use, in the order work moves', () => {
    const lanes = withStatusLanes(STORED, [
      'MERGED',
      '[ ]',
      'BLOCKED',
      null,
      'MERGED',
      'CANCELLED',
      'DONE',
    ]);
    expect(lanes.map(lane => lane.value)).toEqual([
      'Todo',
      'In Progress',
      'Blocked',
      'Merged',
      'Cancelled',
      'Done',
    ]);
  });

  test('keeps the column’s own lanes and order when none is missing', () => {
    const reversed = [...STORED].reverse();
    expect(withStatusLanes(reversed, ['[X]', '[-]'])).toBe(reversed);
  });
});

describe('pickHits', () => {
  const hit = (docId: string, blockId: string, done = false): BlockTaskHit => ({
    docId,
    blockId,
    done,
  });
  const created = (docId: string) => ({ old: 1, mid: 2, new: 3 })[docId] ?? 0;

  test('takes open tasks first, then the newest notes, in their order', () => {
    const hits = [
      hit('mid', '1', true),
      hit('new', '2', true),
      hit('old', '3'),
      hit('old', '4', true),
    ];
    expect(pickHits(hits, 2, created).map(h => h.blockId)).toEqual(['2', '3']);
  });

  test('leaves hits alone when they all fit', () => {
    const hits = [hit('mid', '1', true), hit('old', '2')];
    expect(pickHits(hits, 2, created)).toBe(hits);
  });
});

describe('a project board', () => {
  let store: Store;
  let noteId: string;
  let source: QueryListDataSource;
  let hits$: BehaviorSubject<string[]>;
  const ids: Record<string, string> = {};

  const add = (key: string, text: string, props: object = { type: 'todo' }) => {
    ids[key] = store.addBlock(
      'notesgraph:list',
      { text: new Text(text), ...props },
      noteId
    );
  };
  const textOf = (key: string) =>
    store.getModelById(ids[key])?.text?.toString() ?? '';
  const laneOf = (key: string) => {
    const value = source.cellValueGet(ids[key], 'task-status');
    const options = source.propertyDataGet('task-status').options as {
      id: string;
      value: string;
    }[];
    return options.find(option => option.id === value)?.value;
  };

  beforeEach(async () => {
    const workspace = new TestWorkspace({ id: 'test' });
    workspace.meta.initialize();
    store = workspace.createDoc('doc').getStore({ extensions });
    store.load();
    const pageId = store.addBlock('notesgraph:page', {});
    noteId = store.addBlock('notesgraph:note', {}, pageId);
    add('todo', 'plan the launch');
    add('done', 'pick a name', { type: 'todo', checked: true });
    add('blocked', 'BLOCKED sign the lease');
    add('word', 'API docs');
    add('bullet', 'API is a word', { type: 'bulleted' });
    addProjectBoardBlock(store, noteId, { id: 'board', projectId: 'p1' });
    hits$ = new BehaviorSubject(Object.values(ids));

    const model = store.getModelById('board') as DatabaseBlockModel;
    source = new QueryListDataSource(model, dataSource => {
      dataSource.serviceSet(BlockTaskIndexProvider, {
        // eslint-disable-next-line rxjs/finnish -- the interface's own name
        queryTaskBlocks$: () =>
          hits$.pipe(
            map(blockIds => ({
              hits: blockIds.map(blockId => ({ docId: 'doc', blockId })),
              complete: true,
            }))
          ),
      });
      dataSource.serviceSet(ProjectsProvider, {
        // eslint-disable-next-line rxjs/finnish -- the interface's own name
        projects$: () => of([{ id: 'p1', name: 'P1', docIds: ['doc'] }]),
      });
    });
    await vi.waitFor(() =>
      expect(source.rows$.value.length).toBeGreaterThan(0)
    );
  });

  afterEach(() => {
    source.dispose();
  });

  test('puts every task in a lane and leaves plain bullets out', () => {
    expect(source.rows$.value).toEqual([
      ids.todo,
      ids.done,
      ids.blocked,
      ids.word,
    ]);
    expect(laneOf('todo')).toBe('Todo');
    expect(laneOf('done')).toBe('Done');
    expect(laneOf('blocked')).toBe('Blocked');
    expect(laneOf('word')).toBe('Todo');
  });

  test('lists tasks as the note does, whatever order the index has', () => {
    const inNote = [ids.todo, ids.done, ids.blocked, ids.word];
    for (const hits of [inNote, [...inNote].reverse()]) {
      hits$.next(hits);
      expect(source.rows$.value).toEqual(inNote);
    }
    store.moveBlocks(
      [store.getModelById(ids.word)!],
      store.getModelById(noteId)!,
      store.getModelById(ids.todo)
    );
    expect(source.rows$.value[0]).toBe(ids.word);
  });

  test('moving a card keeps a capitalised first word', () => {
    source.cellValueChange(ids.word, 'task-status', 'task-status-in-progress');
    expect(textOf('word')).toContain('API docs');
    expect(laneOf('word')).toBe('In Progress');
  });

  test('labels a bar without the status and dates around the title', () => {
    expect(source.rowLabel(ids.blocked)).toBe('sign the lease');
    expect(source.rowLabel(ids.word)).toBe('API docs');
  });

  test('names the project it shows', () => {
    expect(source.projectName).toBe('P1');
  });

  test('looking at the board writes nothing', () => {
    const update = vi.fn();
    store.spaceDoc.on('update', update);
    laneOf('blocked');
    source.cellValueGet(ids.todo, 'timeline-start');
    expect(update).not.toHaveBeenCalled();
  });

  test('a moved bar plans the task', () => {
    const start = new Date('2027-01-04T00:00:00').getTime();
    const end = new Date('2027-01-08T00:00:00').getTime();
    source.cellValueChange(ids.todo, 'timeline-end', end);
    source.cellValueChange(ids.todo, 'timeline-start', start);
    expect(source.cellValueGet(ids.todo, 'timeline-start')).toBe(start);
    expect(source.cellValueGet(ids.todo, 'timeline-end')).toBe(end);
    expect(source.cellValueGet(ids.todo, 'scheduled')).toBe(start);
    expect(source.cellValueGet(ids.todo, 'deadline')).toBe(end);
  });

  test('has no place to add a row', () => {
    expect(source.canAddRow).toBe(false);
  });
});
