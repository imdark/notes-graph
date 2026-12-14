import {
  Injectable,
  Logger,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type {
  PlanStepRun,
  Prisma,
  RegistryJob,
  RegistryJobQuestion,
} from '@prisma/client';

import { ActionForbidden, BadRequest, NotFound, OnEvent } from '../../base';
import { DocReader, DocWriter } from '../../core/doc';
import { Models, type PlanRunWithSteps } from '../../models';
import {
  AgentPushService,
  type QuestionRouter,
  RegistryJobService,
  type RoutedQuestion,
} from '../registry';
import { allocate, splitInstructions, splitProblem } from './allocate';
import {
  estimatePlanCost,
  type PlanCostEstimate,
  type RoleSamples,
} from './estimate';
import {
  type AgentStep,
  answerContext,
  answerInstructions,
  checkFeedback,
  dependents,
  type GateStep,
  missingSections,
  parsePlan,
  type Plan,
  PlanError,
  type PlanRole,
  planSourceOf,
  producer,
  questionRoute,
  readVerdict,
  readySteps,
  stepContext,
  stepInstructions,
  type StepStatus,
  withLanes,
} from './spec';
import { PLAN_TEMPLATES } from './templates';
import { type StepWork, stepWork, workDone, workProblem } from './work';

/** A plan run that can still move. */
const ACTIVE = ['running', 'waiting'];
const MAX_GOAL = 20_000;
/** The most of a document a run's listing carries. */
const MAX_SHOWN = 20_000;
/** A document mirrored into the task's note has at most this many lines. */
const MAX_NOTE_LINES = 400;
/** A role's newest step runs a cost estimate reads, and a plan's past runs. */
const ESTIMATE_SAMPLES = 20;
const ESTIMATE_RUNS = 10;

const seconds = (date: Date | null) => (date ? date.getTime() / 1000 : null);

/**
 * A step as a plan draws it: what it waits on and where it can send the
 * work back to. The same for a plan nobody has run and for a run's steps.
 */
export interface PlanStepShape {
  id: string;
  kind: 'agent' | 'gate';
  role: string | null;
  /** The name of an agent step's document, as gates and prompts call it. */
  produces?: string;
  needs: string[];
  /** The lanes its role may change files in; empty when it changes none. */
  writes?: string[];
  /** For a check: the steps it may send back, and how many times. */
  sendsBack?: string[];
  maxRounds?: number;
  /** For a gate: what it asks, its options, and the steps they can redo. */
  question?: string;
  options?: string[];
  shows?: string[];
  redoes?: string[];
}

export function planShape(plan: Plan): PlanStepShape[] {
  return plan.steps.map(step =>
    step.kind === 'agent'
      ? {
          id: step.id,
          kind: step.kind,
          role: step.role,
          produces: step.produces,
          needs: step.needs,
          writes: plan.roles[step.role]?.writes ?? [],
          ...(step.check
            ? { sendsBack: step.check.sendsBack, maxRounds: step.check.rounds }
            : {}),
        }
      : {
          id: step.id,
          kind: step.kind,
          role: null,
          needs: step.needs,
          question: step.question,
          options: step.options.map(option => option.label),
          shows: step.shows,
          redoes: step.options.flatMap(option =>
            option.action.does === 'redo' ? [option.action.step] : []
          ),
        }
  );
}

export interface PlanStepDto {
  id: string;
  kind: 'agent' | 'gate';
  role: string | null;
  /** The name of an agent step's document, as gates and prompts call it. */
  produces?: string;
  needs: string[];
  status: string;
  attempt: number;
  jobId: string | null;
  /** An agent step's document; a gate's answer. */
  output: string | null;
  error: string | null;
  /** The lanes its role may change files in; empty when it changes none. */
  writes?: string[];
  /** For a check: the steps it may send back; how often it has, and may. */
  sendsBack?: string[];
  rounds?: number;
  maxRounds?: number;
  /** The branch an accepted step's code is on. */
  branch: string | null;
  /** For a gate: what it asks, its options and the documents to read. */
  question?: string;
  options?: string[];
  shows?: string[];
  /** For a gate: the steps its options can send back. */
  redoes?: string[];
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PlanRunDto {
  id: string;
  name: string;
  status: string;
  error: string | null;
  goal: string;
  deviceKey: string;
  docId: string | null;
  blockId: string | null;
  planDocId: string | null;
  createdBy: string;
  createdAt: number | null;
  finishedAt: number | null;
  steps: PlanStepDto[];
  /** Steps of the plan that had no work to do and did not run. */
  skipped: string[];
}

/** A device heard from this recently has a runner listening. */
const RUNNER_ALIVE_MS = 3 * 60_000;

/**
 * The plan as it stands for a run: the plan it was started with, with each
 * split step whose work split has been accepted replaced by its pieces.
 */
export function planNow(run: {
  spec: unknown;
  steps: { stepId: string; status: string; output: string | null }[];
}) {
  const written = run.spec as Plan;
  const documents: Record<string, string> = {};
  for (const step of written.steps) {
    if (step.kind !== 'agent') continue;
    const row = run.steps.find(other => other.stepId === step.id);
    if (row?.status === 'done' && row.output !== null) {
      documents[step.produces] = row.output;
    }
  }
  return allocate(written, documents);
}

export function toPlanRunDto(run: PlanRunWithSteps): PlanRunDto {
  const { plan, skipped } = planNow(run);
  const rows = new Map(run.steps.map(row => [row.stepId, row]));
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    error: run.error,
    goal: run.goal,
    deviceKey: run.deviceKey,
    docId: run.docId,
    blockId: run.blockId,
    planDocId: run.planDocId,
    createdBy: run.createdBy,
    createdAt: seconds(run.createdAt),
    finishedAt: seconds(run.finishedAt),
    // In the plan's order, which is the order they run in.
    steps: planShape(plan).map(shape => {
      const row = rows.get(shape.id);
      return {
        ...shape,
        status: row?.status ?? 'pending',
        attempt: row?.attempt ?? 0,
        jobId: row?.jobId ?? null,
        output: row?.output ? row.output.slice(0, MAX_SHOWN) : null,
        error: row?.error ?? null,
        branch: row?.branch ?? null,
        ...(shape.sendsBack ? { rounds: row?.rounds ?? 0 } : {}),
        startedAt: seconds(row?.startedAt ?? null),
        finishedAt: seconds(row?.finishedAt ?? null),
      };
    }),
    skipped,
  };
}

/**
 * The conductor: it runs a plan by queueing a registry job for each agent
 * step as the steps it needs finish, and stops at each gate for the person
 * who started the run. It is code, not an agent: what may happen next is
 * what the plan says, and only the roles are model runs.
 */
@Injectable()
export class PlanService implements OnModuleInit, QuestionRouter {
  private readonly logger = new Logger(PlanService.name);

  constructor(
    private readonly models: Models,
    private readonly jobs: RegistryJobService,
    @Optional() private readonly push?: AgentPushService,
    @Optional() private readonly reader?: DocReader,
    @Optional() private readonly writer?: DocWriter
  ) {}

  onModuleInit() {
    this.jobs.routeQuestionsWith(this);
  }

  /** The plan run and step a job carries out; null for any other job. */
  private async stepOf(job: RegistryJob) {
    if (!job.planRunId || !job.planStepId) return null;
    const run = await this.models.planRun.get(job.workspaceId, job.planRunId);
    if (!run) return null;
    return { run, plan: planNow(run).plan, stepId: job.planStepId };
  }

  /** Where a step's question goes: what its role's `asks` says. */
  async route(
    job: RegistryJob,
    to: string | null
  ): Promise<RoutedQuestion | null> {
    const found = await this.stepOf(job);
    if (!found) return null;
    const route = questionRoute(found.plan, found.stepId, to);
    if ('refuse' in route) return { refuse: route.refuse };
    return route.to === 'user' ? { to: 'user' } : { handOff: route.role };
  }

  /**
   * Start a run of the role a step asked, working from what that role's
   * step wrote and read; its final message answers the question
   * (answerHandOff).
   */
  async handOff(
    job: RegistryJob,
    question: RegistryJobQuestion,
    to: string | null
  ): Promise<void> {
    const found = await this.stepOf(job);
    if (!found) throw new Error('its plan run is gone');
    const { run, plan, stepId } = found;
    const route = questionRoute(plan, stepId, to);
    if (!('to' in route) || route.to !== 'role') {
      throw new Error('it is not a question for another role');
    }
    const role = plan.roles[route.role];
    const step = plan.steps.find(s => s.id === route.step) as AgentStep;
    const documents: Record<string, string> = {};
    for (const name of [step.produces, ...step.reads]) {
      const from = producer(plan, name);
      documents[name] =
        run.steps.find(other => other.stepId === from?.id)?.output ?? '';
    }
    const answering = await this.jobs.enqueue(
      run.workspaceId,
      run.createdBy,
      await this.deviceFor(run, role),
      {
        agentId: `plan:${plan.name}:${role.name}`,
        agentName: `${plan.name}: ${role.name}`,
        title: `${role.name} answers: ${question.text.split('\n')[0]}`.slice(
          0,
          200
        ),
        instructions: answerInstructions(plan, role.name, stepId, {
          text: question.text,
          options: question.options,
        }),
        context: answerContext(step, { goal: run.goal, documents }),
        // It only reads to answer: a wf task would open a branch.
        model: role.profile === 'workflow' ? 'claude-code' : role.profile,
        access: 'read',
        skills: role.skills,
        maxCostUsd: role.maxCostUsd ?? undefined,
        docId: run.docId ?? undefined,
        blockId: run.blockId ?? undefined,
      },
      {
        parentJobId: job.id,
        answers: { jobId: job.id, questionId: question.id },
      }
    );
    this.logger.log(
      `plan run ${run.id}: step ${stepId} asked ${role.name}; job ${answering.id} answers`
    );
  }

  /**
   * The question a hand-off run answers: in its payload, or in that of the
   * job it went on from when it was moved (a move copies no payload).
   */
  private async answersOf(workspaceId: string, jobId: string) {
    let id: string | null = jobId;
    for (let hop = 0; id && hop < 5; hop++) {
      const job = await this.models.registryJob.get(workspaceId, id);
      const answers = (job?.payload as { answers?: unknown } | null)?.answers;
      if (
        answers &&
        typeof (answers as { jobId?: unknown }).jobId === 'string' &&
        typeof (answers as { questionId?: unknown }).questionId === 'string'
      ) {
        return answers as { jobId: string; questionId: string };
      }
      id = job?.movedFrom ?? null;
    }
    return null;
  }

  /** A hand-off run ended: its final message answers the question. */
  private async answerHandOff(event: Events['registry.job.finished']) {
    // A moved run goes on as another job, which ends later. Only the
    // conductor's jobs (agent "plan:…") can answer a hand-off.
    if (event.status === 'moved' || !event.agentId?.startsWith('plan:')) return;
    const answers = await this.answersOf(event.workspaceId, event.jobId);
    if (!answers) return;
    const result = (event.result ?? '').trim();
    const answer =
      event.status === 'done' && result
        ? result
        : `The run that was to answer this could not (${event.status === 'done' ? 'it ended without an answer' : (event.error ?? event.status)}). Decide, and say what you assumed in your document.`;
    await this.models.registryJob.answer(
      answers.jobId,
      answers.questionId,
      { answer },
      `job:${event.jobId}`
    );
    this.logger.log(
      `job ${event.jobId} answered question ${answers.questionId} of job ${answers.jobId}`
    );
  }

  /** A plan from what a request names: a template, a note, or the YAML itself. */
  private async planOf(
    workspaceId: string,
    body: Record<string, unknown>
  ): Promise<{ plan: Plan; planDocId: string | null }> {
    try {
      if (typeof body.plan === 'string' && body.plan.trim()) {
        return { plan: parsePlan(body.plan), planDocId: null };
      }
      if (body.template) {
        const template = PLAN_TEMPLATES.find(t => t.id === body.template);
        if (!template)
          throw new BadRequest(`No plan template '${body.template}'`);
        return { plan: parsePlan(template.source), planDocId: null };
      }
      if (body.planDocId) {
        const planDocId = String(body.planDocId);
        const doc = await this.reader?.getDocMarkdown(
          workspaceId,
          planDocId,
          false
        );
        if (!doc)
          throw new BadRequest(`No note '${planDocId}' to read a plan from`);
        const source = planSourceOf(doc.markdown);
        if (!source) {
          throw new BadRequest(
            'The note has no plan: write it as YAML in a code block'
          );
        }
        return { plan: parsePlan(source), planDocId };
      }
    } catch (err) {
      if (err instanceof PlanError) throw new BadRequest(err.message);
      throw err;
    }
    throw new BadRequest('Say which plan: template, planDocId or plan');
  }

  /** Check a plan without running it: the parsed plan, or what is wrong. */
  check(
    source: unknown
  ): { ok: true; plan: Plan } | { ok: false; error: string } {
    try {
      return { ok: true, plan: parsePlan(String(source ?? '')) };
    } catch (err) {
      if (err instanceof PlanError) return { ok: false, error: err.message };
      throw err;
    }
  }

  /**
   * What a run of the plan a request names is likely to cost, from what its
   * roles' past step runs cost and what its past runs cost in all. Shown
   * before a run starts; it starts nothing.
   */
  async estimate(
    workspaceId: string,
    body: Record<string, unknown>
  ): Promise<PlanCostEstimate> {
    const { plan } = await this.planOf(workspaceId, body);
    const roles = [
      ...new Set(
        plan.steps.flatMap(step => (step.kind === 'agent' ? [step.role] : []))
      ),
    ];
    const samples: Record<string, RoleSamples> = {};
    for (const role of roles) {
      const own = await this.models.planRun.stepCosts(
        workspaceId,
        { agentId: `plan:${plan.name}:${role}` },
        ESTIMATE_SAMPLES
      );
      if (own.length) {
        samples[role] = { costs: own, from: 'plan' };
        continue;
      }
      const elsewhere = await this.models.planRun.stepCosts(
        workspaceId,
        { role },
        ESTIMATE_SAMPLES
      );
      samples[role] = {
        costs: elsewhere,
        from: elsewhere.length ? 'other-plans' : null,
      };
    }
    const totals = await this.models.planRun.finishedRunCosts(
      workspaceId,
      plan.name,
      ESTIMATE_RUNS
    );
    return estimatePlanCost(plan, samples, totals);
  }

  async start(
    workspaceId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<PlanRunDto> {
    const goal = String(body.goal ?? '').trim();
    if (!goal) throw new BadRequest('goal is required: what the plan is to do');
    if (goal.length > MAX_GOAL) {
      throw new BadRequest(`goal exceeds ${MAX_GOAL} characters`);
    }
    const deviceKey = String(body.deviceKey ?? '').trim();
    if (!deviceKey) throw new BadRequest('deviceKey is required');
    const named = await this.planOf(workspaceId, body);
    const { planDocId } = named;
    let plan = named.plan;
    if (body.lanes !== undefined && body.lanes !== null) {
      // The repo's own path lists, sent by whoever starts the run there.
      try {
        plan = withLanes(plan, body.lanes);
      } catch (err) {
        if (err instanceof PlanError) throw new BadRequest(err.message);
        throw err;
      }
    }

    // Every device the plan names has to be one agents may run on, before
    // any step starts: better no run than one that fails at its fourth step.
    const devices = new Set([deviceKey]);
    for (const role of Object.values(plan.roles)) {
      if (role.device) devices.add(role.device);
      if (Array.isArray(role.deviceFrom)) {
        for (const key of role.deviceFrom) devices.add(key);
      }
    }
    for (const key of devices) {
      const device = await this.models.registryDevice.get(workspaceId, key);
      if (!device?.agentTarget) {
        throw new BadRequest(
          `Device '${key}' is not in this workspace, or agents may not run on it`
        );
      }
    }

    const run = await this.models.planRun.create({
      workspaceId,
      name: plan.name,
      planDocId,
      spec: plan as never,
      goal,
      deviceKey,
      docId: body.docId ? String(body.docId) : null,
      blockId: body.blockId ? String(body.blockId) : null,
      createdBy: userId,
      steps: plan.steps.map(step => ({
        stepId: step.id,
        kind: step.kind,
        role: step.kind === 'agent' ? step.role : null,
      })),
    });
    this.logger.log(
      `plan run ${run.id} (${plan.name}) started in ${workspaceId} by ${userId}`
    );
    await this.advance(workspaceId, run.id);
    return await this.get(workspaceId, run.id);
  }

  async get(workspaceId: string, id: string): Promise<PlanRunDto> {
    const run = await this.models.planRun.get(workspaceId, id);
    if (!run) throw new NotFound('Plan run not found');
    return toPlanRunDto(run);
  }

  async list(
    workspaceId: string,
    filter: { docId?: string; limit?: number } = {}
  ): Promise<PlanRunDto[]> {
    return (await this.models.planRun.list(workspaceId, filter)).map(
      toPlanRunDto
    );
  }

  /** Runs stopped at a gate: what the person has to answer. */
  async waiting(workspaceId: string, by?: string): Promise<PlanRunDto[]> {
    const runs = await this.models.planRun.listWaiting(workspaceId);
    return runs
      .filter(run => ACTIVE.includes(run.status))
      .filter(run => !by || run.createdBy === by)
      .map(toPlanRunDto);
  }

  /**
   * Start whatever can start. Called whenever a step changed: at the start
   * of a run, when a job ends, when a gate is answered.
   */
  private async advance(workspaceId: string, runId: string): Promise<void> {
    // Starting a step can fail it (no such device any more), which changes
    // what comes next: look again until nothing moves.
    for (let pass = 0; pass < 50; pass++) {
      const run = await this.models.planRun.get(workspaceId, runId);
      if (!run || !ACTIVE.includes(run.status)) return;
      const { plan } = planNow(run);
      if (await this.matchSteps(run, plan)) continue;
      const rows = new Map(run.steps.map(row => [row.stepId, row]));
      const status: Record<string, StepStatus> = {};
      for (const row of run.steps)
        status[row.stepId] = row.status as StepStatus;

      const failed = run.steps.find(row => row.status === 'failed');
      if (failed) {
        await this.finish(
          run,
          'failed',
          `Step ${failed.stepId} failed: ${failed.error ?? 'no reason given'}`
        );
        return;
      }
      if (plan.steps.every(step => status[step.id] === 'done')) {
        await this.finish(run, 'done');
        return;
      }

      let moved = false;
      for (const step of readySteps(plan, status)) {
        const row = rows.get(step.id);
        if (!row) continue;
        moved =
          (step.kind === 'gate'
            ? await this.openGate(run, step, row)
            : await this.startAgent(run, plan, step, row)) || moved;
      }
      if (moved) continue;

      const waits = run.steps.some(row => row.status === 'waiting');
      const runs = run.steps.some(row => row.status === 'running');
      const next = waits && !runs ? 'waiting' : 'running';
      if (next !== run.status) {
        await this.models.planRun.moveRun(run.id, ACTIVE, { status: next });
      }
      return;
    }
    this.logger.error(`plan run ${runId} kept moving after 50 passes`);
  }

  /**
   * Make the run's stored steps those of the plan as it now stands: a split
   * that was accepted adds its pieces, one that was sent back takes them
   * away again. True when something changed.
   */
  private async matchSteps(
    run: PlanRunWithSteps,
    plan: Plan
  ): Promise<boolean> {
    const have = new Set(run.steps.map(row => row.stepId));
    const want = new Set(plan.steps.map(step => step.id));
    const gained = plan.steps.filter(step => !have.has(step.id));
    const lost = run.steps.filter(row => !want.has(row.stepId));
    if (gained.length === 0 && lost.length === 0) return false;
    for (const row of lost) {
      if (row.status !== 'running' || !row.jobId) continue;
      // Its step is gone from under it.
      await this.jobs
        .cancel(run.workspaceId, row.jobId)
        .catch(err =>
          this.logger.warn(`couldn't cancel job ${row.jobId}: ${err}`)
        );
    }
    await this.models.planRun.removeSteps(
      run.id,
      lost.map(row => row.stepId)
    );
    await this.models.planRun.addSteps(
      run.id,
      gained.map(step => ({
        stepId: step.id,
        kind: step.kind,
        role: step.kind === 'agent' ? step.role : null,
      }))
    );
    this.logger.log(
      `plan run ${run.id}: steps now ${plan.steps.map(s => s.id).join(', ')}`
    );
    return true;
  }

  /**
   * Where a role's next run goes. A role that names devices to choose from
   * gets one with a runner listening, the least busy for what it can take;
   * with none listening, the run's own device, where the job waits.
   */
  private async deviceFor(
    run: PlanRunWithSteps,
    role: PlanRole
  ): Promise<string> {
    if (!role.deviceFrom) return role.device ?? run.deviceKey;
    try {
      const all = await this.models.registryDevice.list(run.workspaceId, {
        agentTarget: true,
      });
      const named = role.deviceFrom;
      const candidates =
        named === 'any'
          ? // Not a device only admins may use, unless the plan names it.
            all.filter(device => !device.adminOnly)
          : named.flatMap(key => all.filter(device => device.key === key));
      const now = Date.now();
      const alive = candidates.filter(
        device =>
          device.runnerSeenAt &&
          now - device.runnerSeenAt.getTime() < RUNNER_ALIVE_MS
      );
      if (alive.length === 0) return run.deviceKey;
      const loads = await this.models.planRun.deviceLoads(run.workspaceId);
      const busy = (device: (typeof alive)[number]) =>
        (loads[device.key] ?? 0) / Math.max(1, device.maxJobs ?? 1);
      // The first of the least busy: the order the plan gave, else by key.
      return alive.reduce((best, device) =>
        busy(device) < busy(best) ? device : best
      ).key;
    } catch (err) {
      this.logger.warn(`plan run ${run.id}: couldn't choose a device: ${err}`);
      return run.deviceKey;
    }
  }

  /** Queue an agent step's job. False when another caller took the step. */
  private async startAgent(
    run: PlanRunWithSteps,
    plan: Plan,
    step: AgentStep,
    row: PlanStepRun
  ): Promise<boolean> {
    const took = await this.models.planRun.moveStep(row.id, 'pending', {
      status: 'running',
      attempt: { increment: 1 },
      startedAt: new Date(),
      finishedAt: null,
    });
    if (!took) return false;

    const role = plan.roles[step.role];
    const documents: Record<string, string> = {};
    for (const name of step.reads) {
      const from = producer(plan, name);
      documents[name] =
        run.steps.find(other => other.stepId === from?.id)?.output ?? '';
    }
    // What the step follows: the job of the first step it needs.
    const parentJobId =
      step.needs
        .map(need => run.steps.find(other => other.stepId === need)?.jobId)
        .find(Boolean) ?? null;
    // Code passes on as branches: this step's own, and those it builds on.
    const work = stepWork(plan, step, run.id, run.steps);
    try {
      const job = await this.jobs.enqueue(
        run.workspaceId,
        run.createdBy,
        await this.deviceFor(run, role),
        {
          agentId: `plan:${plan.name}:${role.name}`,
          agentName: `${plan.name}: ${role.name}`,
          title: `${role.name}: ${run.goal.split('\n')[0]}`.slice(0, 200),
          instructions: stepInstructions(
            plan,
            step,
            splitInstructions(plan, step)
          ),
          context: stepContext(step, {
            goal: run.goal,
            documents,
            feedback: row.feedback,
            // Sent back, it works from what it wrote before.
            previous: row.feedback || row.error ? row.output : null,
            problem: row.error,
            // A check that sent work back retests what it objected to.
            retest: step.check ? row.objections : null,
          }),
          model: role.profile,
          access: role.access,
          skills: role.skills,
          maxCostUsd: role.maxCostUsd ?? undefined,
          // The note the run is on, so the run shows there. Not its tasks:
          // the plan run, not one step of it, says when the task is done.
          docId: run.docId ?? undefined,
          blockId: run.blockId ?? undefined,
        },
        {
          plan: {
            runId: run.id,
            stepId: step.id,
            parentJobId,
            work: work as unknown as Prisma.InputJsonValue | null,
          },
        }
      );
      await this.models.planRun.updateStep(row.id, { jobId: job.id });
      this.logger.log(
        `plan run ${run.id}: step ${step.id} queued as job ${job.id}`
      );
    } catch (err) {
      await this.models.planRun.updateStep(row.id, {
        status: 'failed',
        error: `Couldn't queue its run: ${(err as Error).message}`,
        finishedAt: new Date(),
      });
    }
    return true;
  }

  /** Stop at a gate: show the person what to decide on, and tell them. */
  private async openGate(
    run: PlanRunWithSteps,
    step: GateStep,
    row: PlanStepRun
  ): Promise<boolean> {
    const took = await this.models.planRun.moveStep(row.id, 'pending', {
      status: 'waiting',
      attempt: { increment: 1 },
      output: null,
      startedAt: new Date(),
      finishedAt: null,
    });
    if (!took) return false;
    const { plan } = planNow(run);
    await this.showInNote(
      run,
      step.shows.map(name => ({
        name,
        text:
          run.steps.find(other => other.stepId === producer(plan, name)?.id)
            ?.output ?? '',
      }))
    );
    this.notify(push =>
      push.planNotice(
        run,
        `${step.id}:${row.attempt + 1}`,
        `${step.question} (${step.options.map(o => o.label).join(' / ')})`
      )
    );
    this.logger.log(`plan run ${run.id}: waiting at gate ${step.id}`);
    return true;
  }

  /**
   * Put documents under the block the run was started from, each folded
   * under a line with its name, so they can be read where the task is (and
   * on the phone). Best effort: the run does not depend on it.
   */
  private async showInNote(
    run: PlanRunWithSteps,
    documents: { name: string; text: string }[]
  ) {
    if (!this.writer || !run.docId || !run.blockId || !documents.length) return;
    try {
      await this.writer.insertUnderBlock(
        run.workspaceId,
        run.docId,
        run.blockId,
        documents.map(document => ({
          text: `${run.name}: ${document.name}`,
          children: document.text
            .split(/\r?\n/)
            .map(line => line.trimEnd())
            .filter(Boolean)
            .slice(0, MAX_NOTE_LINES),
        })),
        run.createdBy
      );
    } catch (err) {
      this.logger.warn(
        `plan run ${run.id}: couldn't write its documents to the note: ${err}`
      );
    }
  }

  private notify(send: (push: AgentPushService) => Promise<void>) {
    if (!this.push) return;
    send(this.push).catch(err => this.logger.warn(`plan push failed: ${err}`));
  }

  /** End a run, stopping the step jobs still going. */
  private async finish(
    run: PlanRunWithSteps,
    status: 'done' | 'failed' | 'stopped',
    error: string | null = null
  ) {
    const ended = await this.models.planRun.moveRun(run.id, ACTIVE, {
      status,
      error,
      finishedAt: new Date(),
    });
    if (!ended) return;
    this.logger.log(`plan run ${run.id} ${status}${error ? `: ${error}` : ''}`);
    if (status !== 'done') {
      for (const row of run.steps) {
        if (row.status !== 'running' || !row.jobId) continue;
        await this.jobs
          .cancel(run.workspaceId, row.jobId)
          .catch(err =>
            this.logger.warn(`couldn't cancel job ${row.jobId}: ${err}`)
          );
      }
      // The step that failed has its own error; these ended with the run.
      await this.models.planRun.closeOpenSteps(
        run.id,
        status === 'stopped' ? 'Stopped with the run' : 'The run failed'
      );
    }
    // Stopping it was the person's own doing.
    if (status === 'stopped') return;
    this.notify(push =>
      push.planNotice(
        run,
        status,
        status === 'done' ? 'Every step is done.' : (error ?? 'It failed.'),
        status === 'done' ? 'medium' : 'high'
      )
    );
  }

  /** A step's job ended: take its document, or send it round again. */
  @OnEvent('registry.job.finished')
  async onJobFinished(event: Events['registry.job.finished']) {
    const row = await this.models.planRun.findStepByJob(event.jobId);
    if (!row) {
      await this.answerHandOff(event);
      return;
    }
    if (row.status !== 'running') return;
    const run = row.planRun;
    if (!ACTIVE.includes(run.status)) return;
    const stored = await this.models.planRun.get(run.workspaceId, run.id);
    if (!stored) return;
    const { plan } = planNow(stored);
    const step = plan.steps.find(s => s.id === row.stepId);
    if (!step || step.kind !== 'agent') return;

    if (event.status === 'moved') {
      // The run went on as another job, on another device.
      const job = await this.models.registryJob.get(
        run.workspaceId,
        event.jobId
      );
      if (job?.movedTo) {
        await this.models.planRun.updateStep(row.id, { jobId: job.movedTo });
      }
      return;
    }
    if (event.status === 'cancelled') {
      // Someone stopped the step's run: the plan run stops with it.
      await this.models.planRun.moveStep(row.id, 'running', {
        status: 'failed',
        error: 'Its run was cancelled',
        finishedAt: new Date(),
      });
      const whole = await this.models.planRun.get(run.workspaceId, run.id);
      if (whole) {
        await this.finish(whole, 'stopped', `Step ${step.id} was cancelled`);
      }
      return;
    }

    const document = (event.result ?? '').trim();
    let problem: string | null = null;
    // What it did to the repo is checked first, and whatever else happened:
    // work outside its lane is never handed on.
    const job = await this.models.registryJob.get(run.workspaceId, event.jobId);
    const work = (job?.work ?? null) as StepWork | null;
    const done = workDone(job?.changes);
    const rejected = work ? workProblem(work, done) : null;
    // Its branch has work when this run committed some, or went on from a
    // branch that already had.
    const branch =
      work?.branch && (done.commits > 0 || (!work.fresh && row.branch))
        ? work.branch
        : null;
    if (rejected) {
      problem = rejected;
    } else if (event.status !== 'done') {
      problem = `Its run failed: ${event.error ?? 'no reason given'}`;
    } else if (!document) {
      problem = `Your run ended without the document "${step.produces}". Write it as your final message.`;
    } else {
      const missing = missingSections(document, step.sections);
      if (missing.length) {
        problem = `The document "${step.produces}" is missing these headings: ${missing.map(s => `"${s}"`).join(', ')}. Write it again in full, with all of them.`;
      }
    }

    // A document that splits the work has to say so in a form to follow.
    if (!problem) problem = splitProblem(plan, step, document);

    // A check that failed the work sends it back instead of finishing.
    const verdict =
      !problem && step.check ? readVerdict(document, step.check) : null;
    if (verdict && 'problem' in verdict) problem = verdict.problem;
    if (verdict && 'pass' in verdict && !verdict.pass) {
      await this.sendBackFromCheck(
        run,
        plan,
        step,
        row,
        document,
        verdict.fixes
      );
      await this.advance(run.workspaceId, run.id);
      return;
    }

    if (!problem) {
      await this.models.planRun.moveStep(row.id, 'running', {
        status: 'done',
        output: document,
        feedback: null,
        error: null,
        branch,
        discard: false,
        // A check that passed has nothing left to retest.
        ...(step.check ? { objections: null } : {}),
        finishedAt: new Date(),
      });
    } else if (row.attempt <= step.retries) {
      // Round again, told what was wrong.
      await this.models.planRun.moveStep(row.id, 'running', {
        status: 'pending',
        error: problem,
        // Its branch is kept only when the run ended normally and its changes
        // passed: a run that died may have left work nobody checked.
        discard: !!rejected || event.status !== 'done',
        ...(document ? { output: document } : {}),
      });
    } else {
      await this.models.planRun.moveStep(row.id, 'running', {
        status: 'failed',
        error: problem,
        finishedAt: new Date(),
      });
    }
    await this.advance(run.workspaceId, run.id);
  }

  /**
   * A check failed the work: each step it names goes round again with what
   * the check said, and everything built on those steps (the check too)
   * runs again after. Out of rounds, the plan run fails with the verdict.
   */
  private async sendBackFromCheck(
    run: { id: string; workspaceId: string },
    plan: Plan,
    step: AgentStep,
    row: PlanStepRun,
    document: string,
    fixes: Record<string, string>
  ): Promise<void> {
    const check = step.check;
    if (!check) return;
    const targets = Object.keys(fixes);
    if (row.rounds >= check.rounds) {
      await this.models.planRun.moveStep(row.id, 'running', {
        status: 'failed',
        output: document,
        error: `Still failing after ${check.rounds} round${check.rounds === 1 ? '' : 's'} of fixes (${targets.join(', ')}). Its last verdict is its document.`,
        finishedAt: new Date(),
      });
      return;
    }
    // Only this caller sends back: a second report of the same job is late.
    // Its verdict is kept apart from its document, which the reset below
    // clears: when it runs again, it retests these objections first.
    const took = await this.models.planRun.moveStep(row.id, 'running', {
      status: 'pending',
      rounds: { increment: 1 },
      objections: document,
    });
    if (!took) return;
    this.logger.log(
      `plan run ${run.id}: check ${step.id} sent back ${targets.join(', ')}`
    );
    const after = new Set(targets.flatMap(target => dependents(plan, target)));
    for (const target of targets) after.delete(target);
    // A step built on what is being fixed may still be going: it is working
    // from code that is about to change.
    const whole = await this.models.planRun.get(run.workspaceId, run.id);
    for (const other of whole?.steps ?? []) {
      if (
        other.jobId &&
        other.status === 'running' &&
        (after.has(other.stepId) || targets.includes(other.stepId))
      ) {
        await this.jobs.cancel(run.workspaceId, other.jobId).catch(() => {});
      }
    }
    await this.models.planRun.resetSteps(run.id, [...after], {
      keepOutput: false,
    });
    for (const target of targets) {
      await this.models.planRun.resetSteps(run.id, [target], {
        keepOutput: true,
        feedback: checkFeedback(step.id, fixes[target]),
      });
    }
  }

  /** The person's answer at a gate. Only who started the run may give it. */
  async answer(
    workspaceId: string,
    runId: string,
    stepId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<PlanRunDto> {
    const run = await this.models.planRun.get(workspaceId, runId);
    if (!run) throw new NotFound('Plan run not found');
    if (run.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run answers its gates.'
      );
    }
    if (!ACTIVE.includes(run.status)) {
      throw new BadRequest(`This run is ${run.status}`);
    }
    const { plan } = planNow(run);
    const step = plan.steps.find(s => s.id === stepId);
    const row = run.steps.find(r => r.stepId === stepId);
    if (!step || step.kind !== 'gate' || !row) {
      throw new NotFound(`No gate '${stepId}' in this run`);
    }
    if (row.status !== 'waiting') {
      throw new BadRequest(`Gate '${stepId}' is not waiting for an answer`);
    }
    const said = String(body.option ?? '')
      .trim()
      .toLowerCase();
    const option = step.options.find(o => o.label.toLowerCase() === said);
    if (!option) {
      throw new BadRequest(
        `Pick one of: ${step.options.map(o => o.label).join(', ')}`
      );
    }
    const words = String(body.text ?? '')
      .trim()
      .slice(0, MAX_GOAL);
    const took = await this.models.planRun.moveStep(row.id, 'waiting', {
      status: 'done',
      output: words ? `${option.label}: ${words}` : option.label,
      finishedAt: new Date(),
    });
    if (!took) throw new BadRequest(`Gate '${stepId}' was answered already`);
    this.logger.log(
      `plan run ${run.id}: gate ${stepId} answered "${option.label}"`
    );

    const action = option.action;
    if (action.does === 'stop') {
      await this.finish(run, 'stopped', `Stopped at ${stepId}`);
    } else if (action.does === 'redo') {
      // The step goes round again with the person's words; what was built
      // on it (this gate too) waits for the new version.
      const after = dependents(plan, action.step);
      await this.models.planRun.resetSteps(run.id, after, {
        keepOutput: false,
      });
      await this.models.planRun.resetSteps(run.id, [action.step], {
        keepOutput: true,
        feedback: words || option.label,
      });
    }
    await this.advance(workspaceId, run.id);
    return await this.get(workspaceId, run.id);
  }

  /** Stop a run: its going steps are cancelled and nothing more starts. */
  async stop(
    workspaceId: string,
    runId: string,
    userId: string
  ): Promise<PlanRunDto> {
    const run = await this.models.planRun.get(workspaceId, runId);
    if (!run) throw new NotFound('Plan run not found');
    await this.finish(run, 'stopped', 'Stopped by hand');
    this.logger.log(`plan run ${run.id} stopped by ${userId}`);
    return await this.get(workspaceId, runId);
  }
}
