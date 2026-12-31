/**
 * @vitest-environment happy-dom
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type * as Infra from '@notesgraph/infra';
import { LiveData } from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type {
  NoteEdit,
  NoteEditBatch,
} from '../../../../modules/agents/services/note-edits';

const EditsToken = vi.hoisted(() => class NoteEditsService {});
const state = vi.hoisted(() => ({
  service: null as any,
  flag: null as any,
  confirm: null as any,
  notifyError: null as any,
}));

vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    'data-testid'?: string;
  }) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
  notify: { error: (value: unknown) => state.notifyError(value) },
  useConfirmModal: () => ({ openConfirmModal: state.confirm }),
}));
vi.mock('@notesgraph/core/modules/agents', async () => {
  const { noteEditsBusy } =
    await import('../../../../modules/agents/services/note-edits');
  return { noteEditsBusy, NoteEditsService: EditsToken };
});
vi.mock('../detail-page/tabs/agent-run-row', () => ({
  relativeTime: () => '5m ago',
}));
vi.mock('@notesgraph/infra', async importOriginal => {
  const actual = await importOriginal<typeof Infra>();
  return {
    ...actual,
    useService: (token: { name?: string }) =>
      token === EditsToken
        ? state.service
        : token.name === 'FeatureFlagService'
          ? state.flag
          : // eslint-disable-next-line rxjs/finnish -- stubs DocDisplayMetaService.title$
            { title$: (id: string) => new actual.LiveData(`Note ${id}`) },
  };
});

import {
  NoteEditCard,
  NoteEditsSection,
  useNoteEditBatches,
} from './note-edits-section';
import { box } from './note-edits-section.css';

const edit = (id: string, over: Partial<NoteEdit> = {}): NoteEdit => ({
  id,
  docId: `doc-${id}`,
  docTitle: `Title ${id}`,
  change: { kind: 'title', docId: `doc-${id}`, title: `New ${id}` },
  was: `Title ${id}`,
  status: 'pending',
  reason: null,
  ...over,
});

const batch = (over: Partial<NoteEditBatch> = {}): NoteEditBatch => ({
  id: 'b1',
  title: 'Title the untitled notes',
  reason: 'They have no title.',
  key: null,
  agent: 'Nightly titling',
  runId: null,
  status: 'proposed',
  stalled: false,
  createdAt: 100,
  answeredAt: null,
  edits: [edit('a'), edit('b'), edit('c')],
  ...over,
});

const openDoc = vi.fn();
const card = (over: Partial<NoteEditBatch> = {}) =>
  render(<NoteEditCard batch={batch(over)} now={0} onOpenDoc={openDoc} />);
const list = (...batches: NoteEditBatch[]) =>
  render(<NoteEditsSection batches={batches} now={0} onOpenDoc={openDoc} />);

beforeEach(() => {
  state.service = {
    batches$: new LiveData<NoteEditBatch[]>([]),
    watch: vi.fn(() => () => {}),
    approve: vi.fn(() => Promise.resolve()),
    reject: vi.fn(() => Promise.resolve()),
    undo: vi.fn(() => Promise.resolve()),
  };
  state.flag = {
    flags: { enable_note_edit_proposals: { $: new LiveData(true) } },
  };
  state.confirm = vi.fn();
  state.notifyError = vi.fn();
  openDoc.mockClear();
});
afterEach(cleanup);

describe('a proposal', () => {
  test('makes only the edits left ticked', async () => {
    card();
    fireEvent.click(screen.getByLabelText('Make this edit to Title b'));
    expect(screen.getByText('2 of 3 picked')).toBeTruthy();
    fireEvent.click(screen.getByText('Make 2 edits'));
    await waitFor(() =>
      expect(state.service.approve).toHaveBeenCalledWith('b1', ['a', 'c'])
    );
  });

  test('the ticks can be seen, though global.css hides native ones', () => {
    // Vitest compiles the styles but does not add them to the page.
    const css = readFileSync(join(__dirname, 'note-edits-section.css.ts'), {
      encoding: 'utf8',
    });
    expect(css).toMatch(/export const box = style\(\{[^}]*appearance: 'auto',/);
    card();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map(input => input.className)).toEqual([box, box, box, box]);
  });

  test('with none ticked there is nothing to make, and it can be rejected', async () => {
    card();
    fireEvent.click(screen.getByTestId('note-edit-tick-all'));
    const approve = screen.getByTestId('note-edit-approve');
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('note-edit-reject'));
    await waitFor(() =>
      expect(state.service.reject).toHaveBeenCalledWith('b1')
    );
    expect(state.service.approve).not.toHaveBeenCalled();
  });

  test('shows old beside new for each kind of edit', () => {
    card({
      edits: [
        edit('a', { was: '' }),
        edit('b', {
          change: {
            kind: 'text',
            docId: 'doc-b',
            blockId: 'x',
            find: '#travl',
            replace: '#travel',
          },
        }),
        edit('c', {
          change: { kind: 'link', docId: 'doc-c', childDocId: 'kid' },
        }),
        edit('d', { change: { kind: 'trash', docId: 'doc-d' } }),
      ],
    });
    const rows = screen
      .getAllByTestId('note-edit-proposed')
      .map(row => row.textContent);
    expect(rows).toEqual([
      'Title aTitle: Untitled New a',
      'Title bText: #travl #travel',
      'Title cAdd a link to Note kid',
      'Title dMove this note to the trash',
    ]);
    fireEvent.click(screen.getByText('Title d'));
    expect(openDoc).toHaveBeenCalledWith('doc-d');
  });

  test('says why an answer did not go through', async () => {
    state.service.approve = () => Promise.reject(new Error('Answered already'));
    card();
    fireEvent.click(screen.getByTestId('note-edit-approve'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Answered already'
    );
  });
});

describe('the log', () => {
  const done = batch({
    status: 'applied',
    edits: [
      edit('a', { status: 'applied' }),
      edit('b', { status: 'applied' }),
      edit('c', { status: 'failed', reason: 'The note is gone.' }),
      edit('d', { status: 'declined' }),
    ],
  });

  test('counts what happened, and undoes one edit', async () => {
    list(done);
    expect(screen.getByTestId('note-edit-summary').textContent).toContain(
      '2 made · 1 failed · 1 not approved'
    );
    fireEvent.click(screen.getByTitle('Show the edits'));
    expect(screen.getByText('Failed: The note is gone.')).toBeTruthy();
    // Only what was made can be undone.
    const [first, ...rest] = screen.getAllByTestId('note-edit-undo');
    expect(rest).toHaveLength(1);
    fireEvent.click(first);
    await waitFor(() =>
      expect(state.service.undo).toHaveBeenCalledWith('b1', ['a'])
    );
  });

  test('undoing all asks first', async () => {
    list(done);
    fireEvent.click(screen.getByTestId('note-edit-undo-all'));
    expect(state.service.undo).not.toHaveBeenCalled();
    const [asked] = state.confirm.mock.calls[0];
    expect(asked.title).toBe('Undo 2 edits?');
    asked.onConfirm();
    await waitFor(() =>
      expect(state.service.undo).toHaveBeenCalledWith('b1', ['a', 'b'])
    );
  });

  test('a batch that stopped halfway goes on when told to', () => {
    list(
      batch({
        status: 'applying',
        stalled: true,
        edits: [edit('a', { status: 'applied' }), edit('b')],
      })
    );
    expect(screen.getByTestId('note-edit-summary').textContent).toContain(
      'Stopped halfway: 1 made · 1 still to make'
    );
    fireEvent.click(screen.getByTestId('note-edit-continue'));
    expect(state.service.approve).toHaveBeenCalledWith('b1', []);
  });

  test('an undo of one edit that stopped is not continued as an undo of all', () => {
    list(
      batch({
        status: 'undoing',
        stalled: true,
        edits: [
          edit('a', { status: 'applied' }),
          edit('b', { status: 'undone' }),
        ],
      })
    );
    expect(screen.queryByTestId('note-edit-continue')).toBe(null);
    expect(screen.getByTestId('note-edit-undo-all')).toBeTruthy();
  });

  test('lists three, then the rest', () => {
    list(...['1', '2', '3', '4', '5'].map(id => batch({ ...done, id })));
    expect(screen.getAllByTestId('note-edit-batch')).toHaveLength(3);
    fireEvent.click(screen.getByText('Show 2 more'));
    expect(screen.getAllByTestId('note-edit-batch')).toHaveLength(5);
  });

  test('nothing to list, no section', () => {
    expect(list().container.innerHTML).toBe('');
  });
});

describe('useNoteEditBatches', () => {
  const Probe = () => {
    const { proposed, answered } = useNoteEditBatches();
    return (
      <>
        <i data-testid="proposed">{proposed.map(b => b.id).join()}</i>
        <i data-testid="answered">{answered.map(b => b.id).join()}</i>
      </>
    );
  };
  const all = () => [
    batch({ id: 'new' }),
    batch({ id: 'old', status: 'replaced' }),
    batch({ id: 'done', status: 'applied' }),
  ];

  test('parts what waits from what was answered, without the replaced', () => {
    state.service.batches$.setValue(all());
    const { container } = render(<Probe />);
    const at = within(container);
    expect(at.getByTestId('proposed').textContent).toBe('new');
    expect(at.getByTestId('answered').textContent).toBe('done');
    expect(state.service.watch).toHaveBeenCalledOnce();
  });

  test('what was answered last comes first, however old the proposal', () => {
    const answered = (id: string, createdAt: number, answeredAt: number) =>
      batch({ id, status: 'applied', createdAt, answeredAt });
    state.service.batches$.setValue([
      answered('newer', 300, 310),
      answered('newest', 400, 405),
      answered('waited', 100, 500),
    ]);
    const { container } = render(<Probe />);
    expect(within(container).getByTestId('answered').textContent).toBe(
      'waited,newest,newer'
    );
  });

  test('with the flag off it reads and shows nothing', () => {
    state.flag.flags.enable_note_edit_proposals.$.setValue(false);
    state.service.batches$.setValue(all());
    const { container } = render(<Probe />);
    expect(container.textContent).toBe('');
    expect(state.service.watch).not.toHaveBeenCalled();
  });
});
