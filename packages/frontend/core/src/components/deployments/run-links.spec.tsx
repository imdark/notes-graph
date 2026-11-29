/**
 * @vitest-environment happy-dom
 */

import type {
  AndroidApkState,
  ApkRun,
  ReleaseRun,
  ReleaseState,
} from '@notesgraph/core/modules/agents';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@notesgraph/core/modules/agents', async () =>
  vi.importActual('@notesgraph/core/modules/agents/services/deployments')
);
vi.mock('@notesgraph/core/modules/workbench', () => ({
  WorkbenchService: class WorkbenchService {},
}));
vi.mock('@notesgraph/component', () => ({
  Button: ({ children }: any) => <button>{children}</button>,
  Menu: ({ children }: any) => <>{children}</>,
  MenuItem: ({ children }: any) => <div>{children}</div>,
  Input: () => <input />,
  Modal: ({ children }: any) => <div>{children}</div>,
}));

const { ProductionCard } = await import('./production-card');
const { AndroidCard } = await import('./android-card');

const runUrl = (id: number) =>
  `https://github.com/imdark/notes-graph/actions/runs/${id}`;

const releaseRun = (id: number, patch: Partial<ReleaseRun> = {}): ReleaseRun => ({
  id,
  url: runUrl(id),
  sha: String(id).padEnd(40, '0'),
  status: 'completed',
  conclusion: 'success',
  startedAt: '2026-11-12T07:04:00Z',
  durationMs: 19 * 60_000,
  rollbackTo: null,
  prs: [],
  ...patch,
});

const releaseState = (patch: Partial<ReleaseState> = {}): ReleaseState => ({
  settings: {
    repo: 'imdark/notes-graph',
    baseBranch: 'stage',
    deployBranch: 'main',
    workflowFile: 'deploy-prod.yml',
  },
  token: { source: 'secret' },
  production: {
    deployInfo: null,
    run: null,
    status: 'live',
    steps: [],
    mainSha: 'm'.repeat(40),
    stageSha: 's'.repeat(40),
    diverged: false,
  },
  next: { sha: null, commits: 0, prs: [] },
  open: [],
  history: [],
  tasks: {},
  fetchedAt: '2026-11-12T08:00:00Z',
  error: null,
  ...patch,
});

const apkRun = (patch: Partial<ApkRun> = {}): ApkRun => ({
  id: 90,
  url: runUrl(90),
  ref: 'main',
  forced: false,
  status: 'completed',
  conclusion: 'success',
  startedAt: '2026-11-13T15:40:00Z',
  durationMs: 24 * 60_000,
  skipped: false,
  ...patch,
});

const android = (patch: Partial<AndroidApkState> = {}): AndroidApkState => ({
  workflowFile: 'build-apk.yml',
  run: null,
  building: false,
  published: {
    sha: 'a'.repeat(40),
    ref: 'main',
    builtAt: '2026-11-13T16:04:00Z',
    runUrl: runUrl(89),
    source: 'manifest',
  },
  pendingChanges: null,
  error: null,
  ...patch,
});

const production = (state: ReleaseState) =>
  render(
    <ProductionCard
      state={state}
      ahead={{ jobs: 0 } as never}
      queued={() => false}
      onRelease={() => {}}
      onRedeploy={() => {}}
      onRollback={() => {}}
      onRetry={() => {}}
      onOpenFlags={() => {}}
    />
  );

/** The link that opens this GitHub run, by its text. */
const linkTo = (id: number) =>
  screen
    .getAllByRole('link')
    .filter(a => a.getAttribute('href') === runUrl(id))
    .map(a => a.textContent);

afterEach(cleanup);

describe('run links on the Deployments page', () => {
  test('the last deployment links from its words, not "run <id>"', () => {
    production(releaseState({ history: [releaseRun(7)] }));
    expect(linkTo(7)).toEqual(['Last deployed']);
    expect(screen.queryByText(/run 7/)).toBeNull();
  });

  test('a running deploy links from "Deploying", the live one from "Live since"', () => {
    const active = releaseRun(8, {
      status: 'in_progress',
      conclusion: null,
      durationMs: null,
    });
    production(
      releaseState({
        production: {
          ...releaseState().production,
          status: 'deploying',
          run: active,
        },
        history: [active, releaseRun(7)],
      })
    );
    expect(linkTo(8)).toEqual(['Deploying', 'Open run']);
    expect(linkTo(7)).toEqual(['Live since']);
    expect(screen.queryByText(/run [78]\b/)).toBeNull();
  });

  test('the APK lines link from their words', () => {
    const card = (a: AndroidApkState) =>
      render(
        <AndroidCard
          state={releaseState({ android: a })}
          busy={false}
          onBuild={() => {}}
        />
      );

    card(android({ run: apkRun({ status: 'in_progress', conclusion: null }) }));
    expect(linkTo(89)).toEqual(['APK built']);
    expect(linkTo(90)).toEqual(['APK build']);
    cleanup();

    card(android({ run: apkRun({ skipped: true }) }));
    expect(linkTo(90)).toEqual(['Skipped']);
    cleanup();

    card(android({ run: apkRun() }));
    expect(linkTo(90)).toEqual(['Last build']);
    expect(screen.queryByText(/run 90/)).toBeNull();
  });
});
