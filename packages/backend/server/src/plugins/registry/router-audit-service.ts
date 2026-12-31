import { Injectable } from '@nestjs/common';

import { BadRequest } from '../../base';
import { Models } from '../../models';
import { profileFor } from './agent-profiles';
import {
  auditMarkdown,
  auditRouter,
  type RouterAudit,
} from './model-router-audit';

export const DEFAULT_AUDIT_DAYS = 28;
export const MAX_AUDIT_DAYS = 180;
/** Most runs one audit reads; about ten a day fill the longest window. */
export const MAX_AUDIT_RUNS = 2000;

/** The `days` query param, defaulted and capped. */
export function auditDays(value: unknown): number {
  if (value === undefined || value === null || value === '') {
    return DEFAULT_AUDIT_DAYS;
  }
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1) {
    throw new BadRequest('days must be a positive whole number');
  }
  return Math.min(days, MAX_AUDIT_DAYS);
}

@Injectable()
export class RouterAuditService {
  constructor(private readonly models: Models) {}

  /** The router's choices beside how the runs went, and what to change. */
  async audit(
    workspaceId: string,
    query: { days?: unknown } = {},
    now = new Date()
  ): Promise<{
    days: number;
    truncated: boolean;
    audit: RouterAudit;
    markdown: string;
  }> {
    const days = auditDays(query.days);
    const runs = await this.models.registryJob.routedSince(
      workspaceId,
      new Date(now.getTime() - days * 86_400_000),
      MAX_AUDIT_RUNS
    );
    const audit = auditRouter(
      runs.map(run => ({
        ...run,
        workdir: profileFor(run.agent)?.workdir ?? 'job',
      }))
    );
    const truncated = runs.length === MAX_AUDIT_RUNS;
    return {
      days,
      truncated,
      audit,
      markdown: auditMarkdown(audit, { days, now, truncated }),
    };
  }
}
