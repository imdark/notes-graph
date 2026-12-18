import { Injectable } from '@nestjs/common';
import { type LibraryItem, Prisma } from '@prisma/client';

import { BaseModel } from './base';

export type { LibraryItem };

export type LibraryKind = 'skill' | 'agent';

export interface LibraryItemInput {
  workspaceId: string;
  kind: LibraryKind;
  name: string;
  description: string;
  source: Prisma.InputJsonValue;
  content: string;
  files: Prisma.InputJsonValue;
  createdBy: string;
}

/** The skills and agents a workspace imported from git (plugins/registry/library). */
@Injectable()
export class LibraryModel extends BaseModel {
  async list(workspaceId: string) {
    return await this.db.libraryItem.findMany({
      where: { workspaceId },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
  }

  async get(workspaceId: string, id: string) {
    return await this.db.libraryItem.findFirst({ where: { workspaceId, id } });
  }

  async getMany(workspaceId: string, ids: string[]) {
    if (!ids.length) return [];
    return await this.db.libraryItem.findMany({
      where: { workspaceId, id: { in: ids } },
    });
  }

  /**
   * Import an item, or bring one of the same kind and name up to the new
   * source. A changed item starts over: its analysis and the permissions
   * approved from it were about the old content.
   */
  async upsert(input: LibraryItemInput) {
    const existing = await this.db.libraryItem.findUnique({
      where: {
        workspaceId_kind_name: {
          workspaceId: input.workspaceId,
          kind: input.kind,
          name: input.name,
        },
      },
    });
    if (!existing) return await this.db.libraryItem.create({ data: input });
    const unchanged =
      existing.content === input.content &&
      JSON.stringify(existing.files) === JSON.stringify(input.files);
    return await this.db.libraryItem.update({
      where: { id: existing.id },
      data: {
        description: input.description,
        source: input.source,
        content: input.content,
        files: input.files,
        ...(unchanged
          ? {}
          : {
              analysis: Prisma.DbNull,
              analysisState: 'none',
              analysisJobId: null,
              analysisError: null,
              analyzedAt: null,
              approvedPermissions: [],
            }),
      },
    });
  }

  async update(id: string, data: Prisma.LibraryItemUpdateInput) {
    return await this.db.libraryItem.update({ where: { id }, data });
  }

  async findByAnalysisJob(jobId: string) {
    return await this.db.libraryItem.findFirst({
      where: { analysisJobId: jobId },
    });
  }

  async remove(workspaceId: string, id: string) {
    const { count } = await this.db.libraryItem.deleteMany({
      where: { workspaceId, id },
    });
    return count > 0;
  }
}
