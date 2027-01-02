import { Injectable } from '@nestjs/common';

import { BaseModel } from './base';
import { Doc, DocEditor, publicUserSelect } from './common';

export interface DocHistorySimple {
  timestamp: number;
  editor: DocEditor | null;
}

export interface DocHistory {
  blob: Uint8Array;
  timestamp: number;
  editor: DocEditor | null;
}

export interface DocHistoryFilter {
  /**
   * timestamp to filter histories before.
   */
  before?: number;
  /**
   * limit the number of histories to return.
   *
   * Default to `100`.
   */
  take?: number;
}

@Injectable()
export class HistoryModel extends BaseModel {
  /**
   * Create a doc history with a max age.
   */
  async create(snapshot: Doc, maxAge: number): Promise<DocHistorySimple> {
    const timestamp = new Date(snapshot.timestamp);
    const expiredAt = new Date(Date.now() + maxAge);

    // This method may be called concurrently by multiple processes for the same
    // (workspaceId, docId, timestamp). Using upsert avoids duplicate key errors
    // that would otherwise abort the surrounding transaction.
    const row = await this.db.snapshotHistory.upsert({
      where: {
        workspaceId_id_timestamp: {
          workspaceId: snapshot.spaceId,
          id: snapshot.docId,
          timestamp,
        },
      },
      select: { timestamp: true, createdByUser: { select: publicUserSelect } },
      create: {
        workspaceId: snapshot.spaceId,
        id: snapshot.docId,
        timestamp,
        blob: snapshot.blob,
        createdBy: snapshot.editorId,
        expiredAt,
      },
      update: { expiredAt },
    });
    this.logger.debug(
      `Upserted history ${row.timestamp} for ${snapshot.docId} in ${snapshot.spaceId}`
    );
    return {
      timestamp: row.timestamp.getTime(),
      editor: row.createdByUser,
    };
  }

  /**
   * Find doc history by workspaceId and docId.
   *
   * Only including timestamp, createdByUser
   */
  async findMany(
    workspaceId: string,
    docId: string,
    filter?: DocHistoryFilter
  ): Promise<DocHistorySimple[]> {
    const rows = await this.db.snapshotHistory.findMany({
      select: {
        timestamp: true,
        createdByUser: { select: publicUserSelect },
      },
      where: {
        workspaceId,
        id: docId,
        timestamp: {
          lt: filter?.before ? new Date(filter.before) : new Date(),
        },
      },
      orderBy: {
        timestamp: 'desc',
      },
      take: filter?.take ?? 100,
    });
    return rows.map(r => ({
      timestamp: r.timestamp.getTime(),
      editor: r.createdByUser,
    }));
  }

  /**
   * Get the history of a doc at a specific timestamp.
   *
   * Including blob and createdByUser
   */
  async get(
    workspaceId: string,
    docId: string,
    timestamp: number
  ): Promise<DocHistory | null> {
    const row = await this.db.snapshotHistory.findUnique({
      where: {
        workspaceId_id_timestamp: {
          workspaceId,
          id: docId,
          timestamp: new Date(timestamp),
        },
      },
      include: {
        createdByUser: { select: publicUserSelect },
      },
    });
    if (!row) {
      return null;
    }
    return {
      blob: row.blob,
      timestamp: row.timestamp.getTime(),
      editor: row.createdByUser,
    };
  }

  /**
   * Get the latest history of a doc.
   *
   * Only including timestamp, createdByUser
   */
  async getLatest(
    workspaceId: string,
    docId: string
  ): Promise<DocHistorySimple | null> {
    const row = await this.db.snapshotHistory.findFirst({
      where: {
        workspaceId,
        id: docId,
      },
      select: {
        timestamp: true,
        createdByUser: { select: publicUserSelect },
      },
      orderBy: {
        timestamp: 'desc',
      },
    });
    if (!row) {
      return null;
    }
    return {
      timestamp: row.timestamp.getTime(),
      editor: row.createdByUser,
    };
  }

  /**
   * The docs changed at or after `before`, each with its newest history from
   * earlier than that, if one is kept: the version the doc had at `before`.
   *
   * `mentions` says whether that version holds the text `mention` (a doc id)
   * anywhere. Postgres looks for it, so the blobs stay in the database.
   */
  async findVersionsOfChanged(
    workspaceId: string,
    before: number,
    mention: string
  ): Promise<
    {
      docId: string;
      createdAt: number;
      version: { timestamp: number; mentions: boolean } | null;
    }[]
  > {
    const at = new Date(before);
    const rows = await this.db.$queryRaw<
      {
        docId: string;
        createdAt: Date;
        timestamp: Date | null;
        mentions: boolean | null;
      }[]
    >`
      SELECT s."guid" AS "docId", s."created_at" AS "createdAt",
             h."timestamp", h."mentions"
      FROM "snapshots" s
      LEFT JOIN LATERAL (
        SELECT "timestamp",
               position(${Buffer.from(mention)}::bytea IN "blob") > 0 AS "mentions"
        FROM "snapshot_histories"
        WHERE "workspace_id" = s."workspace_id" AND "guid" = s."guid"
          AND "timestamp" < ${at}
        ORDER BY "timestamp" DESC
        LIMIT 1
      ) h ON true
      WHERE s."workspace_id" = ${workspaceId} AND s."updated_at" >= ${at}
      ORDER BY s."guid"
    `;
    return rows.map(row => ({
      docId: row.docId,
      createdAt: row.createdAt.getTime(),
      version: row.timestamp
        ? { timestamp: row.timestamp.getTime(), mentions: !!row.mentions }
        : null,
    }));
  }

  /**
   * Clean expired histories.
   */
  async cleanExpired() {
    const { count } = await this.db.snapshotHistory.deleteMany({
      where: {
        expiredAt: {
          lte: new Date(),
        },
      },
    });
    if (count > 0) {
      this.logger.log(`Deleted ${count} expired histories`);
    }
    return count;
  }
}
