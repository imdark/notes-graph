import { describe, expect, test } from 'vitest';

import { localOnlyReason } from '../local-only';

describe('localOnlyReason', () => {
  test("refuses a verify-app shot's page HTML", () => {
    const html =
      '/Users/me/code/ng/.verify/evidence/20261215-101500/002-after-1/after-1.html';
    expect(localOnlyReason(html)).toMatch(/stays on this machine/);
    expect(
      localOnlyReason('C:\\ng\\.verify\\evidence\\r\\001-a\\a.HTM')
    ).not.toBeNull();
  });

  test('lets the shot PNG, its console errors and other HTML through', () => {
    const step =
      '/Users/me/code/ng/.verify/evidence/20261215-101500/002-after-1';
    expect(localOnlyReason(`${step}/after-1.png`)).toBeNull();
    expect(localOnlyReason(`${step}/after-1.console.json`)).toBeNull();
    expect(localOnlyReason('/tmp/render/preview.html')).toBeNull();
    expect(localOnlyReason('/tmp/.verify.html')).toBeNull();
  });
});
