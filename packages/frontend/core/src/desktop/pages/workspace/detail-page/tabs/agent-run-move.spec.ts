/**
 * @vitest-environment happy-dom
 */
import { describe, expect, test } from 'vitest';

import { canMoveToCloud } from './agent-run-move';

describe('Continue in the cloud', () => {
  const laptop = { remoteJobId: 'job-1', deviceKey: 'laptop' } as const;

  test('offered on a laptop run that is going, waiting to start, or failed', () => {
    expect(canMoveToCloud({ ...laptop, status: 'running' }, 'running')).toBe(
      true
    );
    expect(canMoveToCloud({ ...laptop, status: 'running' }, 'queued')).toBe(
      true
    );
    // Before the first poll says how its job stands.
    expect(canMoveToCloud({ ...laptop, status: 'running' }, null)).toBe(true);
    expect(canMoveToCloud({ ...laptop, status: 'error' }, 'error')).toBe(true);
  });

  test('not on a run in the cloud already, one moving, one that ended well, or one in this browser', () => {
    expect(
      canMoveToCloud(
        { remoteJobId: 'job-1', deviceKey: 'cloud', status: 'running' },
        'running'
      )
    ).toBe(false);
    expect(canMoveToCloud({ ...laptop, status: 'running' }, 'moved')).toBe(
      false
    );
    expect(canMoveToCloud({ ...laptop, status: 'done' }, 'done')).toBe(false);
    expect(
      canMoveToCloud({ ...laptop, status: 'cancelled' }, 'cancelled')
    ).toBe(false);
    expect(
      canMoveToCloud(
        { remoteJobId: undefined, deviceKey: undefined, status: 'running' },
        null
      )
    ).toBe(false);
  });
});
