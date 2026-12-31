import { Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import type { AgentSkillUse } from '@prisma/client';

import { BaseModel } from './base';

export interface AgentSkillUseInput {
  workspaceId: string;
  skill: string;
  found: boolean;
  argsLen: number;
  agentId?: string | null;
  agentName?: string | null;
  role?: string | null;
  category?: string | null;
  jobId?: string | null;
  taskId?: string | null;
  sessionId?: string | null;
}

/** Missed Skill() calls of one skill by one agent and kind of run. */
export interface SkillGapGroup {
  skill: string;
  agentName: string | null;
  category: string | null;
  count: number;
  lastSeenAt: Date | null;
}

@Injectable()
export class AgentSkillUseModel extends BaseModel {
  /** With `claim`, refused when `jobId` was claimed again since. */
  @Transactional()
  async record(
    input: AgentSkillUseInput,
    claim?: number
  ): Promise<AgentSkillUse> {
    if (input.jobId)
      await this.models.registryJob.holdClaim(input.jobId, claim);
    return this.db.agentSkillUse.create({ data: input });
  }

  /**
   * The ledger's found=false rows counted by skill, agent and kind of run,
   * since `since` when given. Read only.
   */
  async gapGroups(workspaceId: string, since?: Date): Promise<SkillGapGroup[]> {
    const groups = await this.db.agentSkillUse.groupBy({
      by: ['skill', 'agentName', 'category'],
      where: {
        workspaceId,
        found: false,
        ...(since ? { createdAt: { gte: since } } : {}),
      },
      _count: { _all: true },
      _max: { createdAt: true },
    });
    return groups.map(group => ({
      skill: group.skill,
      agentName: group.agentName,
      category: group.category,
      count: group._count._all,
      lastSeenAt: group._max.createdAt,
    }));
  }
}
