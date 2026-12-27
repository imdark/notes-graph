import { LiveData, Service } from '@notesgraph/infra';

import { FetchService, type WorkspaceServerService } from '../../cloud';
import type { FetchInit } from '../../cloud/services/fetch';
import { isDemoMode } from '../../demo-mode/demo-mode';
import {
  DEMO_PLAN_TEMPLATE,
  demoPlanRuns,
} from '../../demo-mode/demo-server-data';
import type { WorkspaceService } from '../../workspace';
import type { RegistryDevice } from './fleet';

/**
 * Plans: several agents on one task, each in a role, run by the server's
 * conductor (docs/reference/plans.md). A plan run is a group of agent runs,
 * one per step, that stops at each gate for the person who started it.
 * This is the app's side: start one, see how it stands, answer a gate.
 */

export type PlanRunStatus =
  | 'running'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'stopped';
export type PlanStepStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'done'
  | 'failed';

/**
 * A step as a plan draws it: what it waits on and where it can send work
 * back to. A plan nobody has run has these; a run's steps add their state.
 */
export interface PlanStepShape {
  id: string;
  kind: 'agent' | 'gate';
  role: string | null;
  /** The name of an agent step's document, as a gate's `shows` has it. */
  produces?: string;
  needs: string[];
  /** The lanes its role may change files in; empty when it changes none. */
  writes?: string[];
  /** For a check: the steps it may send back, and how many times. */
  sendsBack?: string[];
  maxRounds?: number;
  /** For a gate: what it asks, its options, the documents to read. */
  question?: string;
  options?: string[];
  shows?: string[];
  /** For a gate: the steps its options can send back. */
  redoes?: string[];
}

export interface PlanStep extends PlanStepShape {
  status: PlanStepStatus;
  attempt: number;
  /** The agent run carrying the step out now, or last. */
  jobId: string | null;
  /** An agent step's document; a gate's answer. */
  output: string | null;
  error: string | null;
  /** The branch an accepted step's code is on. */
  branch: string | null;
  /** For a check: how many times it has sent work back. */
  rounds?: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PlanRun {
  id: string;
  name: string;
  status: PlanRunStatus;
  error: string | null;
  goal: string;
  deviceKey: string;
  docId: string | null;
  blockId: string | null;
  planDocId: string | null;
  createdBy: string;
  createdAt: number | null;
  finishedAt: number | null;
  steps: PlanStep[];
  /** Steps of the plan that had no work to do and did not run. */
  skipped?: string[];
}

export interface PlanTemplate {
  id: string;
  name: string;
  description: string;
  /** Its steps, to draw; absent from a server that predates the graph. */
  steps?: PlanStepShape[];
}

export interface StartPlanInput {
  /** What the plan is to do: the task, in the person's words. */
  goal: string;
  deviceKey: string;
  /** One of these says which plan. */
  template?: string;
  planDocId?: string;
  /** The note item the run is started on, so it shows there. */
  docId?: string;
  blockId?: string;
}

/** Which plan an estimate is for: the same as starting one names. */
export type PlanEstimateInput = Pick<StartPlanInput, 'template' | 'planDocId'>;

/** What a run of a plan is likely to cost, from the server's past runs. */
export interface PlanCostEstimate {
  plan: string;
  /** Agent steps in the plan as written. */
  steps: number;
  roles: {
    role: string;
    steps: number;
    samples: number;
    medianUsd: number | null;
    from: 'plan' | 'other-plans' | null;
  }[];
  /** Each agent step once at its role's past median; null with none known. */
  onePassUsd: number | null;
  /** Roles with no past cost, left out of `onePassUsd`. */
  unknownRoles: string[];
  pastRuns: { count: number; medianUsd: number; maxUsd: number } | null;
  splits: boolean;
}

const usd = (value: number) =>
  value < 0.01 ? 'under $0.01' : `$${value.toFixed(2)}`;

const listed = (names: string[]) =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The estimate in sentences, for the dialog shown before a run starts. */
export function planCostText(estimate: PlanCostEstimate): string {
  const lines: string[] = [];
  if (estimate.onePassUsd === null) {
    lines.push(
      `No cost estimate yet: the estimate comes from what ${listed(estimate.unknownRoles)} cost on earlier runs, and none of them has run with a cost recorded. Once this plan has run, the next start shows one.`
    );
  } else {
    const counted =
      estimate.steps -
      estimate.roles
        .filter(role => role.medianUsd === null)
        .reduce((sum, role) => sum + role.steps, 0);
    const sum =
      estimate.onePassUsd < 0.01
        ? 'Under $0.01'
        : `About ${usd(estimate.onePassUsd)}`;
    lines.push(
      `${sum} for ${plural(counted, 'agent step')}, each run once at the middle of what its role cost before.`
    );
    if (estimate.unknownRoles.length) {
      lines.push(
        `No past cost for ${listed(estimate.unknownRoles)}, so ${estimate.unknownRoles.length === 1 ? 'its' : 'their'} steps are not counted.`
      );
    }
    const borrowed = estimate.roles
      .filter(role => role.from === 'other-plans')
      .map(role => role.role);
    if (borrowed.length) {
      lines.push(`The cost for ${listed(borrowed)} is from other plans.`);
    }
    lines.push(
      estimate.splits
        ? 'A retry, work sent back, or a step that splits into more costs extra.'
        : 'A retry or work sent back costs extra.'
    );
  }
  if (estimate.pastRuns) {
    const { count, medianUsd, maxUsd } = estimate.pastRuns;
    lines.push(
      count === 1
        ? `Its one finished run cost ${usd(medianUsd)}.`
        : `Its last ${count} finished runs cost ${usd(medianUsd)} in the middle and ${usd(maxUsd)} at most.`
    );
  }
  return lines.join(' ');
}

export const planRunActive = (run: Pick<PlanRun, 'status'>) =>
  run.status === 'running' || run.status === 'waiting';

/** A gate waiting for an answer, with the run it stops. */
export interface WaitingGate {
  run: PlanRun;
  step: PlanStep;
  /** The documents the person reads to decide, by name. */
  documents: { name: string; text: string }[];
}

/** The gates `runs` are stopped at, each with the documents it shows. */
export function waitingGates(runs: PlanRun[]): WaitingGate[] {
  return runs.flatMap(run =>
    run.status !== 'waiting'
      ? []
      : run.steps
          .filter(step => step.kind === 'gate' && step.status === 'waiting')
          .map(step => ({
            run,
            step,
            documents: (step.shows ?? []).map(name => ({
              name,
              text:
                run.steps.find(
                  other =>
                    other.kind === 'agent' &&
                    (other.produces ?? other.id) === name
                )?.output ?? '',
            })),
          }))
  );
}

/** "3 of 7 steps", and the step going or waiting now. */
export function planProgress(run: PlanRun): {
  done: number;
  total: number;
  now: string | null;
} {
  const done = run.steps.filter(step => step.status === 'done').length;
  const now = run.steps
    .filter(step => step.status === 'running' || step.status === 'waiting')
    .map(step => step.id);
  return {
    done,
    total: run.steps.length,
    now: now.length ? now.join(', ') : null,
  };
}

/**
 * Where a plan started from the app runs unless its roles say otherwise:
 * the cloud runner when it is up, else the first device agents may run on
 * that is not down. Null when there is none.
 */
export function planDevice(
  devices: Pick<RegistryDevice, 'key' | 'agentTarget'>[],
  down: ReadonlySet<string>
): string | null {
  const targets = devices.filter(device => device.agentTarget);
  const up = targets.filter(device => !down.has(device.key));
  return (
    up.find(device => device.key === 'cloud')?.key ??
    up[0]?.key ??
    targets[0]?.key ??
    null
  );
}

/** How often the runs are read again while something shows them. */
const REFRESH_MS = 15_000;

export class PlansService extends Service {
  constructor(
    private readonly workspaceServerService: WorkspaceServerService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  readonly runs$ = new LiveData<PlanRun[]>([]);
  /** The runs stopped at a gate that this person started, so may answer. */
  readonly waiting$ = new LiveData<PlanRun[]>([]);
  readonly templates$ = new LiveData<PlanTemplate[]>([]);
  readonly loaded$ = new LiveData<boolean>(false);
  /** Why the runs couldn't be loaded (a local workspace, an older server). */
  readonly error$ = new LiveData<string | null>(null);

  private timer: ReturnType<typeof setInterval> | null = null;
  private watchers = 0;

  /** Keep the runs fresh while something shows them; returns the stop. */
  watch(): () => void {
    this.watchers += 1;
    if (this.watchers === 1) {
      this.revalidate().catch(() => {});
      this.timer = setInterval(() => {
        this.revalidate().catch(() => {});
      }, REFRESH_MS);
    }
    return () => {
      this.watchers -= 1;
      if (this.watchers === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  private get workspaceId(): string {
    const id = this.workspaceService.workspace?.id;
    if (!id) throw new Error('No workspace is open');
    return id;
  }

  private fetchService(): FetchService {
    const server = this.workspaceServerService.server;
    if (!server) {
      throw new Error('Plans run on a server, and this workspace is local.');
    }
    return server.scope.get(FetchService);
  }

  private async json<T>(path: string, init: FetchInit = {}): Promise<T> {
    const response = await this.fetchService().fetchRaw(
      `/api/plans/workspaces/${this.workspaceId}${path}`,
      {
        ...init,
        headers: { 'Content-Type': 'application/json', ...init.headers },
      }
    );
    const text = await response.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: an older server without plans answers with its app page.
      throw new Error(
        response.ok || response.status === 404
          ? 'This server has no plans yet.'
          : text.slice(0, 200)
      );
    }
    if (!response.ok) {
      throw new Error(
        (body as { message?: string } | null)?.message ?? text.slice(0, 200)
      );
    }
    return body as T;
  }

  async revalidate(): Promise<PlanRun[]> {
    // The demo workspace is local: it shows made-up plan runs instead.
    if (isDemoMode()) {
      const runs = demoPlanRuns(Date.now());
      this.runs$.setValue(runs);
      this.waiting$.setValue([]);
      this.error$.setValue(null);
      this.loaded$.setValue(true);
      return runs;
    }
    try {
      const [{ runs }, waiting] = await Promise.all([
        this.json<{ runs: PlanRun[] }>('/runs?limit=30'),
        this.json<{ runs: PlanRun[] }>('/runs/waiting?mine=1'),
      ]);
      this.runs$.setValue(runs);
      this.waiting$.setValue(waiting.runs);
      this.error$.setValue(null);
      return runs;
    } catch (err) {
      this.error$.setValue(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      this.loaded$.setValue(true);
    }
  }

  private replace(run: PlanRun) {
    const list = this.runs$.value;
    this.runs$.setValue(
      list.some(other => other.id === run.id)
        ? list.map(other => (other.id === run.id ? run : other))
        : [run, ...list]
    );
    // An answered or stopped run no longer waits; the next read adds any new.
    this.waiting$.setValue(
      this.waiting$.value.flatMap(other =>
        other.id !== run.id ? [other] : run.status === 'waiting' ? [run] : []
      )
    );
  }

  /** The plans the server ships. Kept, so a menu can list them at once. */
  async loadTemplates(): Promise<PlanTemplate[]> {
    if (isDemoMode()) {
      this.templates$.setValue([DEMO_PLAN_TEMPLATE]);
      return [DEMO_PLAN_TEMPLATE];
    }
    const { templates } = await this.json<{ templates: PlanTemplate[] }>(
      '/templates'
    );
    this.templates$.setValue(templates);
    return templates;
  }

  /** What a run of a plan is likely to cost. Starts nothing. */
  async estimate(input: PlanEstimateInput): Promise<PlanCostEstimate> {
    const { estimate } = await this.json<{ estimate: PlanCostEstimate }>(
      '/estimate',
      { method: 'POST', body: JSON.stringify(input) }
    );
    return estimate;
  }

  async start(input: StartPlanInput): Promise<PlanRun> {
    const { run } = await this.json<{ run: PlanRun }>('/runs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    this.replace(run);
    return run;
  }

  /** Answer a gate: one of its options, and words for a step sent back. */
  async answer(
    runId: string,
    stepId: string,
    option: string,
    text?: string
  ): Promise<PlanRun> {
    const { run } = await this.json<{ run: PlanRun }>(
      `/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/answer`,
      {
        method: 'POST',
        body: JSON.stringify({
          option,
          ...(text?.trim() ? { text: text.trim() } : {}),
        }),
      }
    );
    this.replace(run);
    return run;
  }

  async stop(runId: string): Promise<PlanRun> {
    const { run } = await this.json<{ run: PlanRun }>(
      `/runs/${encodeURIComponent(runId)}/stop`,
      { method: 'POST', body: '{}' }
    );
    this.replace(run);
    return run;
  }
}
