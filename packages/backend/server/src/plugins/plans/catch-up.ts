/**
 * A plan run as a catch-up (registry/catch-up.ts): the gates waiting on the
 * person first, then each step under one fixed tag, then one next move.
 */
import {
  type CatchUp,
  firstLine,
  nextMove,
  pickOf,
  type Thread,
  type Waiting,
  withoutMark,
} from '../registry/catch-up';
import type { PlanRunDto, PlanStepDto } from './service';

const ENDED = new Set(['done', 'failed', 'stopped']);

const stepName = (step: PlanStepDto) =>
  step.role ? `${step.id} (${step.role})` : step.id;

function stepThread(step: PlanStepDto, ended: boolean): Thread {
  const thread = (tag: Thread['tag'], detail: string) => ({
    name: stepName(step),
    tag,
    detail,
  });
  switch (step.status) {
    case 'done': {
      if (step.kind === 'gate') {
        return thread('done', `answered: ${firstLine(step.output) ?? '-'}`);
      }
      const document = step.produces ?? 'its document';
      const line = firstLine(step.output);
      return thread(
        'done',
        line
          ? `wrote ${document}: ${line}`
          : `found nothing: ${document} is empty`
      );
    }
    case 'waiting':
      return thread('waiting on you', `asks: ${step.question ?? 'a question'}`);
    case 'failed':
      return thread(
        'blocked',
        firstLine(step.error) ?? 'failed, without a reason'
      );
    case 'running':
      return thread(
        'running',
        step.attempt > 1 ? `attempt ${step.attempt}` : 'working'
      );
    default:
      return ended
        ? thread('dropped', 'never started')
        : thread(
            'running',
            step.needs.length
              ? `not started; needs ${step.needs.join(', ')}`
              : 'not started'
          );
  }
}

export function planCatchUp(run: PlanRunDto): CatchUp {
  const ended = ENDED.has(run.status);
  const waiting: Waiting[] = run.steps
    .filter(step => step.kind === 'gate' && step.status === 'waiting')
    .map(step => ({
      question: step.question ?? step.id,
      pick: pickOf(step.options ?? []),
      options: (step.options ?? []).map(withoutMark),
      evidence: step.shows?.length ? `read ${step.shows.join(', ')}` : null,
      from: `${run.name}: ${step.id}`,
    }));
  const listed = new Set(run.steps.map(step => step.id));
  const threads = [
    ...run.steps.map(step => stepThread(step, ended)),
    ...run.skipped
      .filter(id => !listed.has(id))
      .map(id => ({
        name: id,
        tag: 'dropped' as const,
        detail: 'skipped: no work to do',
      })),
  ];
  return { waiting, threads, next: nextMove(waiting, threads) };
}
