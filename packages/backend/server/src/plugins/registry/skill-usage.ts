/**
 * The skill-usage ledger: one row per Skill() call an agent run makes, sent
 * by its runner (tools/agent-runner skill-ledger.ts) once the call has its
 * result. A row holds dimensions only (the skill, whether the session had
 * it, the args' length, the agent, role, kind of run, job, task and session)
 * and never the args or any prompt text.
 *
 * Skill gaps read it back: the calls that named a skill the session didn't
 * have, ranked by how often, as a backlog of skills worth writing. Reporting
 * only: nothing here creates a skill or changes a prompt.
 */
import { Injectable } from '@nestjs/common';

import { BadRequest, NotFound } from '../../base';
import { Models, type SkillGapGroup } from '../../models';
import { assertClaim, orConflict, parseClaim } from './claim';

const MAX_SKILL_NAME = 200;
const MAX_ID = 200;
export const DEFAULT_GAP_LIMIT = 20;
export const MAX_GAP_LIMIT = 100;

/** One requested skill no session had, with who asked for it. */
export interface SkillGapDto {
  skill: string;
  count: number;
  lastSeenAt: string | null;
  agents: Array<{ agentName: string | null; count: number }>;
  categories: Array<{ category: string | null; count: number }>;
}

/** The name as recorded: a leading slash (the command form) dropped. */
export const skillName = (value: unknown) =>
  String(value ?? '')
    .trim()
    .replace(/^\/+/, '')
    .slice(0, MAX_SKILL_NAME);

const optionalId = (value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, MAX_ID) : null;
};

/**
 * The gap groups folded into one entry per skill, the most missed first (ties:
 * the most recent, then by name), at most `limit`. Each lists its agents and
 * kinds of run, the most frequent first.
 */
export function rankSkillGaps(
  groups: SkillGapGroup[],
  limit = DEFAULT_GAP_LIMIT
): SkillGapDto[] {
  const bySkill = new Map<
    string,
    {
      count: number;
      last: number;
      agents: Map<string | null, number>;
      categories: Map<string | null, number>;
    }
  >();
  for (const group of groups) {
    const entry = bySkill.get(group.skill) ?? {
      count: 0,
      last: 0,
      agents: new Map(),
      categories: new Map(),
    };
    entry.count += group.count;
    entry.last = Math.max(entry.last, group.lastSeenAt?.getTime() ?? 0);
    entry.agents.set(
      group.agentName,
      (entry.agents.get(group.agentName) ?? 0) + group.count
    );
    entry.categories.set(
      group.category,
      (entry.categories.get(group.category) ?? 0) + group.count
    );
    bySkill.set(group.skill, entry);
  }
  const ranked = <K>(map: Map<K, number>) =>
    [...map.entries()].sort((a, b) => b[1] - a[1]);
  return [...bySkill.entries()]
    .sort(
      ([skillA, a], [skillB, b]) =>
        b.count - a.count || b.last - a.last || skillA.localeCompare(skillB)
    )
    .slice(0, limit)
    .map(([skill, entry]) => ({
      skill,
      count: entry.count,
      lastSeenAt: entry.last ? new Date(entry.last).toISOString() : null,
      agents: ranked(entry.agents).map(([agentName, count]) => ({
        agentName,
        count,
      })),
      categories: ranked(entry.categories).map(([category, count]) => ({
        category,
        count,
      })),
    }));
}

/** The `limit` query param, defaulted and capped. */
export function gapLimit(value: unknown): number {
  if (value === undefined || value === null || value === '')
    return DEFAULT_GAP_LIMIT;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    throw new BadRequest('limit must be a positive whole number');
  }
  return Math.min(n, MAX_GAP_LIMIT);
}

/** The `since` query param: an ISO date, or nothing for all time. */
export function gapSince(value: unknown): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    throw new BadRequest('since must be a date, e.g. 2026-12-01');
  }
  return date;
}

@Injectable()
export class SkillUsageService {
  constructor(private readonly models: Models) {}

  /**
   * Record one Skill() call of a job: `{skill, found, argsLen, sessionId?}`.
   * The agent, role, kind of run and task come from the job itself, so a
   * runner can't put them down wrong.
   */
  async record(
    workspaceId: string,
    jobId: string,
    body: Record<string, unknown>
  ): Promise<{ id: string }> {
    const skill = skillName(body.skill);
    if (!skill) throw new BadRequest('skill is required');
    if (typeof body.found !== 'boolean') {
      throw new BadRequest('found must be true or false');
    }
    const argsLen = Number(body.argsLen ?? 0);
    if (!Number.isInteger(argsLen) || argsLen < 0) {
      throw new BadRequest('argsLen must be a whole number, 0 or more');
    }
    const claim = parseClaim(body.claim);
    const job = await this.models.registryJob.get(workspaceId, jobId);
    if (!job) throw new NotFound(`No job '${jobId}' in this workspace`);
    assertClaim(job, claim);
    const step = job.planStepId
      ? await this.models.planRun.findStepByJob(jobId)
      : null;
    const row = await orConflict(
      this.models.agentSkillUse.record(
        {
          workspaceId,
          skill,
          found: body.found,
          argsLen,
          agentId: job.agentId,
          agentName: job.agentName,
          role: step?.role ?? null,
          category: job.model ?? null,
          jobId,
          taskId: job.blockId ?? null,
          sessionId: optionalId(body.sessionId),
        },
        claim
      )
    );
    return { id: row.id };
  }

  /** The skills runs asked for and didn't have, the most asked first. */
  async gaps(
    workspaceId: string,
    query: { limit?: unknown; since?: unknown } = {}
  ): Promise<SkillGapDto[]> {
    const limit = gapLimit(query.limit);
    const since = gapSince(query.since);
    const groups = await this.models.agentSkillUse.gapGroups(
      workspaceId,
      since
    );
    return rankSkillGaps(groups, limit);
  }
}
