/**
 * The model router, checked against what its choices led to: each ended run's
 * route (kind, model, effort) beside its cost, its turns, whether it finished
 * and whether someone had to run it again on a bigger model. From that come
 * proposals for DEFAULT_ROUTES and for the router's word lists, each with its
 * numbers before and after. Nothing is applied: a person edits
 * model-router.ts, or sets the kind on the Agents page.
 *
 * Counting only, no model call, and no imports with side effects, so it runs
 * over an exported run history as well as in the server.
 */
import type { EndedRoutedRun } from '../../models';
import {
  DEFAULT_ROUTES,
  parseRoute,
  ROUTE_KINDS,
  ROUTE_WORDS,
  type RouteChoice,
  type RouteKind,
  routeKind,
  ROUTER_EFFORTS,
  ROUTER_MODELS,
  type RouterEffort,
  type RouterModel,
  type RouteWords,
} from './model-router';

/** Judged runs a kind needs on its default before a change is proposed. */
export const MIN_RUNS = 20;
/** Judged runs each side needs before two groups are compared. */
export const MIN_COMPARE = 10;
/**
 * The share of runs that should hold up. A default is raised when even the
 * top of the 95% range is under it, and lowered only when the bottom is over
 * it: 20 of 20 runs is enough to lower one, 18 of 20 is not.
 */
export const TARGET = 0.8;
/** A run on the same block this soon after counts as a retry of it. */
export const RETRY_WINDOW_MS = 7 * 86_400_000;
/** Runs a word has to decide before it is listed. */
const MIN_WORD_RUNS = 5;

export interface AuditedRun {
  id: string;
  kind: RouteKind;
  choice: RouteChoice;
  /** Why the run says nothing about its route, or null when it counts. */
  leftOut: string | null;
  /** Finished, not rated down, and not run again on a bigger model. */
  heldUp: boolean;
  retried: 'model' | 'effort' | null;
  ratedDown: boolean;
  costUsd: number | null;
  /** Null when the runner reported none, as it does for a run that failed. */
  turns: number | null;
  createdAt: Date;
}

export interface Numbers {
  /** Runs that count for or against the route. */
  judged: number;
  heldUp: number;
  medianCostUsd: number | null;
  /** The middle half of the costs, for telling a change from noise. */
  costRange: [number, number] | null;
  /** Everything spent on the judged runs, over the ones that held up. */
  costPerHeldUpUsd: number | null;
  medianTurns: number | null;
}

export interface RouteCell extends Numbers, RouteChoice {
  kind: RouteKind;
  isDefault: boolean;
  runs: number;
  totalCostUsd: number;
  retriedOnBiggerModel: number;
  retriedAtHigherEffort: number;
  ratedDown: number;
  first: Date;
  last: Date;
}

/** A kind whose choice changed while its runs were being counted. */
export interface RouteChange {
  kind: RouteKind;
  before: RouteCell;
  after: RouteCell;
  /** 'inconclusive' while the new median is inside the old middle half. */
  cost: 'lower' | 'higher' | 'inconclusive';
}

export interface RouteProposal {
  kind: RouteKind;
  direction: 'raise' | 'lower';
  from: RouteChoice;
  to: RouteChoice;
  before: Numbers;
  /** What the proposed choice did on this kind, where it has been used. */
  measured: Numbers | null;
  /** Else the median cost at the new model's prices for the same tokens. */
  estimatedCostUsd: [number, number] | null;
}

export type WordList = keyof RouteWords;

export interface WordFinding {
  list: WordList;
  word: string;
  /** The kind runs get because of the word, and the one they'd get without. */
  from: RouteKind;
  to: RouteKind;
  /** Runs whose kind the word alone decided. */
  runs: number;
  verdict: 'drop' | 'keep' | 'too few runs';
  /** Both groups on one model and effort, so the task is what differs. */
  compared: { choice: RouteChoice; before: Numbers; after: Numbers } | null;
  /** Whether both kinds have the same default, so dropping it is free. */
  sameDefault: boolean;
}

export interface RouterAudit {
  runs: number;
  judged: number;
  leftOut: Array<{ why: string; count: number }>;
  cells: RouteCell[];
  changes: RouteChange[];
  routes: RouteProposal[];
  /** Kinds with too few runs on their default to say anything. */
  waiting: Array<{ kind: RouteKind; judged: number }>;
  words: WordFinding[];
}

export type AuditInput = EndedRoutedRun & { workdir: 'repo' | 'job' };

// Failures that would have come with any model.
const NOT_THE_ROUTE: Array<[RegExp, string]> = [
  [/credit balance is too low|spend(?:ing)? limit/i, 'no API credit'],
  [
    /usage limit reached|\blimit\b.*\bresets?\b/is,
    'the Claude session limit was reached',
  ],
  [
    /registry unreachable|\/report failed|ECONN|ETIMEDOUT|ENOTFOUND|timed out/i,
    'the server or network was unreachable',
  ],
  [/omniseek/i, 'OmniSeek was not running'],
  [/process exited with code/i, 'Claude Code crashed'],
];

const REASON_KINDS: Array<[RegExp, RouteKind]> = [
  [/^research agent/, 'research'],
  [/^code task that says/, 'code-hard'],
  [/^small code change/, 'code-small'],
  [/^code task/, 'code'],
  [/^notes task that says/, 'notes-hard'],
  [/^short notes chore/, 'notes-chore'],
  [/^notes task/, 'notes'],
];

const MODEL_LINE = /^Model: ([a-z]+), effort ([a-z]+)(?: \((.*)\))?/;

/**
 * The route a run took: as recorded on it, or for a run from before that was
 * kept, as its transcript says. Not worked out again from the text: the
 * defaults have changed since, and the run may have been on others.
 */
export function routeOf(
  run: Pick<AuditInput, 'route' | 'modelLine' | 'workdir'>
): (RouteChoice & { kind: RouteKind }) | null {
  const recorded = parseRoute(run.route);
  if (recorded) {
    const { kind, model, effort } = recorded;
    return { kind, model, effort };
  }
  const [, model, effort, why = ''] =
    MODEL_LINE.exec(run.modelLine ?? '') ?? [];
  if (
    !ROUTER_MODELS.includes(model as RouterModel) ||
    !ROUTER_EFFORTS.includes(effort as RouterEffort)
  ) {
    return null;
  }
  const kind =
    REASON_KINDS.find(([text]) => text.test(why))?.[1] ??
    (/^(?:\d+ items to work through|long task description)/.test(why)
      ? run.workdir === 'repo'
        ? 'code-hard'
        : 'notes-hard'
      : null);
  return (
    kind && {
      kind,
      model: model as RouterModel,
      effort: effort as RouterEffort,
    }
  );
}

function leftOutWhy(run: AuditInput): string | null {
  if (run.drifted) return 'another model answered';
  if (run.status === 'cancelled') return 'stopped by the person';
  if (run.status === 'moved') return 'moved to another device';
  if (run.status !== 'error') return null;
  return (
    NOT_THE_ROUTE.find(([text]) => text.test(run.error ?? ''))?.[1] ?? null
  );
}

const modelRank = (choice: RouteChoice) => ROUTER_MODELS.indexOf(choice.model);
const effortRank = (choice: RouteChoice) =>
  ROUTER_EFFORTS.indexOf(choice.effort);
const sameChoice = (a: RouteChoice, b: RouteChoice) =>
  a.model === b.model && a.effort === b.effort;

/**
 * Each run with its route and how it went. A retry is the next run a person
 * started on the same block within a week (or that follows the run up), when
 * it was on a bigger model or a higher effort; a plan's or an automation's
 * runs on one block are its steps, not retries.
 */
export function judgeRuns(runs: AuditInput[]): AuditedRun[] {
  const routed = runs
    .flatMap(run => {
      const route = routeOf(run);
      return route ? [{ run, route }] : [];
    })
    .sort((a, b) => a.run.createdAt.getTime() - b.run.createdAt.getTime());
  const byHand = routed.filter(
    ({ run }) => !run.planRunId && !run.startedByAutomation
  );
  const byBlock = new Map<string, typeof byHand>();
  const followUps = new Map<string, (typeof byHand)[number]>();
  for (const entry of byHand) {
    const { docId, blockId, continues } = entry.run;
    if (continues && !followUps.has(continues)) followUps.set(continues, entry);
    if (!docId || !blockId) continue;
    const key = `${docId}#${blockId}`;
    byBlock.set(key, [...(byBlock.get(key) ?? []), entry]);
  }
  const nextOf = ({ run }: (typeof routed)[number]) => {
    const followUp = followUps.get(run.id);
    if (followUp) return followUp;
    const at = run.createdAt.getTime();
    return byBlock
      .get(`${run.docId}#${run.blockId}`)
      ?.find(
        ({ run: later }) =>
          later.createdAt.getTime() > at &&
          later.createdAt.getTime() - at <= RETRY_WINDOW_MS
      );
  };
  return routed.map(entry => {
    const { run, route } = entry;
    const next = nextOf(entry)?.route;
    const modelStep = next ? modelRank(next) - modelRank(route) : 0;
    const retried =
      modelStep > 0
        ? 'model'
        : next && modelStep === 0 && effortRank(next) > effortRank(route)
          ? 'effort'
          : null;
    const ratedDown = run.rating === 'down';
    return {
      id: run.id,
      kind: route.kind,
      choice: { model: route.model, effort: route.effort },
      leftOut: leftOutWhy(run),
      heldUp: run.status === 'done' && !ratedDown && retried !== 'model',
      retried,
      ratedDown,
      costUsd: run.costUsd,
      turns: run.steps > 0 ? run.steps : null,
      createdAt: run.createdAt,
    };
  });
}

/** The value `q` of the way through, between neighbours where it falls so. */
function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = sorted[Math.floor(at)];
  return low + (sorted[Math.ceil(at)] - low) * (at % 1);
}

const present = (values: Array<number | null>) =>
  values.filter((value): value is number => value !== null);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function numbersOf(runs: AuditedRun[]): Numbers {
  const judged = runs.filter(run => !run.leftOut);
  const heldUp = judged.filter(run => run.heldUp).length;
  const costs = present(judged.map(run => run.costUsd));
  const low = quantile(costs, 0.25);
  const high = quantile(costs, 0.75);
  return {
    judged: judged.length,
    heldUp,
    medianCostUsd: quantile(costs, 0.5),
    costRange: low === null || high === null ? null : [low, high],
    costPerHeldUpUsd: heldUp && costs.length ? sum(costs) / heldUp : null,
    medianTurns: quantile(present(judged.map(run => run.turns)), 0.5),
  };
}

/** The 95% range (Wilson) of the true rate behind `hits` of `n`. */
export function rateRange(hits: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = hits / n;
  const middle = p + (z * z) / (2 * n);
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const scale = 1 + (z * z) / n;
  return [(middle - spread) / scale, (middle + spread) / scale];
}

const tooLow = (n: Numbers) => rateRange(n.heldUp, n.judged)[1] < TARGET;
const safelyHigh = (n: Numbers) => rateRange(n.heldUp, n.judged)[0] >= TARGET;

/**
 * How many times dearer the same tokens are one model up: the least and the
 * most, over input, output, cache writes and cache reads. From the prices of the newest models as of 2026-12-30 (Haiku 5.5's
 * two price levels, Sonnet 5.6, Opus 5.6, Fable 5.2):
 * https://platform.claude.com/docs/en/about-claude/pricing
 */
const PRICE_STEP_UP: Partial<Record<RouterModel, [number, number]>> = {
  haiku: [2, 20],
  sonnet: [2, 2],
  opus: [1, 2],
};

function estimate(
  from: RouteChoice,
  to: RouteChoice,
  costUsd: number | null
): [number, number] | null {
  // Nothing says how many fewer tokens a lower effort takes.
  if (costUsd === null || from.effort !== to.effort) return null;
  const up = modelRank(to) > modelRank(from);
  const step = PRICE_STEP_UP[up ? from.model : to.model];
  if (!step || Math.abs(modelRank(to) - modelRank(from)) !== 1) return null;
  return up
    ? [costUsd * step[0], costUsd * step[1]]
    : [costUsd / step[1], costUsd / step[0]];
}

/**
 * The choices one step away, effort first and then the model, as the router
 * itself is set up. No step up goes past medium effort.
 */
function steps(from: RouteChoice, direction: 'raise' | 'lower'): RouteChoice[] {
  const by = direction === 'raise' ? 1 : -1;
  const effort = ROUTER_EFFORTS[effortRank(from) + by];
  const model = ROUTER_MODELS[modelRank(from) + by];
  const effortAllowed =
    effort &&
    (direction === 'lower' ||
      ROUTER_EFFORTS.indexOf(effort) <= ROUTER_EFFORTS.indexOf('medium'));
  return [
    ...(effortAllowed ? [{ ...from, effort }] : []),
    ...(model ? [{ ...from, model }] : []),
  ];
}

function proposeRoute(
  kind: RouteKind,
  from: RouteChoice,
  before: Numbers,
  tried: (to: RouteChoice) => Numbers | null
): RouteProposal | null {
  const direction = tooLow(before)
    ? 'raise'
    : safelyHigh(before)
      ? 'lower'
      : null;
  if (!direction) return null;
  for (const to of steps(from, direction)) {
    const numbers = tried(to);
    const measured = numbers && numbers.judged >= MIN_RUNS ? numbers : null;
    // A step already tried and found no better isn't worth proposing again.
    if (measured) {
      const better =
        direction === 'raise'
          ? !tooLow(measured)
          : safelyHigh(measured) &&
            (measured.medianCostUsd ?? Infinity) < (before.medianCostUsd ?? 0);
      if (!better) continue;
    }
    return {
      kind,
      direction,
      from,
      to,
      before,
      measured,
      estimatedCostUsd: measured
        ? null
        : estimate(from, to, before.medianCostUsd),
    };
  }
  return null;
}

const without = (words: RouteWords, list: WordList, word: string) => ({
  ...words,
  [list]: words[list].filter(other => other !== word),
});

/**
 * The words that alone decided a run's kind, and whether those runs look like
 * the kind they'd get without the word. They are compared with that kind's
 * runs on the same model and effort: across different ones a dearer model
 * would pass for a harder task.
 */
function auditWords(
  runs: AuditInput[],
  judged: Map<string, AuditedRun>,
  words: RouteWords,
  defaults: Record<RouteKind, RouteChoice>
): WordFinding[] {
  const findings: WordFinding[] = [];
  const known = runs.flatMap(run => {
    const audited = judged.get(run.id);
    return audited
      ? [
          {
            run,
            audited,
            kind: routeKind(run, words).kind,
            text: `${run.title ?? ''}\n${run.context}`.toLowerCase(),
          },
        ]
      : [];
  });
  for (const list of Object.keys(words) as WordList[]) {
    for (const word of words[list]) {
      const rest = without(words, list, word);
      const flips = new Map<string, AuditedRun[]>();
      for (const { run, audited, kind, text } of known) {
        if (!text.includes(word)) continue;
        const to = routeKind(run, rest).kind;
        if (kind === to) continue;
        const key = `${kind} ${to}`;
        flips.set(key, [...(flips.get(key) ?? []), audited]);
      }
      for (const [key, decided] of flips) {
        if (decided.length < MIN_WORD_RUNS) continue;
        const [from, to] = key.split(' ') as [RouteKind, RouteKind];
        const peers = known
          .filter(({ kind }) => kind === to)
          .map(({ audited }) => audited);
        findings.push({
          list,
          word: word.trim(),
          from,
          to,
          runs: decided.length,
          sameDefault: sameChoice(defaults[from], defaults[to]),
          ...judgeWord(list, decided, peers),
        });
      }
    }
  }
  return findings.sort((a, b) => b.runs - a.runs);
}

function judgeWord(
  list: WordList,
  decided: AuditedRun[],
  peers: AuditedRun[]
): Pick<WordFinding, 'verdict' | 'compared'> {
  const compared = groupByChoice(decided)
    .map(({ choice, runs }) => ({
      choice,
      before: numbersOf(runs),
      after: numbersOf(peers.filter(run => sameChoice(run.choice, choice))),
    }))
    .filter(
      ({ before, after }) =>
        before.judged >= MIN_COMPARE && after.judged >= MIN_COMPARE
    )
    .sort(
      (a, b) =>
        Math.min(b.before.judged, b.after.judged) -
        Math.min(a.before.judged, a.after.judged)
    )[0];
  if (!compared) return { verdict: 'too few runs', compared: null };
  const { before, after } = compared;
  let drop: boolean;
  if (list === 'hard') {
    // Marked hard, yet no dearer and no more often failing than the rest.
    drop =
      before.medianCostUsd !== null &&
      after.medianCostUsd !== null &&
      before.medianCostUsd <= after.medianCostUsd * 1.25 &&
      before.heldUp / before.judged >= after.heldUp / after.judged - 0.1;
  } else {
    // Marked small, yet it keeps failing on the small model.
    drop = tooLow(before);
  }
  return { verdict: drop ? 'drop' : 'keep', compared };
}

function groupByChoice(runs: AuditedRun[]) {
  const groups = new Map<string, { choice: RouteChoice; runs: AuditedRun[] }>();
  for (const run of runs) {
    const key = `${run.choice.model} ${run.choice.effort}`;
    const group = groups.get(key) ?? { choice: run.choice, runs: [] };
    group.runs.push(run);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function auditRouter(
  runs: AuditInput[],
  {
    defaults = DEFAULT_ROUTES,
    words = ROUTE_WORDS,
  }: {
    defaults?: Record<RouteKind, RouteChoice>;
    words?: RouteWords;
  } = {}
): RouterAudit {
  const judged = judgeRuns(runs);
  const reasons = new Map<string, number>();
  const unrouted = runs.length - judged.length;
  if (unrouted) reasons.set('never got as far as a model', unrouted);
  for (const { leftOut } of judged) {
    if (leftOut) reasons.set(leftOut, (reasons.get(leftOut) ?? 0) + 1);
  }

  const cells: RouteCell[] = [];
  const changes: RouteChange[] = [];
  const routes: RouteProposal[] = [];
  const waiting: RouterAudit['waiting'] = [];
  for (const kind of ROUTE_KINDS) {
    const ofKind = groupByChoice(judged.filter(run => run.kind === kind))
      .map(({ choice, runs }): RouteCell => {
        const times = runs.map(run => run.createdAt.getTime());
        return {
          kind,
          ...choice,
          isDefault: sameChoice(choice, defaults[kind]),
          runs: runs.length,
          ...numbersOf(runs),
          totalCostUsd: sum(present(runs.map(run => run.costUsd))),
          retriedOnBiggerModel: runs.filter(r => r.retried === 'model').length,
          retriedAtHigherEffort: runs.filter(r => r.retried === 'effort')
            .length,
          ratedDown: runs.filter(run => run.ratedDown).length,
          first: new Date(Math.min(...times)),
          last: new Date(Math.max(...times)),
        };
      })
      .sort((a, b) => a.first.getTime() - b.first.getTime());
    cells.push(...ofKind);

    const current = ofKind.find(cell => cell.isDefault);
    if (!current || current.judged < MIN_RUNS) {
      if (current) waiting.push({ kind, judged: current.judged });
    } else {
      const proposal = proposeRoute(
        kind,
        defaults[kind],
        current,
        to => ofKind.find(cell => sameChoice(cell, to)) ?? null
      );
      if (proposal) routes.push(proposal);
    }

    // What the default replaced: the last other choice in use before it.
    const replaced = ofKind
      .filter(
        cell =>
          current &&
          cell !== current &&
          cell.first < current.first &&
          cell.judged >= MIN_COMPARE
      )
      .sort((a, b) => b.last.getTime() - a.last.getTime())[0];
    if (current && replaced && current.judged >= MIN_COMPARE) {
      const median = current.medianCostUsd;
      changes.push({
        kind,
        before: replaced,
        after: current,
        cost:
          median === null || !replaced.costRange
            ? 'inconclusive'
            : median < replaced.costRange[0]
              ? 'lower'
              : median > replaced.costRange[1]
                ? 'higher'
                : 'inconclusive',
      });
    }
  }

  return {
    runs: runs.length,
    judged: judged.filter(run => !run.leftOut).length,
    leftOut: [...reasons]
      .map(([why, count]) => ({ why, count }))
      .sort((a, b) => b.count - a.count),
    cells,
    changes,
    routes,
    waiting,
    words: auditWords(
      runs,
      new Map(judged.map(run => [run.id, run])),
      words,
      defaults
    ),
  };
}

const usd = (value: number | null) =>
  value === null ? 'unknown' : `$${value.toFixed(2)}`;
const named = ({ model, effort }: RouteChoice) => `${model}/${effort}`;
const held = (n: Numbers) =>
  n.judged
    ? `${n.heldUp} of ${n.judged} (${Math.round((n.heldUp / n.judged) * 100)}%)`
    : 'none';
const inWords = (n: Numbers) =>
  `${held(n)} held up, median ${usd(n.medianCostUsd)}` +
  (n.medianTurns === null ? '' : ` and ${Math.round(n.medianTurns)} turns`);
const LIST_NAMES: Record<WordList, string> = {
  hard: 'HARD_WORDS',
  light: 'LIGHT_WORDS',
  smallCode: 'SMALL_CODE_WORDS',
};

function routeLines({
  kind,
  direction,
  from,
  to,
  before,
  measured,
  estimatedCostUsd,
}: RouteProposal) {
  let after: string;
  if (measured) {
    after = `measured on this kind: ${inWords(measured)}`;
  } else if (estimatedCostUsd) {
    const [low, high] = estimatedCostUsd.map(usd);
    after =
      `not measured. The same tokens would cost ${low === high ? low : `${low} to ${high}`} ` +
      `(median, by list price); whether as many runs hold up is what ${MIN_RUNS} runs on it would tell`;
  } else {
    after = `not measured, and no estimate: ${MIN_RUNS} runs on it would tell`;
  }
  return [
    `- [ ] **${kind}**: ${direction} ${named(from)} to ${named(to)}`,
    `  - before: ${inWords(before)}`,
    `  - after: ${after}`,
  ];
}

function wordLines(finding: WordFinding) {
  const { list, word, from, to, runs, compared } = finding;
  if (!compared) return [];
  const { choice, before, after } = compared;
  return [
    `- [ ] Drop "${word}" from ${LIST_NAMES[list]}: it alone made ${runs} runs ${from} instead of ${to}`,
    `  - before: on ${named(choice)}, those runs: ${inWords(before)}`,
    `  - after: on ${named(choice)}, ${to} runs: ${inWords(after)}`,
    finding.sameDefault
      ? `  - costs nothing today: ${from} and ${to} have the same default. It matters once they differ`
      : `  - changes what they run on: the two kinds have different defaults`,
  ];
}

/** The audit as the weekly note's markdown. */
export function auditMarkdown(
  audit: RouterAudit,
  { days, now, truncated }: { days: number; now: Date; truncated?: boolean }
): string {
  const drops = audit.words.filter(word => word.verdict === 'drop');
  const proposals = [
    ...audit.routes.flatMap(routeLines),
    ...drops.flatMap(wordLines),
  ];
  const lines = [
    `The model router's choices over the ${days} days to ${now.toISOString().slice(0, 10)}, beside how the runs went. ${audit.judged} of ${audit.runs} ended runs count. Nothing here is applied: change DEFAULT_ROUTES or the word lists in model-router.ts, or set a kind on the Agents page.`,
    '',
    '## Proposals',
    '',
    ...(proposals.length ? proposals : ['None this week.']),
  ];
  if (audit.waiting.length) {
    lines.push(
      '',
      `Too few runs on their default to judge (${MIN_RUNS} needed): ` +
        audit.waiting.map(w => `${w.kind} (${w.judged})`).join(', ') +
        '.'
    );
  }
  if (audit.changes.length) {
    lines.push('', '## Defaults that changed', '');
    for (const { kind, before, after, cost } of audit.changes) {
      lines.push(
        `- **${kind}**, ${named(before)} to ${named(after)}: cost ${cost}`,
        `  - before: ${inWords(before)}`,
        `  - after: ${inWords(after)}`
      );
    }
  }
  lines.push(
    '',
    '## Every route',
    '',
    '| Kind | Model/effort | Runs | Held up | Median cost | Cost per run that held up | Median turns | Total | Retried on a bigger model | Retried at higher effort | Rated down |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...audit.cells.map(cell =>
      [
        '',
        cell.kind,
        named(cell) + (cell.isDefault ? ' (default)' : ''),
        cell.runs,
        held(cell),
        usd(cell.medianCostUsd),
        usd(cell.costPerHeldUpUsd),
        cell.medianTurns === null ? 'unknown' : Math.round(cell.medianTurns),
        usd(cell.totalCostUsd),
        cell.retriedOnBiggerModel,
        cell.retriedAtHigherEffort,
        cell.ratedDown,
        '',
      ]
        .join(' | ')
        .trim()
    )
  );
  if (audit.words.length) {
    lines.push(
      '',
      '## Words that decided a kind',
      '',
      '| Word | List | Kind with it | Without it | Runs | Verdict | Compared |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...audit.words.map(({ compared: c, ...w }) => {
        const compared = c
          ? `on ${named(c.choice)}, ${inWords(c.before)}; ${w.to} runs ${inWords(c.after)}`
          : '';
        return `| ${w.word} | ${LIST_NAMES[w.list]} | ${w.from} | ${w.to} | ${w.runs} | ${w.verdict} | ${compared} |`;
      })
    );
  }
  lines.push(
    '',
    '## How to read this',
    '',
    `- A run held up when it finished, was not rated down, and the next run on its block within ${RETRY_WINDOW_MS / 86_400_000} days was not on a bigger model. Finishing is not proof the work was good.`,
    `- A default is lowered only when the 95% range of its rate is above ${TARGET * 100}%, and raised only when it is below.`,
    '- Kinds got different tasks in different weeks, so a before and after is a comparison of runs, not a trial of the same task.',
    '- Turns are what the runner reported; a run that failed reports none.'
  );
  if (audit.leftOut.length) {
    lines.push(
      '- Left out: ' +
        audit.leftOut.map(({ why, count }) => `${count} ${why}`).join('; ') +
        '.'
    );
  }
  if (truncated) {
    lines.push(
      '- There were more runs than one audit reads; the oldest are missing.'
    );
  }
  return lines.join('\n');
}
