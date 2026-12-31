import test from 'ava';

import { DEFAULT_ROUTES, type RouteChoice } from '../model-router';
import {
  type AuditInput,
  auditMarkdown,
  auditRouter,
  judgeRuns,
  rateRange,
  routeOf,
} from '../model-router-audit';
import { auditDays } from '../router-audit-service';

const NOW = new Date('2026-12-30T12:00:00Z');
const DAY = 86_400_000;
let made = 0;

/** A routine code run that went well, on its own block, unless told. */
function run(over: Partial<AuditInput> = {}): AuditInput {
  const n = ++made;
  return {
    id: `run-${n}`,
    agent: 'workflow',
    title: 'Add a share button',
    context: 'Add a share button to the run page',
    docId: 'doc',
    blockId: `block-${n}`,
    continues: null,
    planRunId: null,
    startedByAutomation: null,
    status: 'done',
    error: null,
    steps: 30,
    costUsd: 2,
    rating: null,
    createdAt: new Date(NOW.getTime() - 5 * DAY + n * 1000),
    route: route('code', 'opus', 'medium'),
    modelLine: null,
    drifted: false,
    workdir: 'repo',
    ...over,
  };
}

const route = (kind: string, model: string, effort: string) => ({
  kind,
  model,
  effort,
  tier: 'code',
  reasons: [],
});

const many = (n: number, over: Partial<AuditInput> = {}) =>
  Array.from({ length: n }, () => run(over));

const defaults = (over: Partial<Record<string, RouteChoice>>) =>
  ({ ...DEFAULT_ROUTES, ...over }) as typeof DEFAULT_ROUTES;

test('a recorded route wins over the transcript, which older runs fall back on', t => {
  const modelLine = 'Model: opus, effort high (code task that says research)';
  t.deepEqual(routeOf(run({ modelLine })), {
    kind: 'code',
    model: 'opus',
    effort: 'medium',
  });
  t.deepEqual(routeOf(run({ route: null, modelLine })), {
    kind: 'code-hard',
    model: 'opus',
    effort: 'high',
  });
  t.is(
    routeOf(
      run({
        route: null,
        modelLine: 'Model: opus, effort high (6 items to work through)',
        workdir: 'job',
      })
    )?.kind,
    'notes-hard'
  );
  t.is(routeOf(run({ route: null })), null);
  t.is(
    routeOf(run({ route: null, modelLine: 'Model: gpt, effort high (x)' })),
    null
  );
});

test('a run done again on a bigger model did not hold up; at more effort it did', t => {
  const small = route('code-small', 'sonnet', 'medium');
  const [failed, , harder, , alone] = judgeRuns([
    run({ blockId: 'a', route: small }),
    run({ blockId: 'a' }),
    run({ blockId: 'b' }),
    run({ blockId: 'b', route: route('code', 'opus', 'high') }),
    run({ blockId: 'c', route: small }),
  ]);
  t.like(failed, { retried: 'model', heldUp: false });
  t.like(harder, { retried: 'effort', heldUp: true });
  t.like(alone, { retried: null, heldUp: true });
});

test('a retry is a later run by hand, within a week', t => {
  const small = { route: route('code-small', 'sonnet', 'medium') };
  const at = (days: number) => new Date(NOW.getTime() - days * DAY);
  const retriedAfter = (
    first: Partial<AuditInput>,
    next: Partial<AuditInput>
  ) =>
    judgeRuns([
      run({ blockId: 'x', ...small, createdAt: at(20), ...first }),
      run({ blockId: 'x', createdAt: at(19), ...next }),
    ])[0].retried;
  t.is(retriedAfter({}, {}), 'model');
  t.is(retriedAfter({}, { createdAt: at(12) }), null);
  t.is(retriedAfter({}, { planRunId: 'plan' }), null);
  t.is(retriedAfter({}, { startedByAutomation: 'auto' }), null);
  t.is(retriedAfter({ blockId: null }, { blockId: null }), null);
  // A follow-up need not be on the same block.
  t.is(
    retriedAfter({ id: 'first' }, { blockId: 'y', continues: 'first' }),
    'model'
  );
});

test('failures no model would have avoided are left out; the turn limit counts', t => {
  const failed = (error: string) => run({ status: 'error', error, steps: 0 });
  const audit = auditRouter([
    run(),
    failed('Credit balance is too low'),
    failed('Claude Code process exited with code 1'),
    failed('Reached maximum number of turns (40)'),
    run({ status: 'cancelled' }),
    run({ drifted: true }),
    run({ rating: 'down' }),
    run({ route: null }),
  ]);
  t.is(audit.runs, 8);
  t.is(audit.judged, 3);
  t.is(audit.cells[0].heldUp, 1);
  t.is(audit.cells[0].ratedDown, 1);
  t.deepEqual(audit.leftOut.map(({ why }) => why).sort(), [
    'Claude Code crashed',
    'another model answered',
    'never got as far as a model',
    'no API credit',
    'stopped by the person',
  ]);
});

test('the numbers of a route: median cost, turns and cost per run that held up', t => {
  const [cell] = auditRouter([
    run({ costUsd: 1, steps: 10 }),
    run({ costUsd: 2, steps: 20 }),
    run({ costUsd: 9, steps: 0, status: 'error', error: 'gave up' }),
  ]).cells;
  t.like(cell, {
    judged: 3,
    heldUp: 2,
    medianCostUsd: 2,
    medianTurns: 15,
    costPerHeldUpUsd: 6,
    totalCostUsd: 12,
  });
});

test('20 of 20 is enough to lower a default, 18 of 20 or 19 runs is not', t => {
  t.true(rateRange(20, 20)[0] > 0.8);
  const bad = { status: 'error', error: 'gave up' };
  t.like(auditRouter(many(20)).routes[0], {
    kind: 'code',
    direction: 'lower',
    to: { model: 'opus', effort: 'low' },
    measured: null,
    estimatedCostUsd: null,
  });
  t.deepEqual(auditRouter([...many(18), ...many(2, bad)]).routes, []);
  const few = auditRouter(many(19));
  t.deepEqual(few.routes, []);
  t.deepEqual(few.waiting, [{ kind: 'code', judged: 19 }]);
});

test('a default that keeps failing goes one model up, with the price of it', t => {
  const on = { route: route('code', 'sonnet', 'medium'), costUsd: 1 };
  const bad = { ...on, status: 'error', error: 'gave up' };
  const audit = auditRouter([...many(8, on), ...many(12, bad)], {
    defaults: defaults({ code: { model: 'sonnet', effort: 'medium' } }),
  });
  // Not to high effort: no step up goes past medium.
  t.like(audit.routes[0], {
    direction: 'raise',
    to: { model: 'opus', effort: 'medium' },
    estimatedCostUsd: [2, 2],
  });
  const text = auditMarkdown(audit, { days: 28, now: NOW });
  t.regex(text, /raise sonnet\/medium to opus\/medium/);
  t.regex(text, /before: 8 of 20 \(40%\) held up, median \$1\.00 and 30 turns/);
  t.regex(text, /after: not measured\. The same tokens would cost \$2\.00/);
});

test('a step that was tried is proposed on its own numbers, or passed over', t => {
  const low = (costUsd: number, n = 20) =>
    many(n, { route: route('code', 'opus', 'low'), costUsd });
  const cheaper = auditRouter([...many(20), ...low(1)]).routes[0];
  t.is(cheaper.to.effort, 'low');
  t.is(cheaper.measured?.medianCostUsd, 1);
  t.regex(
    auditMarkdown(auditRouter([...many(20), ...low(1)]), {
      days: 28,
      now: NOW,
    }),
    /after: measured on this kind: 20 of 20 \(100%\) held up, median \$1\.00/
  );
  // No cheaper in practice: the next step is the smaller model.
  t.deepEqual(auditRouter([...many(20), ...low(3)]).routes[0].to, {
    model: 'sonnet',
    effort: 'medium',
  });
});

test('a default that changed is compared, and inconclusive inside the old range', t => {
  const earlier = (costUsd: number) => ({
    route: route('code', 'opus', 'high'),
    costUsd,
    createdAt: new Date(NOW.getTime() - 20 * DAY),
  });
  const before = [...many(6, earlier(1)), ...many(6, earlier(5))];
  const verdict = (costUsd: number) =>
    auditRouter([...before, ...many(12, { costUsd })]).changes[0].cost;
  t.is(verdict(0.5), 'lower');
  t.is(verdict(3), 'inconclusive');
  t.is(verdict(9), 'higher');
  // Too few on the new one to compare.
  t.deepEqual(auditRouter([...before, ...many(9)]).changes, []);
});

test('a hard word whose runs cost no more than the rest is dropped', t => {
  const hard = (costUsd: number, more: Partial<AuditInput> = {}) =>
    many(12, {
      context: 'Add the button. See "Buttons research (2026-12-01)"',
      route: route('code-hard', 'opus', 'medium'),
      costUsd,
      ...more,
    });
  const word = (runs: AuditInput[]) => auditRouter(runs).words[0];
  t.like(word([...many(12), ...hard(2)]), {
    list: 'hard',
    word: 'research',
    from: 'code-hard',
    to: 'code',
    runs: 12,
    verdict: 'drop',
    sameDefault: true,
  });
  const kept = [...many(12), ...hard(6)];
  t.is(word(kept).verdict, 'keep');
  t.regex(
    auditMarkdown(auditRouter(kept), { days: 28, now: NOW }),
    /\| keep \| on opus\/medium, [^|]*median \$6\.00[^|]*; code runs [^|]*median \$2\.00/
  );
  // On another model or effort the cost says nothing about the task.
  t.is(
    word([
      ...many(12),
      ...hard(2, { route: route('code-hard', 'opus', 'xhigh') }),
    ]).verdict,
    'too few runs'
  );
  t.regex(
    auditMarkdown(auditRouter([...many(12), ...hard(2)]), {
      days: 28,
      now: NOW,
    }),
    /Drop "research" from HARD_WORDS: it alone made 12 runs code-hard instead of code\n {2}- before: [^\n]*12 of 12[^\n]*\n {2}- after: [^\n]*12 of 12/
  );
});

test('a small-code word whose runs keep failing is dropped', t => {
  const typo = {
    title: 'typo',
    context: 'Fix the typo',
    route: route('code-small', 'sonnet', 'medium'),
  };
  const bad = { ...typo, status: 'error', error: 'gave up' };
  const peers = many(12, { route: route('code', 'sonnet', 'medium') });
  const verdict = (good: number, failed: number) =>
    auditRouter([...peers, ...many(good, typo), ...many(failed, bad)]).words[0];
  t.like(verdict(4, 12), { list: 'smallCode', word: 'typo', verdict: 'drop' });
  t.is(verdict(16, 0).verdict, 'keep');
});

test('no runs, or none worth a change, still make a note', t => {
  const text = auditMarkdown(auditRouter([]), { days: 28, now: NOW });
  t.regex(text, /28 days to 2026-12-30/);
  t.regex(text, /None this week\./);
});

test('the days asked for are defaulted, capped and checked', t => {
  t.is(auditDays(undefined), 28);
  t.is(auditDays('7'), 7);
  t.is(auditDays('9999'), 180);
  t.throws(() => auditDays('soon'));
  t.throws(() => auditDays('0'));
});
