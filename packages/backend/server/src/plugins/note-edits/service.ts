import { Injectable, Logger } from '@nestjs/common';
import type { NoteEdit, Prisma } from '@prisma/client';
import { z } from 'zod';

import { BadRequest, NotFound } from '../../base';
import { PermissionAccess } from '../../core/permission';
import { Models, type NoteEditBatchWithEdits } from '../../models';
import {
  findSecret,
  guardSecrets,
  secretRefusal,
} from '../copilot/mcp/secret-guard';
import {
  identityOf,
  MAX_EDITS,
  type NoteChange,
  NoteChangeSchema,
  targetOf,
} from './changes';
import { NoteEditor, type NoteState } from './editor';

/** A batch with no sign of life for this long was left by a stopped server. */
const STALE_MS = 2 * 60_000;
/** How long an answer waits for the edits before it returns as they go on. */
const WAIT_MS = 20_000;

const ProposalSchema = z.object({
  title: z.string().trim().min(1).max(200),
  reason: z.string().trim().max(2000).optional(),
  key: z.string().trim().min(1).max(100).optional(),
  edits: z.array(z.unknown()).min(1).max(MAX_EDITS),
});

/** An edit left out of a proposal, by its place in what was sent. */
export interface SkippedEdit {
  index: number;
  reason: string;
}

export interface NoteEditDto {
  id: string;
  docId: string;
  docTitle: string;
  change: NoteChange;
  /** For a title, the old one; for text, the whole block as it was. */
  was: string | null;
  status: string;
  reason: string | null;
}

export interface NoteEditBatchDto {
  id: string;
  title: string;
  reason: string | null;
  key: string | null;
  agent: string | null;
  runId: string | null;
  status: string;
  /** Under way when the server stopped: answering again picks it up. */
  stalled: boolean;
  createdAt: number;
  answeredAt: number | null;
  edits: NoteEditDto[];
}

const changeOf = (edit: NoteEdit) => edit.change as unknown as NoteChange;
const json = (value: NoteState | NoteChange) =>
  value as unknown as Prisma.InputJsonValue;

function wasOf(state: NoteState): string | null {
  if (state.kind === 'title') return state.page ?? state.title;
  if (state.kind !== 'text') return null;
  return state.text
    .map(op => (typeof op.insert === 'string' ? op.insert : ''))
    .join('');
}

const isStale = (batch: NoteEditBatchWithEdits) =>
  (batch.status === 'applying' || batch.status === 'undoing') &&
  batch.updatedAt.getTime() < Date.now() - STALE_MS;

export function batchDto(batch: NoteEditBatchWithEdits): NoteEditBatchDto {
  return {
    id: batch.id,
    title: batch.title,
    reason: batch.reason,
    key: batch.key,
    agent: batch.agent,
    runId: batch.runId,
    status: batch.status,
    stalled: isStale(batch),
    createdAt: batch.createdAt.getTime() / 1000,
    answeredAt: batch.answeredAt ? batch.answeredAt.getTime() / 1000 : null,
    edits: batch.edits.map(edit => ({
      id: edit.id,
      docId: edit.docId,
      docTitle: edit.docTitle,
      change: changeOf(edit),
      was: wasOf(edit.before as unknown as NoteState),
      status: edit.status,
      reason: edit.reason,
    })),
  };
}

/**
 * Bulk edits to notes, proposed by an agent and made only once the person it
 * works for approves them. Each edit is logged as applied right after its
 * own write succeeds, so the log never claims more than was done, and undo
 * works from the log alone.
 */
@Injectable()
export class NoteEditService {
  private readonly logger = new Logger(NoteEditService.name);

  constructor(
    private readonly models: Models,
    private readonly ac: PermissionAccess,
    private readonly editor: NoteEditor
  ) {}

  /**
   * Stores a proposal without touching any note. Edits that can't be made
   * are left out and named; `batch` is null when none is left.
   */
  async propose(
    workspaceId: string,
    userId: string,
    input: unknown,
    from: { agent?: string; runId?: string } = {}
  ): Promise<{ batch: NoteEditBatchDto | null; skipped: SkippedEdit[] }> {
    const parsed = ProposalSchema.safeParse(input);
    if (!parsed.success) throw new BadRequest(problemOf(parsed.error));
    const { title, reason, key, edits } = parsed.data;
    const refusal = guardSecrets(title, reason);
    if (refusal) throw new BadRequest(refusal);

    const refused = key
      ? await this.models.noteEditBatch.refused(workspaceId, userId, key)
      : new Set<string>();
    const skipped: SkippedEdit[] = [];
    const targets = new Set<string>();
    const checked: { index: number; change: NoteChange }[] = [];
    edits.forEach((edit, index) => {
      const result = NoteChangeSchema.safeParse(edit);
      if (!result.success) {
        skipped.push({ index, reason: problemOf(result.error) });
        return;
      }
      const change = result.data;
      const why =
        (change.kind === 'title' && guardSecrets(change.title)) ||
        (change.kind === 'text' && secretAdded(change.replace, change.find)) ||
        (targets.has(targetOf(change)) &&
          'another edit in this proposal already changes that') ||
        (refused.has(identityOf(change)) &&
          'the user turned this down or undid it before');
      if (why) {
        skipped.push({ index, reason: why });
        return;
      }
      targets.add(targetOf(change));
      checked.push({ index, change });
    });

    // A note going to the trash needs no other edit.
    const trashed = new Set(
      checked.flatMap(({ change }) =>
        change.kind === 'trash' ? [change.docId] : []
      )
    );
    const rows: Parameters<Models['noteEditBatch']['create']>[0]['edits'] = [];
    for (const { index, change } of checked) {
      const conflict =
        change.kind !== 'trash' &&
        (trashed.has(change.docId) ||
          (change.kind === 'link' && trashed.has(change.childDocId)));
      const look = conflict
        ? 'this proposal also moves that note to the trash'
        : (await this.forbidden(workspaceId, userId, change)) ||
          (await this.editor.look(workspaceId, change));
      if (typeof look === 'string') {
        skipped.push({ index, reason: look });
        continue;
      }
      rows.push({
        docId: change.docId,
        docTitle: look.docTitle,
        identity: identityOf(change),
        change: json(change),
        before: json(look.before),
      });
    }
    skipped.sort((a, b) => a.index - b.index);
    if (rows.length === 0) return { batch: null, skipped };

    const batch = await this.models.noteEditBatch.create({
      workspaceId,
      title,
      reason: reason || null,
      key: key ?? null,
      agent: from.agent?.trim().slice(0, 100) || null,
      runId: from.runId ?? null,
      createdBy: userId,
      edits: rows,
    });
    return { batch: batchDto(batch), skipped };
  }

  async list(
    workspaceId: string,
    userId: string,
    filter: { key?: string; limit?: number } = {}
  ): Promise<NoteEditBatchDto[]> {
    const batches = await this.models.noteEditBatch.list(
      workspaceId,
      userId,
      filter
    );
    return batches.map(batchDto);
  }

  async get(
    workspaceId: string,
    userId: string,
    id: string
  ): Promise<NoteEditBatchDto> {
    return batchDto(await this.own(workspaceId, userId, id));
  }

  /** Another person's batch is not there, rather than forbidden. */
  private async own(workspaceId: string, userId: string, id: string) {
    const batch = await this.models.noteEditBatch.get(workspaceId, id);
    if (!batch || batch.createdBy !== userId) {
      throw new NotFound('There is no such proposal.');
    }
    return batch;
  }

  /**
   * Makes the approved edits: those in `editIds`, the others are declined.
   * On a batch a stopped server left halfway it makes the approved rest.
   */
  async approve(
    workspaceId: string,
    userId: string,
    id: string,
    editIds: string[]
  ): Promise<NoteEditBatchDto> {
    const batch = await this.own(workspaceId, userId, id);
    if (batch.status === 'proposed') {
      const ids = new Set(batch.edits.map(edit => edit.id));
      if (editIds.length === 0) {
        throw new BadRequest('Pick at least one edit, or reject the proposal.');
      }
      if (editIds.some(editId => !ids.has(editId))) {
        throw new BadRequest('An edit you picked is not in this proposal.');
      }
      if (!(await this.models.noteEditBatch.answer(id, editIds))) {
        throw new BadRequest(ANSWERED);
      }
    } else if (!(await this.claim(id, [], 'applying'))) {
      throw new BadRequest(ANSWERED);
    }
    return await this.whileWorking(workspaceId, userId, id, () =>
      this.applyAll(workspaceId, userId, id)
    );
  }

  async reject(
    workspaceId: string,
    userId: string,
    id: string
  ): Promise<NoteEditBatchDto> {
    await this.own(workspaceId, userId, id);
    if (!(await this.models.noteEditBatch.answer(id, []))) {
      throw new BadRequest(ANSWERED);
    }
    return await this.get(workspaceId, userId, id);
  }

  /** Takes back the edits in `editIds`, or all that were made. */
  async undo(
    workspaceId: string,
    userId: string,
    id: string,
    editIds?: string[]
  ): Promise<NoteEditBatchDto> {
    const batch = await this.own(workspaceId, userId, id);
    const wanted = batch.edits.filter(
      edit =>
        edit.status === 'applied' && (!editIds || editIds.includes(edit.id))
    );
    if (wanted.length === 0 && batch.status !== 'undoing') {
      throw new BadRequest('There is nothing left to undo here.');
    }
    if (!(await this.claim(id, ['applied'], 'undoing'))) {
      throw new BadRequest('These edits are being made or undone right now.');
    }
    return await this.whileWorking(workspaceId, userId, id, () =>
      this.undoAll(workspaceId, userId, id, new Set(wanted.map(e => e.id)))
    );
  }

  private claim(id: string, from: string[], to: string) {
    return this.models.noteEditBatch.claim(
      id,
      from,
      to,
      new Date(Date.now() - STALE_MS)
    );
  }

  /**
   * Runs `work`, and answers with the batch once it is done or `WAIT_MS` is
   * up, whichever is first: a long batch goes on after the reply.
   */
  private async whileWorking(
    workspaceId: string,
    userId: string,
    id: string,
    work: () => Promise<void>
  ) {
    let timer: NodeJS.Timeout | undefined;
    const working = work().catch(err => {
      this.logger.error(`Note edit batch ${id} stopped halfway`, err);
    });
    await Promise.race([
      working,
      new Promise(resolve => {
        timer = setTimeout(resolve, WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    return await this.get(workspaceId, userId, id);
  }

  private async applyAll(workspaceId: string, userId: string, id: string) {
    const { noteEditBatch } = this.models;
    const batch = await this.own(workspaceId, userId, id);
    for (const edit of batch.edits) {
      if (edit.status !== 'pending' && edit.status !== 'applying') continue;
      const change = changeOf(edit);
      const intended = edit.after as unknown as NoteState | null;
      if (
        edit.status === 'applying' &&
        intended &&
        (await this.editor.landed(workspaceId, change, intended))
      ) {
        // Written just before the server stopped, but not logged.
        await noteEditBatch.updateEdit(id, edit.id, {
          status: 'applied',
          appliedAt: new Date(),
        });
        continue;
      }
      const forbidden = await this.forbidden(workspaceId, userId, change);
      const result = forbidden
        ? { status: 'failed' as const, reason: forbidden }
        : await this.editor.apply(
            workspaceId,
            change,
            edit.before as unknown as NoteState,
            userId,
            after =>
              noteEditBatch.updateEdit(id, edit.id, {
                status: 'applying',
                after: json(after),
              })
          );
      await noteEditBatch.updateEdit(id, edit.id, {
        status: result.status,
        reason: result.status === 'failed' ? result.reason : null,
        ...(result.status === 'applied'
          ? { after: json(result.after), appliedAt: new Date() }
          : {}),
      });
    }
    await noteEditBatch.update(id, { status: 'applied' });
  }

  private async undoAll(
    workspaceId: string,
    userId: string,
    id: string,
    wanted: Set<string>
  ) {
    const { noteEditBatch } = this.models;
    const batch = await this.own(workspaceId, userId, id);
    // Newest first, so an edit made on top of another goes before it.
    for (const edit of batch.edits.toReversed()) {
      if (edit.status !== 'applied' || !wanted.has(edit.id)) continue;
      const change = changeOf(edit);
      const forbidden = await this.forbidden(workspaceId, userId, change);
      const result = forbidden
        ? { status: 'kept' as const, reason: forbidden }
        : await this.editor.undo(
            workspaceId,
            change,
            edit.before as unknown as NoteState,
            edit.after as unknown as NoteState,
            userId
          );
      await noteEditBatch.updateEdit(id, edit.id, {
        status: result.status,
        reason: result.status === 'kept' ? result.reason : null,
        ...(result.status === 'undone' ? { undoneAt: new Date() } : {}),
      });
    }
    const left = (await this.own(workspaceId, userId, id)).edits.some(
      edit => edit.status === 'applied'
    );
    await noteEditBatch.update(id, { status: left ? 'applied' : 'undone' });
  }

  /** Why this person may not make `change`; empty when they may. */
  private async forbidden(
    workspaceId: string,
    userId: string,
    change: NoteChange
  ): Promise<string> {
    const user = this.ac.user(userId);
    const allowed = await user
      .doc(workspaceId, change.docId)
      .can(change.kind === 'trash' ? 'Doc.Trash' : 'Doc.Update');
    if (!allowed) return 'you may not change this note';
    if (
      change.kind === 'link' &&
      !(await user.doc(workspaceId, change.childDocId).can('Doc.Read'))
    ) {
      return 'you may not read the note to link';
    }
    return '';
  }
}

const ANSWERED =
  'This proposal was already answered, or a newer one took its place.';

/** The refusal for a secret in `text` that the text it replaces lacks. */
function secretAdded(text: string, replaced: string): string | null {
  const label = findSecret(text, replaced);
  return label && secretRefusal(label);
}

function problemOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map(issue =>
      issue.path.length
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message
    )
    .join('; ');
}
