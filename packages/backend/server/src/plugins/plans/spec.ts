import { load } from 'js-yaml';

/**
 * A plan: several agents working one task, each in a role, in the order and
 * under the rules the plan gives. It is written as YAML (in a note titled
 * "Plan: <name>", or shipped as a template) and read here into a checked
 * shape the conductor can run without second-guessing.
 *
 *   name: Software factory
 *   roles:
 *     researcher:
 *       access: read
 *       instructions: Map the code...
 *   steps:
 *     - id: research
 *       role: researcher
 *     - id: story
 *       role: story-writer
 *       reads: [research]
 *     - id: approve
 *       gate: user
 *       shows: [story]
 *       options:
 *         Approve: continue
 *         Change the story: redo story
 *         Stop: stop
 *
 * A step with no `needs` needs the step before it. Steps that need the same
 * steps run at the same time. Agents pass work on only as documents: a
 * step's document is its agent's final message, named by `produces` (the
 * step's id unless given), and a later step sees the ones it `reads`.
 */

export const PLAN_ACCESS = ['read', 'write', 'manage', 'full'] as const;
export type PlanAccess = (typeof PLAN_ACCESS)[number];

/** The runner profiles a role may run as (a registry job's `model`). */
export const PLAN_PROFILES = ['claude-code', 'workflow', 'research'] as const;
export type PlanProfile = (typeof PLAN_PROFILES)[number];

export interface PlanRole {
  name: string;
  /** What this agent is and does, ahead of every step it takes. */
  instructions: string;
  profile: PlanProfile;
  access: PlanAccess;
  skills: string[];
  maxCostUsd: number | null;
  /** The device its runs go to; the plan run's device unless given. */
  device: string | null;
}

export interface AgentStep {
  kind: 'agent';
  id: string;
  role: string;
  needs: string[];
  /** Documents of earlier steps handed to this one. */
  reads: string[];
  /** The name of the document this step's agent writes. */
  produces: string;
  /** Headings the document must have, or the step is sent back. */
  sections: string[];
  /** What to do in this step, after the role's own instructions. */
  instructions: string;
  /** Times it may be run again after failing, before the plan run fails. */
  retries: number;
}

/** What picking a gate's option does. */
export type GateAction =
  | { does: 'continue' }
  | { does: 'stop' }
  /** Send a step back with the person's words; what came after it reruns. */
  | { does: 'redo'; step: string };

export interface GateStep {
  kind: 'gate';
  id: string;
  needs: string[];
  /** Documents the person is shown to decide on. */
  shows: string[];
  question: string;
  options: { label: string; action: GateAction }[];
}

export type PlanStep = AgentStep | GateStep;

export interface Plan {
  name: string;
  description: string;
  roles: Record<string, PlanRole>;
  steps: PlanStep[];
}

export class PlanError extends Error {}

const MAX_STEPS = 40;
const MAX_ROLES = 20;
const MAX_TEXT = 20_000;
const ID = /^[a-z][a-z0-9-]{0,39}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function text(value: unknown, what: string, max = MAX_TEXT): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new PlanError(`${what} must be text`);
  if (value.length > max) {
    throw new PlanError(`${what} is over ${max} characters`);
  }
  return value.trim();
}

function id(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value)) {
    throw new PlanError(
      `${what} must be a short name in lower case (letters, digits, "-"), got ${JSON.stringify(value)}`
    );
  }
  return value;
}

function ids(value: unknown, what: string): string[] {
  if (value === undefined || value === null) return [];
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list)) throw new PlanError(`${what} must be a list`);
  return [...new Set(list.map(item => id(item, `${what}: each entry`)))];
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
  what: string
): T {
  if (value === undefined || value === null) return fallback;
  if (!allowed.includes(value as T)) {
    throw new PlanError(`${what} must be one of ${allowed.join(', ')}`);
  }
  return value as T;
}

function parseRole(name: string, raw: unknown): PlanRole {
  if (!isObject(raw)) throw new PlanError(`Role ${name} must be a mapping`);
  const what = `Role ${name}`;
  const instructions = text(raw.instructions, `${what}: instructions`);
  if (!instructions) throw new PlanError(`${what} has no instructions`);
  const cost = raw.maxCostUsd ?? raw.max_cost_usd;
  if (
    cost !== undefined &&
    cost !== null &&
    !(typeof cost === 'number' && cost > 0)
  ) {
    throw new PlanError(`${what}: maxCostUsd must be a number above 0`);
  }
  const skills = raw.skills ?? [];
  if (!Array.isArray(skills) || skills.some(s => typeof s !== 'string')) {
    throw new PlanError(`${what}: skills must be a list of names`);
  }
  return {
    name,
    instructions,
    profile: oneOf(
      raw.profile,
      PLAN_PROFILES,
      'claude-code',
      `${what}: profile`
    ),
    access: oneOf(raw.access, PLAN_ACCESS, 'read', `${what}: access`),
    skills: skills as string[],
    maxCostUsd: (cost as number | undefined) ?? null,
    device: text(raw.device, `${what}: device`, 200) || null,
  };
}

function parseAction(raw: unknown, what: string): GateAction {
  const said = typeof raw === 'string' ? raw.trim() : '';
  if (said === 'continue' || said === 'stop') return { does: said };
  const redo = /^redo\s+(\S+)$/.exec(said);
  if (redo) return { does: 'redo', step: id(redo[1], what) };
  throw new PlanError(
    `${what} must be "continue", "stop" or "redo <step>", got ${JSON.stringify(raw)}`
  );
}

function parseStep(raw: unknown, index: number, before: string[]): PlanStep {
  if (!isObject(raw))
    throw new PlanError(`Step ${index + 1} must be a mapping`);
  const stepId = id(raw.id, `Step ${index + 1}: id`);
  const what = `Step ${stepId}`;
  const needs =
    raw.needs === undefined
      ? before.slice(-1)
      : ids(raw.needs, `${what}: needs`);
  if (raw.gate !== undefined) {
    if (raw.gate !== 'user') {
      throw new PlanError(`${what}: the only gate is "user"`);
    }
    if (!isObject(raw.options) || Object.keys(raw.options).length < 2) {
      throw new PlanError(`${what}: a gate needs at least two options`);
    }
    return {
      kind: 'gate',
      id: stepId,
      needs,
      shows: ids(raw.shows, `${what}: shows`),
      question: text(raw.question, `${what}: question`, 500) || 'Go on?',
      options: Object.entries(raw.options).map(([label, action]) => ({
        label: label.trim().slice(0, 80),
        action: parseAction(action, `${what}: option ${label}`),
      })),
    };
  }
  const retries = raw.retries ?? 0;
  if (
    !Number.isInteger(retries) ||
    (retries as number) < 0 ||
    (retries as number) > 5
  ) {
    throw new PlanError(`${what}: retries must be a whole number from 0 to 5`);
  }
  const sections = raw.sections ?? [];
  if (!Array.isArray(sections) || sections.some(s => typeof s !== 'string')) {
    throw new PlanError(`${what}: sections must be a list of headings`);
  }
  return {
    kind: 'agent',
    id: stepId,
    role: id(raw.role, `${what}: role`),
    needs,
    reads: ids(raw.reads, `${what}: reads`),
    produces:
      raw.produces === undefined
        ? stepId
        : id(raw.produces, `${what}: produces`),
    sections: (sections as string[]).map(s => s.trim()).filter(Boolean),
    instructions: text(raw.instructions, `${what}: instructions`),
    retries: retries as number,
  };
}

/** Every step a step waits on, directly or through others. */
export function ancestors(plan: Pick<Plan, 'steps'>, stepId: string): string[] {
  const byId = new Map(plan.steps.map(step => [step.id, step]));
  const seen = new Set<string>();
  const walk = (current: string) => {
    for (const need of byId.get(current)?.needs ?? []) {
      if (seen.has(need)) continue;
      seen.add(need);
      walk(need);
    }
  };
  walk(stepId);
  return [...seen];
}

/** Every step that waits on a step, directly or through others. */
export function dependents(
  plan: Pick<Plan, 'steps'>,
  stepId: string
): string[] {
  return plan.steps
    .filter(step => ancestors(plan, step.id).includes(stepId))
    .map(step => step.id);
}

/** The step that writes a document. */
export function producer(
  plan: Pick<Plan, 'steps'>,
  document: string
): AgentStep | undefined {
  return plan.steps.find(
    (step): step is AgentStep =>
      step.kind === 'agent' && step.produces === document
  );
}

/** Read and check a plan written as YAML. Throws a PlanError that says what is wrong. */
export function parsePlan(source: string): Plan {
  let raw: unknown;
  try {
    raw = load(source);
  } catch (err) {
    throw new PlanError(
      `The plan is not valid YAML: ${(err as Error).message}`
    );
  }
  if (!isObject(raw)) throw new PlanError('The plan must be a mapping');
  const name = text(raw.name, 'name', 120);
  if (!name) throw new PlanError('The plan has no name');

  if (!isObject(raw.roles) || Object.keys(raw.roles).length === 0) {
    throw new PlanError('The plan has no roles');
  }
  if (Object.keys(raw.roles).length > MAX_ROLES) {
    throw new PlanError(`A plan has at most ${MAX_ROLES} roles`);
  }
  const roles: Record<string, PlanRole> = {};
  for (const [roleName, role] of Object.entries(raw.roles)) {
    roles[id(roleName, 'A role name')] = parseRole(roleName, role);
  }

  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new PlanError('The plan has no steps');
  }
  if (raw.steps.length > MAX_STEPS) {
    throw new PlanError(`A plan has at most ${MAX_STEPS} steps`);
  }
  const steps: PlanStep[] = [];
  for (const [index, rawStep] of raw.steps.entries()) {
    const step = parseStep(
      rawStep,
      index,
      steps.map(s => s.id)
    );
    if (steps.some(s => s.id === step.id)) {
      throw new PlanError(`Two steps are called ${step.id}`);
    }
    // A step waits only on steps written above it, so there is no cycle.
    for (const need of step.needs) {
      if (!steps.some(s => s.id === need)) {
        throw new PlanError(
          `Step ${step.id} needs ${need}, which is not a step above it`
        );
      }
    }
    steps.push(step);
  }

  const plan: Plan = {
    name,
    description: text(raw.description, 'description', 2000),
    roles,
    steps,
  };
  for (const step of steps) {
    const earlier = ancestors(plan, step.id);
    const documents = step.kind === 'agent' ? step.reads : step.shows;
    for (const document of documents) {
      const from = producer(plan, document);
      if (!from || !earlier.includes(from.id)) {
        throw new PlanError(
          `Step ${step.id} uses the document ${document}, which no step it waits on writes`
        );
      }
    }
    if (step.kind === 'agent') {
      if (!roles[step.role]) {
        throw new PlanError(
          `Step ${step.id} has the role ${step.role}, which the plan does not define`
        );
      }
      const twin = steps
        .slice(0, steps.indexOf(step))
        .find(
          other => other.kind === 'agent' && other.produces === step.produces
        );
      if (twin) {
        throw new PlanError(
          `Steps ${twin.id} and ${step.id} both write the document ${step.produces}`
        );
      }
      continue;
    }
    for (const option of step.options) {
      if (option.action.does !== 'redo') continue;
      const target = steps.find(
        s => s.id === (option.action as { step: string }).step
      );
      if (!target || target.kind !== 'agent' || !earlier.includes(target.id)) {
        throw new PlanError(
          `Step ${step.id}: "${option.label}" sends back ${option.action.step}, which is not an agent's step this gate waits on`
        );
      }
    }
  }
  return plan;
}

/** The YAML of a plan note: its first fenced block. */
export function planSourceOf(markdown: string): string | null {
  const fence = /```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)\r?\n```/.exec(markdown);
  return fence ? fence[1] : null;
}

export type StepStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed';

/** The steps that can start now: pending, with everything they need done. */
export function readySteps(
  plan: Pick<Plan, 'steps'>,
  status: Record<string, StepStatus>
): PlanStep[] {
  return plan.steps.filter(
    step =>
      (status[step.id] ?? 'pending') === 'pending' &&
      step.needs.every(need => status[need] === 'done')
  );
}

/** The headings a document was to have and does not. */
export function missingSections(
  document: string,
  sections: string[]
): string[] {
  const headings = new Set(
    document
      .split(/\r?\n/)
      .map(line => /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1])
      .filter((heading): heading is string => !!heading)
      .map(heading => heading.toLowerCase())
  );
  return sections.filter(section => !headings.has(section.toLowerCase()));
}

/** What an agent step's run is told to do: its role, then this step. */
export function stepInstructions(plan: Plan, step: AgentStep): string {
  const role = plan.roles[step.role];
  const parts = [
    `You are the ${role.name} in the plan "${plan.name}", one of several agents working the same task. Each has its own part; do yours and no one else's.`,
    role.instructions,
  ];
  if (step.instructions) parts.push(step.instructions);
  const sections = step.sections.length
    ? ` It must have these headings: ${step.sections.map(s => `"${s}"`).join(', ')}.`
    : '';
  parts.push(
    `Your final message is the document "${step.produces}": it is handed to the agents after you exactly as you write it, so make it complete and leave out talk about yourself.${sections} The other agents do not see anything else you say or do.`
  );
  return parts.join('\n\n');
}

export interface StepInput {
  /** What was asked for: the task. */
  goal: string;
  /** The documents the step reads, by name. */
  documents: Record<string, string>;
  /** What the person said when they sent this step back. */
  feedback?: string | null;
  /** The document this step wrote before it was sent back. */
  previous?: string | null;
  /** Why the conductor sent the step back itself. */
  problem?: string | null;
}

/** What an agent step's run is given to work from. */
export function stepContext(step: AgentStep, input: StepInput): string {
  const parts = [`# The task\n\n${input.goal.trim()}`];
  for (const name of step.reads) {
    parts.push(
      `# Document: ${name}\n\n${(input.documents[name] ?? '').trim() || '(empty)'}`
    );
  }
  if (input.previous) {
    parts.push(
      `# Your earlier version of "${step.produces}"\n\n${input.previous.trim()}`
    );
  }
  if (input.feedback) {
    parts.push(
      `# Sent back to you\n\nThe person read your earlier version and asked for a change. Their words:\n\n${input.feedback.trim()}`
    );
  }
  if (input.problem) {
    parts.push(`# Sent back to you\n\n${input.problem.trim()}`);
  }
  return parts.join('\n\n');
}
