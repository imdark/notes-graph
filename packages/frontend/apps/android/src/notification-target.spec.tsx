/**
 * @vitest-environment happy-dom
 */
import type { Workbench } from '@notesgraph/core/modules/workbench';
import { useBindWorkbenchToBrowserRouter } from '@notesgraph/core/modules/workbench/view/browser-adapter';
import { createNavigableHistory } from '@notesgraph/core/utils/navigable-history';
import { LiveData } from '@notesgraph/infra';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { openTarget, targetPage } from './notification-target';

const HOME = '/workspace/ws-1/home';

/** The parts of a workbench a page is opened through, before it is shown. */
function createWorkbench() {
  const history = createNavigableHistory();
  const view = { history, location$: new LiveData(history.location) };
  history.listen(({ location }) => view.location$.next(location));
  return {
    basename$: new LiveData('/'),
    activeView$: new LiveData(view),
    open: (to: string) => history.push(to),
    openDoc: vi.fn(),
  } as unknown as Workbench;
}

/** The workspace's page, joined to the router as MobileWorkbenchRoot does. */
const Page = ({ workbench }: { workbench: Workbench }) => {
  const { pathname, search } = useLocation();
  useBindWorkbenchToBrowserRouter(workbench, '/workspace/ws-1');
  useEffect(() => {
    workbench.basename$.next('/workspace/ws-1');
  }, [workbench]);
  return pathname + search;
};

let container: HTMLElement;
let root: Root;
const show = (workbench: Workbench) =>
  act(() =>
    root.render(
      <MemoryRouter initialEntries={[HOME]}>
        <Page workbench={workbench} />
      </MemoryRouter>
    )
  );

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe('openTarget', () => {
  const ask = { jobId: 'job-1', askQuestionId: 'question-1' };

  test('a target that arrives before the page is showing is asked for again, and then opens', () => {
    const workbench = createWorkbench();
    // Native stops asking once it is told the page opened.
    let opened = openTarget(workbench, 'ws-1', ask);
    show(workbench);
    expect(container.textContent).toBe(HOME);

    if (!opened) act(() => void (opened = openTarget(workbench, 'ws-1', ask)));
    expect(opened).toBe(true);
    expect(container.textContent).toBe(
      '/workspace/ws-1/agents?job=job-1&ask=question-1'
    );
  });

  test('opens a note at its block, and the Agents page for nothing in particular', () => {
    const workbench = createWorkbench();
    show(workbench);
    act(() => {
      openTarget(workbench, 'ws-1', { docId: 'doc-1', blockId: 'block-1' });
    });
    expect(workbench.openDoc).toHaveBeenCalledWith(
      expect.objectContaining({ docId: 'doc-1', blockIds: ['block-1'] })
    );
    act(() => void openTarget(workbench, 'ws-1', {}));
    expect(container.textContent).toBe('/workspace/ws-1/agents');
  });
});

test('the page for each kind of target', () => {
  expect(targetPage({ capture: true })).toBe('/capture');
  expect(targetPage({ journal: '2026-12-24' })).toBe(
    '/journals?date=2026-12-24'
  );
  expect(targetPage({ jobId: 'a b', docId: 'doc-1' })).toBe(
    '/agents?job=a%20b'
  );
  expect(targetPage({ docId: 'doc-1' })).toBeNull();
});
