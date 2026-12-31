import { LiveData, Service } from '@notesgraph/infra';

import { FetchService, type WorkspaceServerService } from '../../cloud';
import type { FetchInit } from '../../cloud/services/fetch';
import { isDemoMode } from '../../demo-mode/demo-mode';
import type { WorkspaceService } from '../../workspace';

/**
 * Bulk edits to notes that an agent proposes and the server makes only once
 * the person approves them (docs/reference/note-edits.md). This is the app's
 * side: read the proposals, answer one, take edits back.
 */

export type NoteChange =
  | { kind: 'title'; docId: string; title: string }
  | {
      kind: 'text';
      docId: string;
      blockId: string;
      find: string;
      replace: string;
      occurrence?: number;
    }
  | { kind: 'link'; docId: string; childDocId: string }
  | { kind: 'trash'; docId: string };

export type NoteEditStatus =
  | 'pending'
  | 'applying'
  | 'applied'
  | 'unchanged'
  | 'failed'
  | 'declined'
  | 'undone'
  | 'kept';

export type NoteEditBatchStatus =
  | 'proposed'
  | 'applying'
  | 'applied'
  | 'rejected'
  | 'undoing'
  | 'undone'
  | 'replaced';

export interface NoteEdit {
  id: string;
  docId: string;
  docTitle: string;
  change: NoteChange;
  /** For a title, the old one; for text, the whole block as it was. */
  was: string | null;
  status: NoteEditStatus;
  /** Why it failed, or why an undo left it. */
  reason: string | null;
}

export interface NoteEditBatch {
  id: string;
  title: string;
  reason: string | null;
  key: string | null;
  agent: string | null;
  runId: string | null;
  status: NoteEditBatchStatus;
  /** Under way when the server stopped; it goes on only when told to. */
  stalled: boolean;
  createdAt: number;
  answeredAt: number | null;
  edits: NoteEdit[];
}

/** The server is making or undoing this batch's edits right now. */
export const noteEditsBusy = (
  batch: Pick<NoteEditBatch, 'status' | 'stalled'>
) =>
  (batch.status === 'applying' || batch.status === 'undoing') && !batch.stalled;

/** How often the proposals are read again while something shows them. */
const REFRESH_MS = 15_000;
/** The same, while the server is working through one. */
const BUSY_REFRESH_MS = 2_000;

export class NoteEditsService extends Service {
  constructor(
    private readonly workspaceServerService: WorkspaceServerService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  /** This person's proposals, newest first, answered ones included. */
  readonly batches$ = new LiveData<NoteEditBatch[]>([]);
  readonly error$ = new LiveData<string | null>(null);

  private timer: ReturnType<typeof setTimeout> | null = null;
  private watchers = 0;
  /** Goes up with every answer, so a list read before one is dropped. */
  private answers = 0;

  /** Keep the proposals fresh while something shows them; returns the stop. */
  watch(): () => void {
    this.watchers += 1;
    if (this.watchers === 1) this.poll();
    let watching = true;
    return () => {
      if (!watching) return;
      watching = false;
      this.watchers -= 1;
      if (this.watchers === 0) this.clearTimer();
    };
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private poll() {
    this.clearTimer();
    this.revalidate()
      .catch(() => {})
      .finally(() => this.schedule());
  }

  private schedule() {
    this.clearTimer();
    if (this.watchers === 0) return;
    this.timer = setTimeout(
      () => this.poll(),
      this.batches$.value.some(noteEditsBusy) ? BUSY_REFRESH_MS : REFRESH_MS
    );
  }

  override dispose() {
    this.watchers = 0;
    this.clearTimer();
    super.dispose();
  }

  private async json<T>(path: string, init: FetchInit = {}): Promise<T> {
    const id = this.workspaceService.workspace?.id;
    const server = this.workspaceServerService.server;
    if (!id || !server) {
      throw new Error(
        'Note edits are kept on a server, and this workspace is local.'
      );
    }
    const response = await server.scope
      .get(FetchService)
      .fetchRaw(`/api/note-edits/workspaces/${id}/batches${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...init.headers },
      });
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: an older server without them answers with its app page.
      throw new Error(
        response.ok || response.status === 404
          ? 'This server has no note edit proposals yet.'
          : text.slice(0, 200)
      );
    }
    if (!response.ok) {
      throw new Error(
        (body as { message?: string } | null)?.message ?? text.slice(0, 200)
      );
    }
    return body as T;
  }

  async revalidate(): Promise<void> {
    // The demo workspace is local, with no server to keep proposals on.
    if (isDemoMode()) return;
    const before = this.answers;
    try {
      const { batches } = await this.json<{ batches: NoteEditBatch[] }>('');
      if (before !== this.answers) return;
      this.batches$.setValue(batches);
      this.error$.setValue(null);
    } catch (err) {
      this.error$.setValue(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  private async answer(
    batchId: string,
    action: 'approve' | 'reject' | 'undo',
    body: object = {}
  ): Promise<NoteEditBatch> {
    try {
      const { batch } = await this.json<{ batch: NoteEditBatch }>(
        `/${encodeURIComponent(batchId)}/${action}`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      this.answers += 1;
      this.batches$.setValue(
        this.batches$.value.map(other =>
          other.id === batch.id ? batch : other
        )
      );
      this.schedule();
      return batch;
    } catch (err) {
      // Answered elsewhere, or replaced by a newer proposal: show what is so.
      this.revalidate().catch(() => {});
      throw err;
    }
  }

  /**
   * Make these edits; the others are declined. On a batch that stopped
   * halfway, make the rest of the ones approved then.
   */
  approve(batchId: string, editIds: string[]) {
    return this.answer(batchId, 'approve', { editIds });
  }

  reject(batchId: string) {
    return this.answer(batchId, 'reject');
  }

  /** Take back these edits, or every one that was made. */
  undo(batchId: string, editIds?: string[]) {
    return this.answer(batchId, 'undo', editIds ? { editIds } : {});
  }
}
