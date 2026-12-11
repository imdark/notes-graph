import type { AutomationRun } from '@notesgraph/core/modules/agents';
import { describe, expect, test, vi } from 'vitest';

vi.mock('@notesgraph/core/modules/agents', () => ({}));

import { automationRunFailure, runFailed } from './run-failure';

const automation = {
  id: 'a1',
  name: 'Turn YouTube links into transcript notes',
  runtime: 'shell' as const,
};

const run = (changes: Partial<AutomationRun> = {}): AutomationRun => ({
  id: 'r1',
  versionId: 'v1',
  target: 'laptop',
  trigger: { type: 'manual' },
  status: 'failed',
  attempt: 1,
  output: null,
  error: '1 of 1 videos failed: HTTP Error 403: Forbidden',
  jobId: 'j1',
  createdAt: 1_796_943_204,
  startedAt: 1_796_943_205,
  finishedAt: 1_796_943_230,
  ...changes,
});

test('only a run that failed or timed out is worth a fix', () => {
  expect(runFailed(run())).toBe(true);
  expect(runFailed(run({ status: 'timed_out' }))).toBe(true);
  for (const status of [
    'queued',
    'running',
    'succeeded',
    'cancelled',
  ] as const) {
    expect(runFailed(run({ status }))).toBe(false);
  }
});

describe('a failed run as a failure for the Fix it agent', () => {
  test('from the runs list: what failed, the error, and the device to fix it on', () => {
    const failure = automationRunFailure(automation, run(), 'Laptop');
    expect(failure.title).toMatch(
      /^Automation "Turn YouTube links into transcript notes" failed on Laptop \(.+\)$/
    );
    expect(failure.deviceKey).toBe('laptop');
    expect(failure.details[0]).toBe(
      'Run r1 of the automation "Turn YouTube links into transcript notes" (a1, shell), failed. Started by manual, on Laptop (laptop).'
    );
    expect(failure.details[1]).toBe(
      'Error: 1 of 1 videos failed: HTTP Error 403: Forbidden'
    );
    // No log or code was read yet, so none is claimed.
    expect(failure.details.join('\n')).not.toMatch(
      /its log|printed nothing|Its code/
    );
    expect(failure.details.at(-1)).toMatch(/^Find why this run failed/);
  });

  test('read in full: the end of the log, the input and the code, one block each', () => {
    const logs = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join(
      '\n'
    );
    const failure = automationRunFailure(
      automation,
      run({ logs, input: { url: 'https://youtu.be/CVtd7Me_uP4' } }),
      'Laptop',
      'const x = 1;\nreturn x;'
    );
    expect(failure.details).toContain(
      'Its input: {"url":"https://youtu.be/CVtd7Me_uP4"}'
    );
    const log = failure.details.find(d => d.startsWith('End of its log:'));
    expect(log?.split('\n')).toHaveLength(41);
    expect(log).toContain('line 21\n');
    expect(log).not.toContain('line 20\n');
    expect(failure.details).toContain('Its code:\nconst x = 1;\nreturn x;');
  });

  test('the same run has the same title either way, so it is one fix', () => {
    const light = automationRunFailure(automation, run(), 'Laptop');
    const full = automationRunFailure(
      automation,
      run({ logs: 'x', input: 'y' }),
      'Laptop',
      'code'
    );
    expect(full.title).toBe(light.title);
  });

  test('says how it ended, how it was started and which attempt', () => {
    const failure = automationRunFailure(
      automation,
      run({
        status: 'timed_out',
        attempt: 2,
        error: null,
        logs: '',
        trigger: { type: 'hook', hook: 'prestart' },
      }),
      'Laptop'
    );
    expect(failure.title).toContain('timed out on Laptop');
    expect(failure.details[0]).toContain(
      'timed out on attempt 2. Started by the prestart hook'
    );
    expect(failure.details[1]).toBe('Error: none given');
    expect(failure.details).toContain('It printed nothing.');
  });

  test('a long error, input and code are cut', () => {
    const failure = automationRunFailure(
      automation,
      run({ error: 'e'.repeat(5000), input: 'i'.repeat(5000), logs: '' }),
      'Laptop',
      'c'.repeat(20_000)
    );
    expect(failure.details[1].length).toBeLessThan(1600);
    expect(failure.details[2].length).toBeLessThan(700);
    expect(
      failure.details.find(d => d.startsWith('Its code:'))?.length
    ).toBeLessThan(8100);
  });
});
