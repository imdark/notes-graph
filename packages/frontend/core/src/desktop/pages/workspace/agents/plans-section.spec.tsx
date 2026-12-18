/**
 * @vitest-environment happy-dom
 */

import type * as Infra from '@notesgraph/infra';
import { LiveData } from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type {
  PlanRun,
  PlanStep,
  PlanTemplate,
} from '../../../../modules/agents/services/plans';

const PlansToken = vi.hoisted(() => class PlansService {});
const RunnerToken = vi.hoisted(() => class RemoteAgentRunnerService {});
const RunsToken = vi.hoisted(() => class AgentRunsStore {});
const state = vi.hoisted(() => ({
  plans: null as any,
  runner: null as any,
  flag: null as any,
  runs: null as any,
}));

vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    'data-testid'?: string;
  }) => (
    <button
      disabled={disabled}
      onClick={onClick}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
  notify: { error: vi.fn() },
}));

vi.mock('@notesgraph/core/modules/agents', async () => {
  const plans = await import('../../../../modules/agents/services/plans');
  const graph = await import('../../../../modules/agents/services/plan-graph');
  return {
    layoutPlan: graph.layoutPlan,
    PLAN_NODE_HEIGHT: graph.NODE_HEIGHT,
    PLAN_NODE_WIDTH: graph.NODE_WIDTH,
    planProgress: plans.planProgress,
    planRunActive: plans.planRunActive,
    waitingGates: plans.waitingGates,
    PlansService: PlansToken,
    RemoteAgentRunnerService: RunnerToken,
    AgentRunsStore: RunsToken,
    openQuestions: (job: { questions: unknown[] }) => job.questions,
  };
});
vi.mock('../detail-page/tabs/agent-question', () => ({
  AgentQuestionCard: ({
    jobId,
    question,
  }: {
    jobId: string;
    question: { text: string };
  }) => (
    <div data-testid="agent-question">
      {jobId}: {question.text}
    </div>
  ),
}));
vi.mock('../detail-page/tabs/agent-run-row', () => ({
  relativeTime: () => '5m ago',
}));
// The Markdown renderer needs the editor; this marks what goes through it.
vi.mock('./plan-document', () => ({
  PlanDocument: ({ text }: { text: string }) => (
    <div data-testid="plan-document">{text}</div>
  ),
}));

vi.mock('@notesgraph/infra', async importOriginal => {
  const actual = await importOriginal<typeof Infra>();
  return {
    ...actual,
    // The plans helpers load the real workspace and flag modules, so those
    // two services are told apart by name.
    useService: (token: { name?: string }) =>
      token === PlansToken
        ? state.plans
        : token === RunnerToken
          ? state.runner
          : token === RunsToken
            ? state.runs
            : token.name === 'FeatureFlagService'
              ? state.flag
              : { workspace: { id: 'ws' } },
  };
});

import {
  PlanGateCard,
  PlansSection,
  PlanStepQuestionCard,
  usePlansNeedingYou,
} from './plans-section';

const step = (id: string, over: Partial<PlanStep> = {}): PlanStep => ({
  id,
  kind: 'agent',
  role: 'builder',
  produces: id,
  needs: [],
  status: 'pending',
  attempt: 0,
  jobId: null,
  output: null,
  error: null,
  branch: null,
  startedAt: null,
  finishedAt: null,
  ...over,
});

const run = (over: Partial<PlanRun> = {}): PlanRun => ({
  id: 'r1',
  name: 'Software factory',
  status: 'waiting',
  error: null,
  goal: 'Invoice reminders\nwith details',
  deviceKey: 'cloud',
  docId: null,
  blockId: null,
  planDocId: null,
  createdBy: 'u1',
  createdAt: 100,
  finishedAt: null,
  steps: [
    step('spec', { status: 'done', output: 'the spec text' }),
    step('approve', {
      kind: 'gate',
      role: null,
      status: 'waiting',
      question: 'Build it?',
      options: ['Approve', 'Change the spec', 'Stop'],
      shows: ['spec'],
    }),
    step('build'),
  ],
  skipped: [],
  ...over,
});

const NeedsYou = () => {
  const { gates, questions } = usePlansNeedingYou();
  return (
    <>
      {gates.map(gate => (
        <PlanGateCard key={gate.step.id} gate={gate} />
      ))}
      {questions.map(item => (
        <PlanStepQuestionCard key={item.question.id} item={item} />
      ))}
    </>
  );
};

beforeEach(() => {
  state.flag = { flags: { enable_plans: { $: new LiveData(true) } } };
  state.plans = {
    runs$: new LiveData<PlanRun[]>([]),
    waiting$: new LiveData<PlanRun[]>([]),
    templates$: new LiveData<PlanTemplate[]>([]),
    loadTemplates: vi.fn(async () => []),
    watch: vi.fn(() => () => {}),
    answer: vi.fn(async () => run({ status: 'running' })),
    stop: vi.fn(async () => run({ status: 'stopped' })),
  };
  state.runner = { get: vi.fn(async () => ({ questions: [] })) };
  const agentRuns$ = new LiveData<{ remoteJobId?: string }[]>([]);
  state.runs = { agentRuns$, watchRuns: () => agentRuns$ };
});
afterEach(cleanup);

describe('plans on the Agents page', () => {
  test('a gate shows its question, the document to read and its options', async () => {
    state.plans.waiting$.setValue([run()]);
    render(<NeedsYou />);
    expect(state.plans.watch).toHaveBeenCalled();
    const card = screen.getByTestId('plan-gate');
    expect(card.textContent).toContain('Software factory');
    expect(card.textContent).toContain('Invoice reminders');
    expect(card.textContent).not.toContain('with details');
    expect(card.textContent).toContain('Build it?');
    // Shown as Markdown, not as raw text.
    expect(
      within(screen.getByTestId('plan-gate-document')).getByTestId(
        'plan-document'
      ).textContent
    ).toBe('the spec text');
    expect(
      screen.getAllByTestId('plan-gate-option').map(b => b.textContent)
    ).toEqual(['Approve', 'Change the spec', 'Stop']);

    fireEvent.change(screen.getByTestId('plan-gate-input'), {
      target: { value: 'Shorter.' },
    });
    fireEvent.click(screen.getAllByTestId('plan-gate-option')[1]);
    await waitFor(() =>
      expect(state.plans.answer).toHaveBeenCalledWith(
        'r1',
        'approve',
        'Change the spec',
        'Shorter.'
      )
    );
  });

  test('a refused answer says why and leaves the options to try again', async () => {
    state.plans.waiting$.setValue([run()]);
    state.plans.answer = vi.fn(async () => {
      throw new Error('Only who started the run answers its gates');
    });
    render(<NeedsYou />);
    fireEvent.click(screen.getAllByTestId('plan-gate-option')[0]);
    await waitFor(() =>
      expect(screen.getByTestId('plan-gate').textContent).toContain(
        'Only who started the run answers its gates'
      )
    );
    expect(
      (screen.getAllByTestId('plan-gate-option')[0] as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  test('a running step’s agent question is shown with the step it comes from', async () => {
    state.plans.runs$.setValue([
      run({
        status: 'running',
        steps: [
          step('build', { status: 'running', jobId: 'job7' }),
          step('later'),
        ],
      }),
    ]);
    state.runner.get = vi.fn(async () => ({
      questions: [{ id: 'q1', kind: 'question', text: 'Which table?' }],
    }));
    render(<NeedsYou />);
    const card = await screen.findByTestId('plan-step-question');
    expect(state.runner.get).toHaveBeenCalledWith('ws', 'job7');
    expect(card.textContent).toContain('Software factory: build');
    expect(card.textContent).toContain('job7: Which table?');
  });

  test('a step taken on as a run here asks under its own row, not twice', async () => {
    state.runs.agentRuns$.setValue([{ remoteJobId: 'job7' }]);
    state.plans.runs$.setValue([
      run({
        status: 'running',
        steps: [
          step('build', { status: 'running', jobId: 'job7' }),
          step('check', { status: 'running', jobId: 'job8' }),
        ],
      }),
    ]);
    render(<NeedsYou />);
    await waitFor(() => expect(state.runner.get).toHaveBeenCalled());
    expect(state.runner.get.mock.calls).toEqual([['ws', 'job8']]);
  });

  test('with the flag off nothing is read or shown', () => {
    state.flag.flags.enable_plans.$.setValue(false);
    state.plans.waiting$.setValue([run()]);
    state.plans.runs$.setValue([run()]);
    render(
      <>
        <NeedsYou />
        <PlansSection now={0} />
      </>
    );
    expect(state.plans.watch).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-gate')).toBeNull();
    expect(screen.queryByTestId('agents-page-plans')).toBeNull();
  });

  test('plan runs list with progress, open to their steps, and stop', async () => {
    state.plans.runs$.setValue([
      run({
        id: 'old',
        status: 'failed',
        error: 'The step verify failed',
        steps: [
          step('build', {
            status: 'done',
            attempt: 2,
            branch: 'plan/old00000/build',
          }),
          step('verify', {
            status: 'failed',
            role: 'verifier',
            error: 'Still failing after 2 rounds\nmore',
            rounds: 2,
            maxRounds: 2,
          }),
        ],
        skipped: ['build-frontend'],
      }),
      run(),
    ]);
    render(<PlansSection now={0} />);
    const rows = screen.getAllByTestId('plan-run');
    // What is going comes first.
    expect(rows[0].textContent).toContain('needs you');
    expect(rows[0].textContent).toContain('1/3 · approve · 5m ago');
    expect(rows[1].textContent).toContain('failed');
    expect(rows[1].textContent).toContain('The step verify failed');
    // Only a run that can still move can be stopped.
    expect(screen.getAllByTestId('plan-run-stop')).toHaveLength(1);

    fireEvent.click(rows[1].querySelector('button') as HTMLButtonElement);
    const steps = screen.getByTestId('plan-run-steps').textContent ?? '';
    expect(steps).toContain('attempt 2');
    expect(steps).toContain('plan/old00000/build');
    expect(steps).toContain('sent work back 2/2');
    expect(steps).toContain('Still failing after 2 rounds');
    expect(steps).not.toContain('more');
    expect(steps).toContain('Not run, nothing to do: build-frontend');

    fireEvent.click(screen.getByTestId('plan-run-stop'));
    await waitFor(() => expect(state.plans.stop).toHaveBeenCalledWith('r1'));
  });

  test('an open run draws its steps as a graph, and a picked step shows its document', () => {
    state.plans.runs$.setValue([
      run({
        steps: [
          step('spec', { status: 'done', output: 'the spec text' }),
          step('approve', {
            kind: 'gate',
            role: null,
            needs: ['spec'],
            status: 'waiting',
            question: 'Build it?',
            options: ['Approve', 'Stop'],
            redoes: ['spec'],
          }),
          step('build', { needs: ['approve'], writes: ['backend'] }),
          step('verify', {
            needs: ['build'],
            role: 'verifier',
            sendsBack: ['build'],
            maxRounds: 3,
          }),
        ],
      }),
    ]);
    render(<PlansSection now={0} />);
    fireEvent.click(
      screen.getByTestId('plan-run').querySelector('button') as HTMLElement
    );
    const graph = screen.getByTestId('plan-graph');
    const nodes = screen.getAllByTestId('plan-graph-node');
    expect(nodes.map(node => node.dataset.status)).toEqual([
      'done',
      'waiting',
      'pending',
      'pending',
    ]);
    // Three arrows on, two back (the gate to spec, the check to build).
    expect(graph.querySelectorAll('path[data-kind="needs"]')).toHaveLength(3);
    expect(graph.querySelectorAll('path[data-kind="back"]')).toHaveLength(2);
    expect(graph.querySelectorAll('path[data-done]')).toHaveLength(1);
    // Until a step is picked, the one waiting is shown.
    const detail = () => screen.getByTestId('plan-graph-detail').textContent;
    expect(detail()).toContain('Asks: Build it? (Approve / Stop)');
    expect(detail()).toContain('can send back spec');

    fireEvent.click(nodes[0]);
    expect(detail()).toContain('the spec text');
    fireEvent.click(nodes[3]);
    expect(detail()).toContain('a check: can send back build, up to 3 times');
    fireEvent.click(nodes[2]);
    expect(detail()).toContain('may change: backend');
  });

  test('a plan can be drawn before it is run', () => {
    state.plans.templates$.setValue([
      {
        id: 'software-factory',
        name: 'Software factory',
        description: 'Researcher, planner, builders.',
        steps: [
          { id: 'spec', kind: 'agent', role: 'planner', needs: [] },
          {
            id: 'approve',
            kind: 'gate',
            role: null,
            needs: ['spec'],
            question: 'Build it?',
            options: ['Approve'],
          },
        ],
      },
      // From a server that sends no steps: nothing to draw, so not offered.
      { id: 'old', name: 'Old', description: '' },
    ]);
    render(<PlansSection now={0} />);
    expect(state.plans.loadTemplates).toHaveBeenCalled();
    const chips = screen.getAllByTestId('plan-template');
    expect(chips.map(chip => chip.textContent)).toEqual(['Software factory']);
    expect(screen.queryByTestId('plan-graph')).toBeNull();
    fireEvent.click(chips[0]);
    const nodes = screen.getAllByTestId('plan-graph-node');
    expect(nodes.map(node => node.textContent)).toEqual([
      'specplanner',
      'approveyou decide',
    ]);
    // No run, so no step has a state.
    expect(nodes[0].dataset.status).toBeUndefined();
    fireEvent.click(chips[0]);
    expect(screen.queryByTestId('plan-graph')).toBeNull();
  });
});
