import { describe, expect, test } from 'vitest';

import { devServerRefusal } from './dev-allowed';

describe('devServerRefusal', () => {
  test('a dev server may start when the switch is unset or off', () => {
    expect(devServerRefusal({})).toBeNull();
    expect(devServerRefusal({ NOTESGRAPH_NO_DEV_SERVER: '' })).toBeNull();
    expect(devServerRefusal({ NOTESGRAPH_NO_DEV_SERVER: '0' })).toBeNull();
    expect(devServerRefusal({ NOTESGRAPH_NO_DEV_SERVER: 'false' })).toBeNull();
  });

  test('the switch refuses, and says what to do instead', () => {
    const refusal = devServerRefusal({ NOTESGRAPH_NO_DEV_SERVER: '1' });
    expect(refusal).toContain('Dev servers are turned off here');
    expect(refusal).toContain('no memory to spare');
    expect(refusal).toContain('not seen in a browser');
    expect(devServerRefusal({ NOTESGRAPH_NO_DEV_SERVER: 'TRUE' })).toContain(
      'no memory to spare'
    );
  });

  test('other text is given as the reason', () => {
    expect(
      devServerRefusal({
        NOTESGRAPH_NO_DEV_SERVER: 'the runner shares the production host',
      })
    ).toContain(': the runner shares the production host.');
  });
});
