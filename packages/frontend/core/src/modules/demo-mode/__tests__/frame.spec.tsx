/**
 * @vitest-environment happy-dom
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { syncDemoMode } from '../demo-mode';
import { DemoModeFrame } from '../views/frame';

const openAt = (url: string) => window.history.replaceState(null, '', url);

/** Load the app at `url`, as the root settles demo mode with the flag on. */
const startAt = (url: string) => {
  openAt(url);
  syncDemoMode(window.location.search, true);
};

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  openAt('/');
});

describe('DemoModeFrame', () => {
  test('marks the page for the demo frame with ?demo=1', () => {
    startAt('/?demo=1');
    const { unmount } = render(<DemoModeFrame />);
    expect(document.documentElement.dataset.demoMode).toBe('true');
    unmount();
    expect(document.documentElement.dataset.demoMode).toBeUndefined();
  });

  test('leaves the page alone otherwise', () => {
    startAt('/workspace/w1/all');
    render(<DemoModeFrame />);
    expect(document.documentElement.dataset.demoMode).toBeUndefined();
  });
});
