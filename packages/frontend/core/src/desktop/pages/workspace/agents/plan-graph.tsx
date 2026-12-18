import {
  layoutPlan,
  PLAN_NODE_HEIGHT,
  PLAN_NODE_WIDTH,
  type PlanStep,
  type PlanStepShape,
} from '@notesgraph/core/modules/agents';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { PlanDocument } from './plan-document';
import * as styles from './plan-graph.css';

/**
 * A plan as a graph: a box per step, an arrow from each step it waits on,
 * a dashed arrow back to each step a check or a gate can send back. Given a
 * run's steps, each box shows where its step stands, and the graph follows
 * the run as it is read again. Picking a box shows the step under the graph.
 */

/** A step of a run, or of a plan nobody has run (no status). */
export type PlanGraphItem = PlanStepShape & Partial<PlanStep>;

const MARKS: Record<string, string> = {
  done: '✓',
  running: '●',
  waiting: '?',
  failed: '✗',
  pending: '·',
  skipped: '–',
};

const STATUS_WORDS: Record<string, string> = {
  done: 'done',
  running: 'running',
  waiting: 'waiting for you',
  failed: 'failed',
  pending: 'not started',
  skipped: 'not run: nothing to do',
};

/** The line under a box's name: who does it, and how it is going. */
const nodeNote = (step: PlanGraphItem) =>
  [
    step.kind === 'gate' ? 'you decide' : step.role,
    step.attempt && step.attempt > 1 ? `attempt ${step.attempt}` : null,
    step.rounds ? `sent back ${step.rounds}/${step.maxRounds}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

const StepDetail = ({ step }: { step: PlanGraphItem }) => {
  const facts = [
    step.kind === 'gate' ? 'A gate: it waits for you' : `Role: ${step.role}`,
    step.status ? STATUS_WORDS[step.status] : null,
    step.needs.length ? `waits on ${step.needs.join(', ')}` : 'starts the plan',
    step.writes?.length ? `may change: ${step.writes.join(', ')}` : null,
    step.sendsBack?.length
      ? `a check: can send back ${step.sendsBack.join(', ')}, up to ${step.maxRounds} times`
      : null,
    step.redoes?.length ? `can send back ${step.redoes.join(', ')}` : null,
    step.branch ? `branch ${step.branch}` : null,
  ].filter(Boolean);
  // A gate's output is the option picked; an agent's is its document.
  const answer = step.kind === 'gate' ? step.output : null;
  const document = step.kind === 'agent' ? step.output : null;
  return (
    <div className={styles.detail} data-testid="plan-graph-detail">
      <span className={styles.detailTitle}>{step.id}</span>
      <span>{facts.join(' · ')}</span>
      {step.question ? (
        <span>
          Asks: {step.question}
          {step.options?.length ? ` (${step.options.join(' / ')})` : ''}
        </span>
      ) : null}
      {answer ? <span>Answered: {answer}</span> : null}
      {step.error ? (
        <span className={styles.detailError}>{step.error}</span>
      ) : null}
      {document && step.status === 'running' ? (
        <span>It is running again. Its document from the last time:</span>
      ) : null}
      {document ? (
        <PlanDocument className={styles.detailDocument} text={document} />
      ) : step.kind === 'agent' && step.status ? (
        <span>
          {step.status === 'done'
            ? 'It wrote no document.'
            : 'Its document shows here once it is written.'}
        </span>
      ) : null}
    </div>
  );
};

export const PlanGraph = ({
  steps,
  skipped,
}: {
  steps: PlanGraphItem[];
  /** Steps of the plan that had no work and did not run. */
  skipped?: string[];
}) => {
  const layout = useMemo(() => layoutPlan(steps), [steps]);
  const byId = useMemo(
    () => new Map(steps.map(step => [step.id, step])),
    [steps]
  );
  const [picked, setPicked] = useState<string | null>(null);
  // Until one is picked, the step going or waiting now is the one shown.
  const current = steps.find(
    step => step.status === 'running' || step.status === 'waiting'
  );
  const selected = byId.get(picked ?? '') ?? current ?? null;
  const arrowId = useId();

  // A long plan is wider than the page: keep the step going now in view,
  // a column of what came before it showing, as the run moves along.
  const scroller = useRef<HTMLDivElement>(null);
  const currentX = layout.nodes.find(node => node.id === current?.id)?.x;
  useEffect(() => {
    const el = scroller.current;
    if (!el || currentX === undefined) return;
    const left = Math.max(0, currentX - PLAN_NODE_WIDTH - 60);
    if (typeof el.scrollTo === 'function') el.scrollTo({ left });
    else el.scrollLeft = left;
  }, [currentX]);
  const live = steps.some(step => step.status);

  return (
    <div className={styles.wrap} data-testid="plan-graph">
      <div className={styles.scroll} ref={scroller}>
        <div
          className={styles.canvas}
          style={{ width: layout.width, height: layout.height }}
        >
          <svg
            className={styles.edges}
            width={layout.width}
            height={layout.height}
            aria-hidden="true"
          >
            <defs>
              <marker
                id={arrowId}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path className={styles.arrow} d="M 0 0 L 8 4 L 0 8 z" />
              </marker>
            </defs>
            {layout.edges.map(edge => {
              const from = byId.get(edge.from);
              return (
                <path
                  key={`${edge.from}>${edge.to}:${edge.kind}`}
                  className={styles.edge}
                  d={edge.path}
                  data-kind={edge.kind}
                  data-done={
                    (edge.kind === 'needs' && from?.status === 'done') ||
                    undefined
                  }
                  data-used={
                    (edge.kind === 'back' && !!from?.rounds) || undefined
                  }
                  markerEnd={`url(#${arrowId})`}
                />
              );
            })}
          </svg>
          {layout.nodes.map(node => {
            const step = byId.get(node.id);
            if (!step) return null;
            const note = nodeNote(step);
            return (
              <button
                key={node.id}
                className={styles.node}
                style={{
                  left: node.x,
                  top: node.y,
                  width: PLAN_NODE_WIDTH,
                  height: PLAN_NODE_HEIGHT,
                }}
                data-kind={step.kind}
                data-status={step.status}
                data-selected={selected?.id === step.id || undefined}
                aria-pressed={selected?.id === step.id}
                title={
                  step.status
                    ? `${step.id}: ${STATUS_WORDS[step.status] ?? step.status}`
                    : step.id
                }
                onClick={() => setPicked(picked === step.id ? null : step.id)}
                data-testid="plan-graph-node"
              >
                <span className={styles.nodeHead}>
                  {step.status ? (
                    <span className={styles.nodeMark} data-status={step.status}>
                      {MARKS[step.status] ?? '·'}
                    </span>
                  ) : null}
                  <span className={styles.nodeId}>{step.id}</span>
                </span>
                {note ? (
                  <span
                    className={styles.nodeNote}
                    style={step.status ? undefined : { paddingLeft: 0 }}
                  >
                    {note}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
      <div className={styles.legend}>
        <span>→ waits on</span>
        <span>⇢ dashed: can send work back</span>
        <span>Rounded: a gate, yours to answer</span>
        {live ? (
          <span>✓ done · ● running · ? waiting for you · ✗ failed</span>
        ) : null}
        {skipped?.length ? (
          <span>Not run, nothing to do: {skipped.join(', ')}</span>
        ) : null}
      </div>
      {selected ? <StepDetail step={selected} /> : null}
    </div>
  );
};
