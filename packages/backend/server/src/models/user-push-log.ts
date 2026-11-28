import { Injectable } from '@nestjs/common';
import type { UserPushLog } from '@prisma/client';

import { BaseModel } from './base';

export type PushLogStatus = 'sent' | 'held' | 'dropped' | 'digested';

@Injectable()
export class UserPushLogModel extends BaseModel {
  async record(entry: {
    userId: string;
    storyKey: string;
    severity: string;
    status: PushLogStatus;
    title: string;
  }): Promise<UserPushLog> {
    return this.db.userPushLog.create({
      data: { ...entry, title: entry.title.slice(0, 500) },
    });
  }

  /** Pushes sent, waiting or gone out in a digest since `since`; not the dropped. */
  async pushedSince(userId: string, since: Date) {
    return this.db.userPushLog.findMany({
      where: {
        userId,
        status: { in: ['sent', 'held', 'digested'] },
        createdAt: { gte: since },
      },
      select: { storyKey: true, severity: true, status: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Users with pushes waiting for a digest. */
  async usersWithHeld(): Promise<string[]> {
    const rows = await this.db.userPushLog.findMany({
      where: { status: 'held' },
      distinct: ['userId'],
      select: { userId: true },
    });
    return rows.map(row => row.userId);
  }

  async listHeld(userId: string): Promise<UserPushLog[]> {
    return this.db.userPushLog.findMany({
      where: { userId, status: 'held' },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Mark held pushes as gone out in a digest. */
  async markDigested(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.userPushLog.updateMany({
      where: { id: { in: ids }, status: 'held' },
      data: { status: 'digested' },
    });
  }

  /** Forget what is older than the repeat window needs. */
  async pruneBefore(before: Date): Promise<number> {
    const { count } = await this.db.userPushLog.deleteMany({
      where: { createdAt: { lt: before }, status: { not: 'held' } },
    });
    return count;
  }
}
