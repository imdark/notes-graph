import test from 'ava';

import {
  agentRoutesDto,
  DEFAULT_ROUTES,
  overridesIn,
  parseRoute,
  parseSavedRoutes,
  ROUTE_KINDS,
  ROUTE_WORDS,
  type RouteInput,
  routeKind,
  routeModel,
} from '../model-router';

test('a kept route reads back whole, and anything else as none', t => {
  const route = code('Fix the typo in the README');
  t.deepEqual(parseRoute(JSON.parse(JSON.stringify(route))), route);
  for (const bad of [
    null,
    'opus',
    {},
    { ...route, model: 'gpt' },
    { ...route, effort: 'heroic' },
    { ...route, kind: 'poetry' },
  ]) {
    t.is(parseRoute(bad), null);
  }
});

test('the kind without one of the words is the kind the rest give', t => {
  const input = {
    agent: 'workflow',
    workdir: 'repo' as const,
    title: null,
    context: 'Research a share button',
  };
  t.is(routeKind(input).kind, 'code-hard');
  const hard = ROUTE_WORDS.hard.filter(word => word !== 'research');
  t.is(routeKind(input, { ...ROUTE_WORDS, hard }).kind, 'code');
});

const code = (context: string, over: Partial<RouteInput> = {}) =>
  routeModel({
    agent: 'workflow',
    workdir: 'repo',
    context,
    instructions: 'work on the checkboxes until all are done',
    ...over,
  });

const notes = (context: string, over: Partial<RouteInput> = {}) =>
  routeModel({
    agent: 'claude-code',
    workdir: 'job',
    context,
    instructions: '',
    ...over,
  });

test('a routine code task runs on Opus at medium effort', t => {
  const route = code('Add a share button to the run page');
  t.is(route.model, 'opus');
  t.is(route.effort, 'medium');
  t.is(route.kind, 'code');
  t.is(route.tier, 'code');
  t.is(route.fallbackModel, 'sonnet');
});

test('a hard code task is told apart, and says why', t => {
  const route = code(
    'Research and implement a model router that will analyze the task'
  );
  t.is(route.model, 'opus');
  t.is(route.kind, 'code-hard');
  t.is(route.tier, 'hard');
  t.regex(route.reasons.join(' '), /research/);
});

test('a long checklist counts as hard', t => {
  const list = Array.from({ length: 6 }, (_, i) => `- [ ] step ${i}`).join(
    '\n'
  );
  const route = code(`Polish the settings page\n${list}`);
  t.is(route.kind, 'code-hard');
  t.regex(route.reasons.join(' '), /6 items/);
});

test('a one-line code fix runs on Sonnet', t => {
  const route = code('Fix the typo in the README');
  t.is(route.model, 'sonnet');
  t.is(route.effort, 'medium');
});

test('a short notes chore runs on Haiku', t => {
  const route = notes('Tag my meeting notes from this week with #work');
  t.is(route.model, 'haiku');
  t.is(route.tier, 'light');
  t.is(route.fallbackModel, undefined);
});

test('an open notes task runs on Sonnet', t => {
  const route = notes('Find a show to watch with Cosmo this weekend');
  t.is(route.model, 'sonnet');
  t.is(route.tier, 'standard');
});

test('a notes task that needs thought runs on Opus', t => {
  const route = notes('Design a weekly review process for my projects');
  t.is(route.model, 'opus');
  t.is(route.kind, 'notes-hard');
});

test('research runs on Opus at medium effort', t => {
  const route = routeModel({
    agent: 'research',
    workdir: 'job',
    context: 'CPU embedding models',
    instructions: '',
  });
  t.is(route.model, 'opus');
  t.is(route.effort, 'medium');
});

test('no kind of run defaults above medium effort', t => {
  for (const kind of ROUTE_KINDS) {
    t.true(
      ['low', 'medium'].includes(DEFAULT_ROUTES[kind].effort),
      `${kind}: ${DEFAULT_ROUTES[kind].effort}`
    );
  }
});

test('a saved choice for a kind of run replaces its default', t => {
  const route = code('Add a share button to the run page', {
    saved: { code: { model: 'sonnet', effort: 'low' } },
  });
  t.is(route.model, 'sonnet');
  t.is(route.effort, 'low');
  t.regex(route.reasons.join(' '), /Agents page/);
  // Another kind keeps its default.
  t.is(
    code('Fix the typo in the README', {
      saved: { code: { model: 'sonnet', effort: 'low' } },
    }).effort,
    'medium'
  );
});

test('#effort in the note wins over a saved choice', t => {
  const route = code('Add a share button to the run page #effort:high', {
    saved: { code: { model: 'sonnet', effort: 'low' } },
  });
  t.is(route.model, 'sonnet');
  t.is(route.effort, 'high');
});

test('a saved choice the router no longer knows is ignored', t => {
  const route = code('Add a share button to the run page', {
    saved: { code: { model: 'gpt-5', effort: 'low' } },
  });
  t.is(route.model, 'opus');
  t.is(route.effort, 'medium');
});

test('saving refuses unknown kinds, models and efforts', t => {
  t.deepEqual(parseSavedRoutes({ code: { model: 'haiku', effort: 'low' } }), {
    saved: { code: { model: 'haiku', effort: 'low' } },
  });
  t.deepEqual(parseSavedRoutes({}), { saved: {} });
  t.true(
    'error' in parseSavedRoutes({ coding: { model: 'opus', effort: 'low' } })
  );
  t.true(
    'error' in parseSavedRoutes({ code: { model: 'opus', effort: 'huge' } })
  );
  t.true('error' in parseSavedRoutes([]));
});

test('the table lists every kind with its default and saved choice', t => {
  const dto = agentRoutesDto({ notes: { model: 'opus', effort: 'low' } });
  t.is(dto.routes.length, ROUTE_KINDS.length);
  const notesRow = dto.routes.find(row => row.kind === 'notes');
  t.deepEqual(notesRow?.saved, { model: 'opus', effort: 'low' });
  t.deepEqual(notesRow?.default, DEFAULT_ROUTES.notes);
  t.is(dto.routes.find(row => row.kind === 'code')?.saved, null);
});

test('words are matched where they start, not inside others', t => {
  // "stage" holds "tag", "redesigned" isn't "design" at a word start.
  t.is(notes('What happens at the stage show?').tier, 'standard');
});

test('a small budget keeps a code run off Opus', t => {
  const route = code('Add a share button to the run page', {
    maxCostUsd: 0.5,
  });
  t.is(route.model, 'sonnet');
  t.regex(route.reasons.join(' '), /\$0\.5 budget/);
});

test('#model and #effort in the note win over the guess', t => {
  const route = code('Fix the typo in the README #model:fable #effort:max');
  t.is(route.model, 'fable');
  t.is(route.effort, 'max');
  t.is(route.fallbackModel, 'opus');
  t.regex(route.reasons.join(' '), /#model:fable/);
});

test('overrides take full ids and ignore names that are not models', t => {
  t.deepEqual(overridesIn('#model:claude-sonnet-5-5'), { model: 'sonnet' });
  t.deepEqual(overridesIn('#model:gpt-5 #effort:extreme'), {});
  t.deepEqual(overridesIn('mail#model:opus'), {});
});
