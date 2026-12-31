import { Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import type { NoteEdit, NoteEditBatch, Prisma } from '@prisma/client';

import { BaseModel } from './base';

export type NoteEditBatchWithEdits = NoteEditBatch & { edits: NoteEdit[] };

export interface CreateNoteEditBatchInput {
  workspaceId: string;
  title: string;
  reason: string | null;
  key: string | null;
  agent: string | null;
  runId: string | null;
  createdBy: string;
  edits: {
    docId: string;
    docTitle: string;
    identity: string;
    change: Prisma.InputJsonValue;
    before: Prisma.InputJsonValue;
  }[];
}

const EDITS = { edits: { orderBy: { position: 'asc' } } } as const;

/** Batches of note edits agents proposed, and the log of what each one did. */
@Injectable()
export class NoteEditBatchModel extends BaseModel {
  /** Stores a proposal; one still waiting under the same key gives way to it. */
  @Transactional()
  async create(
    input: CreateNoteEditBatchInput
  ): Promise<NoteEditBatchWithEdits> {
    const { edits, ...batch } = input;
    if (batch.key) {
      await this.db.noteEditBatch.updateMany({
        where: {
          workspaceId: batch.workspaceId,
          createdBy: batch.createdBy,
          key: batch.key,
          status: 'proposed',
        },
        data: { status: 'replaced' },
      });
    }
    return await this.db.noteEditBatch.create({
      data: {
        ...batch,
        edits: {
          create: edits.map((edit, position) => ({ ...edit, position })),
        },
      },
      include: EDITS,
    });
  }

  async get(
    workspaceId: string,
    id: string
  ): Promise<NoteEditBatchWithEdits | null> {
    const batch = await this.db.noteEditBatch.findUnique({
      where: { id },
      include: EDITS,
    });
    return batch && batch.workspaceId === workspaceId ? batch : null;
  }

  /** A person's batches, newest first, leaving out those replaced. */
  async list(
    workspaceId: string,
    createdBy: string,
    filter: { key?: string; statuses?: string[]; limit?: number } = {}
  ): Promise<NoteEditBatchWithEdits[]> {
    return await this.db.noteEditBatch.findMany({
      where: {
        workspaceId,
        createdBy,
        status: filter.statuses ? { in: filter.statuses } : { not: 'replaced' },
        ...(filter.key ? { key: filter.key } : {}),
      },
      include: EDITS,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filter.limit ?? 30, 1), 100),
    });
  }

  /** What the person turned down or took back under `key`, by edit identity. */
  async refused(
    workspaceId: string,
    createdBy: string,
    key: string
  ): Promise<Set<string>> {
    const rows = await this.db.noteEdit.findMany({
      where: {
        batch: { workspaceId, createdBy, key },
        status: { in: ['declined', 'undone'] },
      },
      select: { identity: true },
      distinct: ['identity'],
    });
    return new Set(rows.map(row => row.identity));
  }

  /**
   * Answers a proposal: the edits not in `approved` are declined in the same
   * step, so a server that stops halfway can't leave them open to be made.
   * With none approved the batch is rejected. False when it was already
   * answered or replaced.
   */
  @Transactional()
  async answer(id: string, approved: string[]): Promise<boolean> {
    const { count } = await this.db.noteEditBatch.updateMany({
      where: { id, status: 'proposed' },
      data: {
        status: approved.length > 0 ? 'applying' : 'rejected',
        answeredAt: new Date(),
      },
    });
    if (count !== 1) return false;
    await this.db.noteEdit.updateMany({
      where: { batchId: id, id: { notIn: approved } },
      data: { status: 'declined' },
    });
    return true;
  }

  /**
   * Moves a batch to `to` for the caller alone: from one of `from`, or from
   * `to` itself when its last sign of life is before `staleBefore` (the
   * server stopped halfway). False when somebody else holds it.
   */
  async claim(
    id: string,
    from: string[],
    to: string,
    staleBefore: Date
  ): Promise<boolean> {
    const { count } = await this.db.noteEditBatch.updateMany({
      where: {
        id,
        OR: [
          { status: { in: from } },
          { status: to, updatedAt: { lt: staleBefore } },
        ],
      },
      data: { status: to, updatedAt: new Date() },
    });
    return count === 1;
  }

  async update(id: string, data: Prisma.NoteEditBatchUpdateInput) {
    await this.db.noteEditBatch.update({ where: { id }, data });
  }

  /** Records what became of one edit, which also shows the batch is alive. */
  @Transactional()
  async updateEdit(
    batchId: string,
    id: string,
    data: Prisma.NoteEditUpdateInput
  ) {
    await this.db.noteEdit.update({ where: { id }, data });
    await this.db.noteEditBatch.update({
      where: { id: batchId },
      data: { updatedAt: new Date() },
    });
  }
}
