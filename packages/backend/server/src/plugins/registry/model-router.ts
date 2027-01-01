/**
 * Picks the Claude model and effort a run starts on, from what the job asks
 * and which agent asks it. Before this every run took Claude Code's default
 * model at its default effort: a one-line "tag these notes" paid what a
 * multi-day refactor does, and a hard design task got no more thought than a
 * typo fix.
 *
 * Rules, not a model call: the decision is made on every claim, has to be
 * explainable in the run's transcript, and must not fail a run. Effort moves
 * first and the model second, because the newest models at lower effort often
 * match a bigger model at higher effort, and a run keeps one model throughout
 * (prompt caches are per model). See "Model router research (2026-11-19)" in
 * NotesGraph for the reasoning and prices behind the tiers.
 *
 * The person sets the model and effort for each kind of run on the Agents
 * page (saved in their user settings, `agentRoutes`); a kind they haven't
 * set uses DEFAULT_ROUTES. Effort defaults stop at medium: higher effort
 * cost more than it bought on most runs, and a task that needs it can ask.
 * For one run, `#model:sonnet` or `#effort:high` in the task's text wins
 * over both.
 */

/** Claude Code's aliases, so a run follows the CLI to each model's latest. */
export const ROUTER_MODELS = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export type RouterModel = (typeof ROUTER_MODELS)[number];

export const ROUTER_EFFORTS = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;
export type RouterEffort = (typeof ROUTER_EFFORTS)[number];

export type RouteTier = 'light' | 'standard' | 'code' | 'hard';

/** The kinds of run the router tells apart, each with its own default. */
export const ROUTE_KINDS = [
  'research',
  'code-hard',
  'code',
  'code-small',
  'notes-hard',
  'notes',
  'notes-chore',
] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

export interface RouteChoice {
  model: RouterModel;
  effort: RouterEffort;
}

/** The model and effort each kind of run gets when the person set none. */
export const DEFAULT_ROUTES: Record<RouteKind, RouteChoice> = {
  research: { model: 'opus', effort: 'medium' },
  'code-hard': { model: 'opus', effort: 'medium' },
  code: { model: 'opus', effort: 'medium' },
  'code-small': { model: 'sonnet', effort: 'medium' },
  'notes-hard': { model: 'opus', effort: 'medium' },
  notes: { model: 'sonnet', effort: 'medium' },
  'notes-chore': { model: 'haiku', effort: 'medium' },
};

const KIND_TIER: Record<RouteKind, RouteTier> = {
  research: 'hard',
  'code-hard': 'hard',
  code: 'code',
  'code-small': 'standard',
  'notes-hard': 'hard',
  notes: 'standard',
  'notes-chore': 'light',
};

export interface ModelRoute {
  model: RouterModel;
  effort: RouterEffort;
  /** Tried, in order, when the model is overloaded or unavailable. */
  fallbackModel?: RouterModel;
  kind: RouteKind;
  tier: RouteTier;
  /** Why, in a few words each, for the run's transcript. */
  reasons: string[];
}

export interface RouteInput {
  /** The agent kind: 'claude-code', 'workflow', 'research', 'video-editor'. */
  agent: string | null | undefined;
  /** Where the agent works: a checkout of the repo, or an empty directory. */
  workdir: 'repo' | 'job';
  /** The note item the run was started on. */
  context: string;
  /** The agent's standing instructions. */
  instructions: string;
  title?: string | null;
  /** The run's spending cap in USD, if it has one. */
  maxCostUsd?: number | null;
  /** What the person set on the Agents page, by kind of run. */
  saved?: Record<string, unknown> | null;
}

// Words that mark a task as more than a routine change. Matched on word
// starts, so "architect" covers "architecture".
const HARD_WORDS = [
  'research',
  'investigat',
  'architect',
  'design',
  'refactor',
  'migrat',
  'rewrite',
  'redesign',
  'debug',
  'diagnos',
  'root cause',
  'race condition',
  'deadlock',
  'performance',
  'perf ',
  'optimi',
  'security',
  'vulnerab',
  'concurren',
  'algorithm',
  'end-to-end',
  'from scratch',
  'across the',
  'whole app',
];

// Chores a short run does with a handful of tool calls.
const LIGHT_WORDS = [
  'tag',
  'rename',
  'retitle',
  'summari',
  'list ',
  'remind',
  'format',
  'translat',
  'spell',
  'typo',
  'reword',
  'move ',
  'link ',
  'archive',
  'clean up',
  'sort',
  'count',
  'look up',
  'check ',
];

// Code changes small enough that a mid-sized model at moderate effort does
// them as well as the biggest one.
const SMALL_CODE_WORDS = [
  'typo',
  'rename',
  'bump',
  'copy',
  'wording',
  'string',
  'label',
  'comment',
  'readme',
  'changelog',
  'version',
  'lint',
];

export interface RouteWords {
  hard: readonly string[];
  light: readonly string[];
  smallCode: readonly string[];
}

/** The lists as they are, for the audit to try them with a word left out. */
export const ROUTE_WORDS: RouteWords = {
  hard: HARD_WORDS,
  light: LIGHT_WORDS,
  smallCode: SMALL_CODE_WORDS,
};

/** Where a word starts in text, not inside another word. */
const mentions = (text: string, word: string) => {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[a-z0-9]/.test(text[at - 1])) return true;
  }
  return false;
};

const hits = (text: string, words: readonly string[]) =>
  words.filter(word => mentions(text, word)).map(word => word.trim());

const MODEL_TAG = /(?:^|\s)#model:([a-z0-9.-]+)/i;
const EFFORT_TAG = /(?:^|\s)#effort:([a-z]+)/i;

/** `#model:…` and `#effort:…` in the note item, when they name real ones. */
export function overridesIn(text: string): {
  model?: RouterModel;
  effort?: RouterEffort;
} {
  const model = MODEL_TAG.exec(text)?.[1]?.toLowerCase();
  const effort = EFFORT_TAG.exec(text)?.[1]?.toLowerCase();
  // A full ID (`claude-opus-…`) names the family as well as the alias does.
  const family = ROUTER_MODELS.find(
    name => model === name || model?.includes(`-${name}`)
  );
  return {
    ...(family ? { model: family } : {}),
    ...((ROUTER_EFFORTS as readonly string[]).includes(effort ?? '')
      ? { effort: effort as RouterEffort }
      : {}),
  };
}

/** Checkboxes and bullet items in the note item: a list is several tasks. */
const itemCount = (text: string) =>
  text.split('\n').filter(line => /^\s*(?:[-*+]|\d+\.|\[[ xX]\])\s/.test(line))
    .length;

const FALLBACK: Record<RouterModel, RouterModel | undefined> = {
  fable: 'opus',
  opus: 'sonnet',
  sonnet: 'haiku',
  haiku: undefined,
};

// A budget this small can't carry an Opus-sized code run to the end.
const SMALL_BUDGET_USD = 1;

/** The kind of run a job is, and why, before any model is chosen for it. */
export function routeKind(
  input: Pick<RouteInput, 'agent' | 'workdir' | 'context' | 'title'>,
  words: RouteWords = ROUTE_WORDS
): { kind: RouteKind; reasons: string[] } {
  const task = `${input.title ?? ''}\n${input.context}`.toLowerCase();
  const reasons: string[] = [];
  const code = input.workdir === 'repo';
  const items = itemCount(input.context);
  const length = input.context.trim().length;
  const hard = hits(task, words.hard);

  let kind: RouteKind;

  if (input.agent === 'research') {
    // Reading-heavy: breadth matters more than depth per step.
    kind = 'research';
    reasons.push('research agent');
  } else if (code) {
    const small = hits(task, words.smallCode);
    if (hard.length || items >= 5 || length > 1500) {
      kind = 'code-hard';
      if (hard.length)
        reasons.push(`code task that says ${hard.slice(0, 3).join(', ')}`);
      if (items >= 5) reasons.push(`${items} items to work through`);
      if (length > 1500) reasons.push('long task description');
    } else if (small.length && length < 300 && items <= 1) {
      kind = 'code-small';
      reasons.push(`small code change (${small.slice(0, 2).join(', ')})`);
    } else {
      kind = 'code';
      reasons.push('code task');
    }
  } else {
    const light = hits(task, words.light);
    if (hard.length || length > 1500) {
      kind = 'notes-hard';
      reasons.push(
        hard.length
          ? `notes task that says ${hard.slice(0, 3).join(', ')}`
          : 'long task description'
      );
    } else if (light.length && length < 400 && items <= 3) {
      kind = 'notes-chore';
      reasons.push(`short notes chore (${light.slice(0, 2).join(', ')})`);
    } else {
      kind = 'notes';
      reasons.push('notes task');
    }
  }
  return { kind, reasons };
}

export function routeModel(input: RouteInput): ModelRoute {
  const { kind, reasons } = routeKind(input);

  const saved = validChoice(input.saved?.[kind]);
  let { model, effort } = saved ?? DEFAULT_ROUTES[kind];
  if (saved) reasons.push('as set on the Agents page');

  const cap = input.maxCostUsd;
  if (
    typeof cap === 'number' &&
    cap > 0 &&
    cap < SMALL_BUDGET_USD &&
    model === 'opus'
  ) {
    model = 'sonnet';
    reasons.push(`$${cap} budget`);
  }

  const override = overridesIn(input.context);
  if (override.model && override.model !== model) {
    model = override.model;
    reasons.push(`#model:${override.model} in the note`);
  }
  if (override.effort && override.effort !== effort) {
    effort = override.effort;
    reasons.push(`#effort:${override.effort} in the note`);
  }

  const fallbackModel = FALLBACK[model];
  return {
    model,
    effort,
    ...(fallbackModel ? { fallbackModel } : {}),
    kind,
    tier: KIND_TIER[kind],
    reasons,
  };
}

/** A saved choice, when it still names a model and effort the router knows. */
function validChoice(choice: unknown): RouteChoice | null {
  if (!choice || typeof choice !== 'object') return null;
  const { model, effort } = choice as Partial<RouteChoice>;
  return (ROUTER_MODELS as readonly unknown[]).includes(model) &&
    (ROUTER_EFFORTS as readonly unknown[]).includes(effort)
    ? { model: model as RouterModel, effort: effort as RouterEffort }
    : null;
}

/** A route as recorded on a job, or null when it isn't one we know. */
export function parseRoute(value: unknown): ModelRoute | null {
  const choice = validChoice(value);
  if (!choice) return null;
  const { kind, fallbackModel, reasons } = value as Partial<ModelRoute>;
  if (!kind || !ROUTE_KINDS.includes(kind)) return null;
  return {
    ...choice,
    ...(fallbackModel && ROUTER_MODELS.includes(fallbackModel)
      ? { fallbackModel }
      : {}),
    kind,
    tier: KIND_TIER[kind],
    reasons: Array.isArray(reasons) ? reasons.map(String) : [],
  };
}

export type SavedRoutes = Partial<Record<RouteKind, RouteChoice>>;

/**
 * What the Agents page sends to save: a choice per kind of run. Every key
 * must be a kind and every choice a known model and effort; anything else is
 * refused, not dropped, so a typo doesn't quietly fall back to a default.
 */
export function parseSavedRoutes(
  value: unknown
): { saved: SavedRoutes } | { error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { error: 'expected an object of kind: { model, effort }' };
  }
  const saved: SavedRoutes = {};
  for (const [kind, choice] of Object.entries(value)) {
    if (!(ROUTE_KINDS as readonly string[]).includes(kind)) {
      return {
        error: `unknown kind ${kind}; one of ${ROUTE_KINDS.join(', ')}`,
      };
    }
    const valid = validChoice(choice);
    if (!valid) {
      return {
        error: `${kind}: model must be one of ${ROUTER_MODELS.join(', ')} and effort one of ${ROUTER_EFFORTS.join(', ')}`,
      };
    }
    saved[kind as RouteKind] = valid;
  }
  return { saved };
}

/** The Agents page's table: every kind, its default and what is saved. */
export function agentRoutesDto(saved: unknown) {
  const own =
    saved && typeof saved === 'object'
      ? (saved as Record<string, unknown>)
      : {};
  return {
    models: ROUTER_MODELS,
    efforts: ROUTER_EFFORTS,
    routes: ROUTE_KINDS.map(kind => ({
      kind,
      default: DEFAULT_ROUTES[kind],
      saved: validChoice(own[kind]),
    })),
  };
}
