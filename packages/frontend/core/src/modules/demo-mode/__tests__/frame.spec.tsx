/**
 * @vitest-environment happy-dom
 */

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { DemoModeFrame } from '../views/frame';

const openAt = (url: string) => window.history.replaceState(null, '', url);

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  openAt('/');
});

describe('DemoModeFrame', () => {
  test('marks the page for the demo frame with ?demo=1', () => {
    openAt('/?demo=1');
    const { unmount } = render(<DemoModeFrame />);
    expect(document.documentElement.dataset.demoMode).toBe('true');
    unmount();
    expect(document.documentElement.dataset.demoMode).toBeUndefined();
  });

  test('leaves the page alone otherwise', () => {
    openAt('/workspace/w1/all');
    render(<DemoModeFrame />);
    expect(document.documentElement.dataset.demoMode).toBeUndefined();
  });
});
