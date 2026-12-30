/**
 * @vitest-environment happy-dom
 */
import type { AgentRun, RemoteQuestion } from '@notesgraph/core/modules/agents';
import { describe, expect, test } from 'vitest';

import { displayStatus, type RemoteRunState } from './use-run-questions';

const run = { id: 'run-1', status: 'running' } as AgentRun;
const question = { id: 'q1' } as RemoteQuestion;

const remote = (fields: Partial<RemoteRunState>): RemoteRunState => ({
  questions: [],
  jobStatus: 'running',
  runAfter: null,
  ...fields,
});

describe('displayStatus', () => {
  test.each([
    ['held', 'queued'],
    ['queued', 'queued'],
    ['running', 'running'],
    ['waiting', 'waiting'],
    ['done', 'done'],
    ['error', 'error'],
    ['cancelled', 'cancelled'],
    ['moved', 'running'],
  ])('a job whose latest record is %s reads as %s', (state, shown) => {
    expect(displayStatus(run, remote({ state }))).toBe(shown);
  });

  test('the record wins over a question left open when the run ended', () => {
    expect(
      displayStatus(
        run,
        remote({ state: 'done', jobStatus: 'done', questions: [question] })
      )
    ).toBe('done');
  });

  test('without a record (an older server) the questions and status decide', () => {
    expect(displayStatus(run, remote({ questions: [question] }))).toBe(
      'waiting'
    );
    expect(displayStatus(run, remote({ jobStatus: 'error' }))).toBe('error');
  });

  test('a run whose own row has ended keeps that status', () => {
    expect(
      displayStatus({ ...run, status: 'done' }, remote({ state: 'waiting' }))
    ).toBe('done');
  });
});
