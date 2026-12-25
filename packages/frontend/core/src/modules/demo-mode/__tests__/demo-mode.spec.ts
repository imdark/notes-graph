import { describe, expect, test } from 'vitest';

import {
  DEMO_FRAME,
  maskAccountForDemo,
  resolveDemoMode,
  syncDemoMode,
  visibleWorkspaces,
} from '../demo-mode';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

describe('resolveDemoMode', () => {
  test('?demo=1 turns it on, and the tab remembers', () => {
    const storage = memoryStorage();
    expect(resolveDemoMode('?demo=1', storage)).toBe(true);
    expect(resolveDemoMode('', storage)).toBe(true);
  });

  test('?demo=0 turns it off again', () => {
    const storage = memoryStorage();
    resolveDemoMode('?demo=1', storage);
    expect(resolveDemoMode('?demo=0', storage)).toBe(false);
    expect(resolveDemoMode('', storage)).toBe(false);
  });

  test('off unless asked for, and without storage', () => {
    expect(resolveDemoMode('?mode=page', memoryStorage())).toBe(false);
    expect(resolveDemoMode('?demo=1', null)).toBe(true);
  });
});

describe('syncDemoMode', () => {
  test('with the feature flag off, ?demo=1 does nothing and a tab already in it leaves', () => {
    const storage = memoryStorage();
    resolveDemoMode('?demo=1', storage);
    expect(syncDemoMode('?demo=1', false, storage)).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  test('with the flag on, the URL decides', () => {
    const storage = memoryStorage();
    expect(syncDemoMode('?demo=1', true, storage)).toBe(true);
    expect(syncDemoMode('', true, storage)).toBe(true);
  });
});

describe('maskAccountForDemo', () => {
  test('drops the email and avatar and replaces the name', () => {
    const masked = maskAccountForDemo({
      id: 'u1',
      label: 'Robin Example',
      email: 'robin@example.com',
      avatar: 'https://example.com/robin.png',
    });
    expect(masked).toEqual({
      id: 'u1',
      label: 'Demo',
      email: undefined,
      avatar: null,
    });
  });

  test('no account stays no account', () => {
    expect(maskAccountForDemo(null)).toBeNull();
  });
});

describe('visibleWorkspaces', () => {
  const list = [{ id: 'mine' }, { id: 'demo' }, { id: 'team' }];

  test('in demo mode, only the open workspace is listed', () => {
    expect(visibleWorkspaces(list, 'demo', true)).toEqual([{ id: 'demo' }]);
  });

  test('otherwise every workspace is', () => {
    expect(visibleWorkspaces(list, 'demo', false)).toEqual(list);
  });
});

test('the frame is 1920×1080 at the demo zoom', () => {
  expect(DEMO_FRAME.width * DEMO_FRAME.zoom).toBe(1920);
  expect(DEMO_FRAME.height * DEMO_FRAME.zoom).toBe(1080);
});
