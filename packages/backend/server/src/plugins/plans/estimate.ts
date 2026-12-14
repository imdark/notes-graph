import type { Plan } from './spec';

/**
 * What a plan run is likely to cost, before it starts: built from what the
 * plan's roles cost in their past step runs, and what past runs of the same
 * plan cost in all. Plain arithmetic over numbers the service reads.
 */

export interface RoleCost {
  role: string;
  /** The plan's agent steps this role takes. */
  steps: number;
  /** Past step runs the figure rests on. */
  samples: number;
  /** The middle of those runs' costs (USD); null with none. */
  medianUsd: number | null;
  /**
   * Where the samples came from: this plan's own runs of the role, or
   * (with none) runs of a role of the same name in another plan.
   */
  from: 'plan' | 'other-plans' | null;
}

export interface PlanCostEstimate {
  plan: string;
  /** Agent steps in the plan as written. */
  steps: number;
  roles: RoleCost[];
  /**
   * Each agent step run once at its role's median. Leaves out the roles in
   * `unknownRoles`; null when no role has a past cost.
   */
  onePassUsd: number | null;
  /** Roles with no past cost, whose steps `onePassUsd` leaves out. */
  unknownRoles: string[];
  /** Past runs of this plan that finished, by what they cost in all. */
  pastRuns: { count: number; medianUsd: number; maxUsd: number } | null;
  /** A step of the plan can split into more steps once it runs. */
  splits: boolean;
}

export interface RoleSamples {
  costs: number[];
  from: 'plan' | 'other-plans' | null;
}

export function median(values: number[]): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const cents = (usd: number) => Math.round(usd * 100) / 100;

export function estimatePlanCost(
  plan: Plan,
  samples: Record<string, RoleSamples>,
  runTotals: number[]
): PlanCostEstimate {
  const agentSteps = plan.steps.filter(step => step.kind === 'agent');
  const stepsPerRole = new Map<string, number>();
  for (const step of agentSteps) {
    stepsPerRole.set(step.role, (stepsPerRole.get(step.role) ?? 0) + 1);
  }

  const roles: RoleCost[] = [...stepsPerRole].map(([role, steps]) => {
    const found = samples[role] ?? { costs: [], from: null };
    const middle = median(found.costs);
    return {
      role,
      steps,
      samples: found.costs.length,
      medianUsd: middle === null ? null : cents(middle),
      from: found.costs.length ? found.from : null,
    };
  });

  let onePass: number | null = null;
  for (const role of roles) {
    if (role.medianUsd === null) continue;
    onePass = (onePass ?? 0) + role.medianUsd * role.steps;
  }
  const onePassUsd = onePass === null ? null : cents(onePass);

  const totals = runTotals.filter(Number.isFinite);
  const middleRun = median(totals);
  return {
    plan: plan.name,
    steps: agentSteps.length,
    roles,
    onePassUsd,
    unknownRoles: roles
      .filter(role => role.medianUsd === null)
      .map(role => role.role),
    pastRuns:
      middleRun === null
        ? null
        : {
            count: totals.length,
            medianUsd: cents(middleRun),
            maxUsd: cents(Math.max(...totals)),
          },
    splits: agentSteps.some(step => step.split !== null),
  };
}
