import { Button, notify } from '@notesgraph/component';
import {
  AgentRunsStore,
  openQuestions,
  planProgress,
  type PlanRun,
  planRunActive,
  PlansService,
  type PlanStep,
  RemoteAgentRunnerService,
  type RemoteQuestion,
  type WaitingGate,
  waitingGates,
} from '@notesgraph/core/modules/agents';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useLiveData, useService } from '@notesgraph/infra';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { AgentQuestionCard } from '../detail-page/tabs/agent-question';
import { relativeTime } from '../detail-page/tabs/agent-run-row';
import * as questionStyles from '../detail-page/tabs/agents.css';
import * as pageStyles from './agents-page.css';
import { PlanDocument } from './plan-document';
import { PlanGraph } from './plan-graph';
import * as styles from './plans-section.css';

/**
 * Plan runs on the Agents page: each is a group of agent runs, one per
 * step, that the server's conductor starts in turn. Their steps' runs are
 * started by the server, so they are not among the runs this device keeps;
 * this is where they show, with what they wait on the reader for.
 */

/** A question a plan step's agent run is waiting on. */
export interface PlanStepQuestion {
  run: PlanRun;
  step: PlanStep;
  jobId: string;
  question: RemoteQuestion;
}

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * What plans need from the reader: the gates their runs are stopped at, and
 * the questions their steps' agent runs ask. Empty with the flag off.
 */
export function usePlansNeedingYou(): {
  on: boolean;
  gates: WaitingGate[];
  questions: PlanStepQuestion[];
} {
  const on = useLiveData(useService(FeatureFlagService).flags.enable_plans.$);
  const plans = useService(PlansService);
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const runsStore = useService(AgentRunsStore);
  const runs = useLiveData(plans.runs$);
  const waiting = useLiveData(plans.waiting$);
  // Steps taken on as runs here ask under their own row; not twice.
  const agentRuns = useLiveData(
    useMemo(() => runsStore.watchRuns(), [runsStore])
  );
  const takenOn = useMemo(
    () =>
      [
        ...new Set(
          agentRuns
            .map(run => run.remoteJobId)
            .filter((id): id is string => !!id)
        ),
      ]
        .sort((a, b) => a.localeCompare(b))
        .join(','),
    [agentRuns]
  );

  useEffect(() => (on ? plans.watch() : undefined), [on, plans]);

  const gates = useMemo(() => (on ? waitingGates(waiting) : []), [on, waiting]);

  // The steps going now: their agent runs may ask a question or for a tool.
  const [questions, setQuestions] = useState<PlanStepQuestion[]>([]);
  useEffect(() => {
    if (!on) {
      setQuestions([]);
      return;
    }
    const asked = new Set(takenOn.split(','));
    const going = runs.flatMap(run =>
      run.status !== 'running'
        ? []
        : run.steps.flatMap(step =>
            step.status === 'running' && step.jobId && !asked.has(step.jobId)
              ? [{ run, step, jobId: step.jobId }]
              : []
          )
    );
    let stale = false;
    Promise.all(
      going.map(({ run, step, jobId }) =>
        remoteRunner
          .get(workspaceId, jobId)
          .then(job =>
            openQuestions(job).map(question => ({ run, step, jobId, question }))
          )
          // A run that can't be read asks nothing here; the next read retries.
          .catch(() => [] as PlanStepQuestion[])
      )
    )
      .then(found => {
        if (!stale) setQuestions(found.flat());
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [on, runs, remoteRunner, workspaceId, takenOn]);

  return { on: !!on, gates, questions };
}

const firstLine = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .find(Boolean) ?? '';

/** A gate under Needs you: what it asks, the documents to read, its options. */
export const PlanGateCard = ({ gate }: { gate: WaitingGate }) => {
  const plans = useService(PlansService);
  const { run, step } = gate;
  const [text, setText] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = useCallback(
    (option: string) => {
      setSending(option);
      setError(null);
      plans
        .answer(run.id, step.id, option, text)
        .catch(err => setError(errorText(err)))
        .finally(() => setSending(null));
    },
    [plans, run.id, step.id, text]
  );

  return (
    <div className={pageStyles.waitingCard} data-testid="plan-gate">
      <div className={styles.gateTitle}>
        <span className={styles.runName}>{run.name}</span>
        <span className={styles.runGoal}>{firstLine(run.goal)}</span>
      </div>
      <div className={questionStyles.questionCard}>
        <span className={questionStyles.questionLabel}>Waits for you</span>
        <p className={questionStyles.questionText}>
          {step.question ?? step.id}
        </p>
        {gate.documents.map(document =>
          document.text ? (
            <details
              key={document.name}
              className={styles.document}
              data-testid="plan-gate-document"
            >
              <summary className={styles.documentName}>
                Read: {document.name}
              </summary>
              <PlanDocument
                className={styles.documentText}
                text={document.text}
              />
            </details>
          ) : null
        )}
        <div
          className={questionStyles.questionOptions}
          data-testid="plan-gate-options"
        >
          {(step.options ?? []).map((option, index) => (
            <Button
              key={option}
              variant={index === 0 ? 'primary' : undefined}
              disabled={sending !== null}
              loading={sending === option}
              onClick={() => answer(option)}
              data-testid="plan-gate-option"
            >
              {option}
            </Button>
          ))}
        </div>
        <textarea
          className={questionStyles.questionInput}
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="What to change (optional): goes to the step sent back"
          rows={1}
          disabled={sending !== null}
          data-testid="plan-gate-input"
        />
        {error ? <p className={questionStyles.error}>{error}</p> : null}
      </div>
    </div>
  );
};

/** A plan step's agent asking something, under Needs you. */
export const PlanStepQuestionCard = ({ item }: { item: PlanStepQuestion }) => (
  <div className={pageStyles.waitingCard} data-testid="plan-step-question">
    <div className={styles.gateTitle}>
      <span className={styles.runName}>
        {item.run.name}: {item.step.id}
      </span>
      <span className={styles.runGoal}>{firstLine(item.run.goal)}</span>
    </div>
    <AgentQuestionCard jobId={item.jobId} question={item.question} />
  </div>
);

const STEP_MARKS: Record<string, string> = {
  done: '✓',
  running: '●',
  waiting: '?',
  failed: '✗',
  pending: '·',
};

const stepNote = (step: PlanStep) =>
  [
    step.kind === 'gate' ? 'you' : step.role,
    step.attempt > 1 ? `attempt ${step.attempt}` : null,
    step.maxRounds !== undefined && step.rounds
      ? `sent work back ${step.rounds}/${step.maxRounds}`
      : null,
    step.kind === 'gate' && step.status === 'done' ? step.output : null,
    step.branch,
  ]
    .filter(Boolean)
    .join(' · ');

const PlanRunRow = ({ run, now }: { run: PlanRun; now: number }) => {
  const plans = useService(PlansService);
  const active = planRunActive(run);
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const progress = planProgress(run);

  const stop = useCallback(() => {
    setStopping(true);
    plans
      .stop(run.id)
      .catch(err =>
        notify.error({
          title: "Couldn't stop the plan run",
          message: errorText(err),
        })
      )
      .finally(() => setStopping(false));
  }, [plans, run.id]);

  return (
    <div className={styles.run} data-testid="plan-run">
      <div className={styles.runHead}>
        <button
          className={styles.runToggle}
          onClick={() => setOpen(value => !value)}
          aria-expanded={open}
          title={open ? 'Hide the steps' : 'Show the steps'}
        >
          <span className={styles.status} data-status={run.status}>
            {run.status === 'waiting' ? 'needs you' : run.status}
          </span>
          <span className={styles.runName}>{run.name}</span>
          <span className={styles.runGoal}>{firstLine(run.goal)}</span>
          <span className={styles.runMeta}>
            {progress.done}/{progress.total}
            {progress.now ? ` · ${progress.now}` : ''}
            {run.createdAt
              ? ` · ${relativeTime(run.createdAt * 1000, now)}`
              : ''}
          </span>
        </button>
        {active ? (
          <Button
            variant="plain"
            onClick={stop}
            loading={stopping}
            disabled={stopping}
            data-testid="plan-run-stop"
          >
            Stop
          </Button>
        ) : null}
      </div>
      {run.error ? <span className={styles.stepError}>{run.error}</span> : null}
      {open ? <PlanGraph steps={run.steps} skipped={run.skipped} /> : null}
      {open ? (
        <ul className={styles.steps} data-testid="plan-run-steps">
          {run.steps.map(step => (
            <li key={step.id} className={styles.step}>
              <span className={styles.stepMark} data-status={step.status}>
                {STEP_MARKS[step.status] ?? '·'}
              </span>
              <span className={styles.stepId}>{step.id}</span>
              <span>{stepNote(step)}</span>
              {step.error ? (
                <span className={styles.stepError}>
                  {firstLine(step.error)}
                </span>
              ) : null}
            </li>
          ))}
          {run.skipped?.length ? (
            <li className={styles.step}>
              Not run, nothing to do: {run.skipped.join(', ')}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
};

/** Ended runs listed before "Show more". */
const ENDED_SHOWN = 3;

/**
 * The plans the server ships, each drawn on demand, and the plan runs:
 * those going, then the newest ended. Nothing with neither.
 */
export const PlansSection = ({ now }: { now: number }) => {
  const on = useLiveData(useService(FeatureFlagService).flags.enable_plans.$);
  const plans = useService(PlansService);
  const runs = useLiveData(plans.runs$);
  const templates = useLiveData(plans.templates$);
  const [all, setAll] = useState(false);
  // The plan whose graph is open.
  const [drawn, setDrawn] = useState<string | null>(null);

  useEffect(() => (on ? plans.watch() : undefined), [on, plans]);
  useEffect(() => {
    // A local workspace or an older server has none: the section stays away.
    if (on) plans.loadTemplates().catch(() => {});
  }, [on, plans]);

  const active = useMemo(() => runs.filter(planRunActive), [runs]);
  const ended = useMemo(() => runs.filter(run => !planRunActive(run)), [runs]);
  const drawable = templates.filter(template => template.steps?.length);
  if (!on || (runs.length === 0 && drawable.length === 0)) return null;
  const shown = [...active, ...(all ? ended : ended.slice(0, ENDED_SHOWN))];
  const drawnPlan = drawable.find(template => template.id === drawn);

  return (
    <section className={pageStyles.section} data-testid="agents-page-plans">
      <div className={pageStyles.sectionTitle}>
        Plans
        <span className={pageStyles.sectionCount}>
          {runs.length} {runs.length === 1 ? 'run' : 'runs'}
        </span>
      </div>
      {drawable.length > 0 ? (
        <div className={pageStyles.filters} data-testid="plan-templates">
          {drawable.map(template => (
            <button
              key={template.id}
              className={pageStyles.chip}
              data-active={drawn === template.id || undefined}
              aria-expanded={drawn === template.id}
              title={template.description}
              onClick={() =>
                setDrawn(drawn === template.id ? null : template.id)
              }
              data-testid="plan-template"
            >
              {template.name}
            </button>
          ))}
        </div>
      ) : null}
      {drawnPlan ? (
        <div className={styles.planDrawn} data-testid="plan-template-graph">
          <span className={styles.runGoal}>{drawnPlan.description}</span>
          <PlanGraph steps={drawnPlan.steps ?? []} />
          <span className={styles.runMeta}>
            Start it from a line&apos;s &quot;Assign to agent&quot; menu.
          </span>
        </div>
      ) : null}
      {shown.length > 0 ? (
        <div className={pageStyles.runs}>
          {shown.map(run => (
            <PlanRunRow key={run.id} run={run} now={now} />
          ))}
        </div>
      ) : null}
      {!all && ended.length > ENDED_SHOWN ? (
        <Button
          className={pageStyles.showMore}
          variant="plain"
          onClick={() => setAll(true)}
        >
          Show {ended.length - ENDED_SHOWN} more
        </Button>
      ) : null}
    </section>
  );
};
