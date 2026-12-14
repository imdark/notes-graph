import { Injectable } from '@nestjs/common';
import type { PlanRun, PlanStepRun, Prisma } from '@prisma/client';

import { BaseModel } from './base';

export type PlanRunWithSteps = PlanRun & { steps: PlanStepRun[] };

export interface CreatePlanRunInput {
  workspaceId: string;
  name: string;
  planDocId: string | null;
  spec: Prisma.InputJsonValue;
  goal: string;
  deviceKey: string;
  docId: string | null;
  blockId: string | null;
  createdBy: string;
  steps: { stepId: string; kind: string; role: string | null }[];
}

/** Plan runs and their steps: what the plans conductor keeps between jobs. */
@Injectable()
export class PlanRunModel extends BaseModel {
  async create(input: CreatePlanRunInput): Promise<PlanRunWithSteps> {
    const { steps, ...run } = input;
    return await this.db.planRun.create({
      data: { ...run, steps: { create: steps } },
      include: { steps: true },
    });
  }

  async get(workspaceId: string, id: string): Promise<PlanRunWithSteps | null> {
    const run = await this.db.planRun.findUnique({
      where: { id },
      include: { steps: true },
    });
    return run && run.workspaceId === workspaceId ? run : null;
  }

  async list(
    workspaceId: string,
    filter: { docId?: string; limit?: number } = {}
  ): Promise<PlanRunWithSteps[]> {
    return await this.db.planRun.findMany({
      where: { workspaceId, ...(filter.docId ? { docId: filter.docId } : {}) },
      include: { steps: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(filter.limit ?? 50, 1), 200),
    });
  }

  /** Runs with a gate waiting on a person. */
  async listWaiting(workspaceId: string): Promise<PlanRunWithSteps[]> {
    return await this.db.planRun.findMany({
      where: { workspaceId, steps: { some: { status: 'waiting' } } },
      include: { steps: true },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async update(id: string, data: Prisma.PlanRunUpdateInput) {
    return await this.db.planRun.update({ where: { id }, data });
  }

  /**
   * Move a run from one of `from` to a status. False when it was in none of
   * them: something else ended it first.
   */
  async moveRun(
    id: string,
    from: string[],
    data: Prisma.PlanRunUpdateManyMutationInput
  ): Promise<boolean> {
    const { count } = await this.db.planRun.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    return count === 1;
  }

  /**
   * Take a step out of `from` for the caller alone. Two jobs ending at once
   * both look for what to start next: only one of them gets each step.
   */
  async moveStep(
    id: string,
    from: string,
    data: Prisma.PlanStepRunUpdateManyMutationInput
  ): Promise<boolean> {
    const { count } = await this.db.planStepRun.updateMany({
      where: { id, status: from },
      data,
    });
    return count === 1;
  }

  /**
   * A run that ended early leaves no step going or waiting: each is closed
   * with why, so the run does not read as still at work.
   */
  async closeOpenSteps(planRunId: string, error: string) {
    await this.db.planStepRun.updateMany({
      where: { planRunId, status: { in: ['running', 'waiting'] } },
      data: { status: 'failed', error, finishedAt: new Date() },
    });
  }

  async updateStep(id: string, data: Prisma.PlanStepRunUpdateInput) {
    return await this.db.planStepRun.update({ where: { id }, data });
  }

  /**
   * Steps sent back: they wait their turn again, with their retries to use
   * afresh. The step sent back keeps what it wrote, to work from, with what
   * it was told; the steps built on it start clean.
   */
  async resetSteps(
    planRunId: string,
    stepIds: string[],
    options: { keepOutput: boolean; feedback?: string }
  ) {
    if (stepIds.length === 0) return;
    await this.db.planStepRun.updateMany({
      where: { planRunId, stepId: { in: stepIds } },
      data: {
        status: 'pending',
        attempt: 0,
        jobId: null,
        error: null,
        startedAt: null,
        finishedAt: null,
        feedback: options.feedback ?? null,
        ...(options.keepOutput ? {} : { output: null }),
      },
    });
  }

  /** Steps a plan gained while it ran: pieces of a step that was split. */
  async addSteps(
    planRunId: string,
    steps: { stepId: string; kind: string; role: string | null }[]
  ) {
    if (steps.length === 0) return;
    await this.db.planStepRun.createMany({
      data: steps.map(step => ({ ...step, planRunId })),
      skipDuplicates: true,
    });
  }

  /** Steps a plan no longer has: a split step, or pieces of a split undone. */
  async removeSteps(planRunId: string, stepIds: string[]) {
    if (stepIds.length === 0) return;
    await this.db.planStepRun.deleteMany({
      where: { planRunId, stepId: { in: stepIds } },
    });
  }

  /** Runs queued or going on each device of a workspace, by device key. */
  async deviceLoads(workspaceId: string): Promise<Record<string, number>> {
    const groups = await this.db.registryJob.groupBy({
      by: ['deviceKey'],
      where: { workspaceId, status: { in: ['queued', 'running'] } },
      _count: { _all: true },
    });
    return Object.fromEntries(
      groups.map(group => [group.deviceKey, group._count._all])
    );
  }

  /**
   * What the newest step runs of a plan role that finished cost (USD), for
   * those that reported a cost. `agentId` is the role in one plan
   * (`plan:<plan>:<role>`); `role` alone is a role of that name in any plan.
   */
  async stepCosts(
    workspaceId: string,
    of: { agentId: string } | { role: string },
    take: number
  ): Promise<number[]> {
    const rows = await this.db.registryJob.findMany({
      where: {
        workspaceId,
        // A plan step's own run, not a hand-off answering its question.
        planStepId: { not: null },
        status: 'done',
        costUsd: { not: null },
        ...('agentId' in of
          ? { agentId: of.agentId }
          : { agentId: { startsWith: 'plan:', endsWith: `:${of.role}` } }),
      },
      select: { costUsd: true },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.flatMap(row => (row.costUsd === null ? [] : [row.costUsd]));
  }

  /**
   * What the newest finished runs of a plan cost in all (USD): the sum of
   * their step runs, for the runs whose every step run reported a cost.
   */
  async finishedRunCosts(
    workspaceId: string,
    name: string,
    take: number
  ): Promise<number[]> {
    const runs = await this.db.planRun.findMany({
      where: { workspaceId, name, status: 'done' },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
      take,
    });
    if (runs.length === 0) return [];
    const groups = await this.db.registryJob.groupBy({
      by: ['planRunId'],
      where: { workspaceId, planRunId: { in: runs.map(run => run.id) } },
      _sum: { costUsd: true },
      _count: { _all: true, costUsd: true },
    });
    return groups.flatMap(group =>
      group._sum.costUsd !== null && group._count.costUsd === group._count._all
        ? [group._sum.costUsd]
        : []
    );
  }

  /** The step a job carries out, when that job is its latest attempt. */
  async findStepByJob(
    jobId: string
  ): Promise<(PlanStepRun & { planRun: PlanRun }) | null> {
    return await this.db.planStepRun.findFirst({
      where: { jobId },
      include: { planRun: true },
    });
  }
}
