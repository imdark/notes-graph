/**
 * @vitest-environment happy-dom
 */
import type { AgentRun, RemoteDecision } from '@notesgraph/core/modules/agents';
import type * as Infra from '@notesgraph/infra';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

// As in agent-run-changes.spec.ts: the real ones load the whole AI graph.
vi.mock('@notesgraph/core/blocksuite/ai/effects/shared', () => ({
  registerAISharedEffects: () => {},
}));
vi.mock('@notesgraph/core/blocksuite/ai/components/text-renderer', () => ({
  LitTextRenderer: ({ answer }: { answer: string }) => <p>{answer}</p>,
}));
vi.mock('@notesgraph/core/components/hooks/notesgraph/use-ai-specs', () => ({
  useAISpecs: () => [],
}));
vi.mock('@notesgraph/infra', async importOriginal => ({
  ...(await importOriginal<typeof Infra>()),
  useService: () => ({
    workbench: { openDoc: () => {} },
    appTheme: { themeSignal: null },
  }),
}));

import { AgentRunChanges } from './agent-run-changes';
import { AgentRunDecisions, linkParts } from './agent-run-decisions';

const decision = (overrides: Partial<RemoteDecision> = {}): RemoteDecision => ({
  id: 'd1',
  decision: 'Use the 2024 price list',
  why: 'The 2025 one is not out yet.',
  evidence: null,
  result: null,
  at: 1,
  ...overrides,
});

const run: AgentRun = {
  id: 'run-1',
  agentId: 'agent-1',
  agentName: 'Worker',
  targetKind: 'block',
  docId: 'doc-1',
  blockId: 'block-1',
  status: 'done',
  startedAt: 0,
  remoteJobId: 'job-1',
};

afterEach(cleanup);

describe('linkParts', () => {
  test('plain text is one part', () => {
    expect(linkParts('npm test passed')).toEqual([{ text: 'npm test passed' }]);
  });

  test('a URL ending a sentence leaves the full stop out', () => {
    expect(linkParts('See https://github.com/o/r/pull/9.')).toEqual([
      { text: 'See ' },
      {
        url: 'https://github.com/o/r/pull/9',
        label: 'https://github.com/o/r/pull/9',
      },
      { text: '.' },
    ]);
  });

  test('a URL in brackets leaves the closing one out, but keeps its own', () => {
    expect(linkParts('(https://x.dev/a), https://w.org/F_(b)')).toEqual([
      { text: '(' },
      { url: 'https://x.dev/a', label: 'https://x.dev/a' },
      { text: '), ' },
      { url: 'https://w.org/F_(b)', label: 'https://w.org/F_(b)' },
    ]);
  });

  test('a Markdown link shows its label', () => {
    expect(
      linkParts('jobs.ts:2079 and [the PR](https://github.com/o/r/pull/9)')
    ).toEqual([
      { text: 'jobs.ts:2079 and ' },
      { url: 'https://github.com/o/r/pull/9', label: 'the PR' },
    ]);
  });

  test('a link that is not http(s) stays text', () => {
    expect(linkParts('javascript:alert(1) ftp://x')).toEqual([
      { text: 'javascript:alert(1) ftp://x' },
    ]);
  });
});

describe('AgentRunDecisions', () => {
  test('lists each decision in order, numbered, with what it has', () => {
    render(
      <AgentRunDecisions
        decisions={[
          decision({
            evidence: 'Price note, https://example.com/prices',
            result: 'Totals match the invoice.',
          }),
          decision({
            id: 'd2',
            decision: 'Decision 1 was wrong: use the 2025 list',
            why: 'It came out today.',
          }),
        ]}
      />
    );
    expect(screen.getByText('Decisions (2)')).toBeTruthy();
    const rows = screen.getAllByTestId('agent-run-decision');
    expect(rows.map(row => row.textContent)).toEqual([
      '1.Use the 2024 price listWhyThe 2025 one is not out yet.EvidencePrice note, https://example.com/pricesResultTotals match the invoice.',
      '2.Decision 1 was wrong: use the 2025 listWhyIt came out today.',
    ]);
    const link = within(rows[0]).getByRole('link');
    expect(link.getAttribute('href')).toBe('https://example.com/prices');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
    // A row without evidence or a result shows neither label.
    expect(within(rows[1]).queryByText('Evidence')).toBeNull();
    expect(within(rows[1]).queryByText('Result')).toBeNull();
  });

  test('a row whose why was lost still shows its decision', () => {
    render(<AgentRunDecisions decisions={[decision({ why: '' })]} />);
    const row = screen.getByTestId('agent-run-decision');
    expect(row.textContent).toBe('1.Use the 2024 price list');
  });

  test('a run that logged none shows no section', () => {
    render(<AgentRunDecisions decisions={[]} />);
    expect(screen.queryByTestId('agent-run-decisions')).toBeNull();
  });
});

describe('Changes tab', () => {
  const changes = (decisions?: RemoteDecision[]) =>
    render(
      <AgentRunChanges
        run={run}
        summary="Updated the totals."
        changes={null}
        decisions={decisions}
        loading={false}
        onClose={() => {}}
      />
    );

  test('the summary counts the decisions and jumps to them', () => {
    changes([decision(), decision({ id: 'd2' })]);
    const count = screen.getByTestId('agent-changes-decision-count');
    expect(count.textContent).toBe('2 decisions');
    const section = screen.getByTestId('agent-run-decisions');
    const scrollIntoView = vi.fn();
    section.scrollIntoView = scrollIntoView;
    fireEvent.click(count);
    expect(scrollIntoView).toHaveBeenCalled();
  });

  test('one decision is counted in the singular', () => {
    changes([decision()]);
    expect(screen.getByTestId('agent-changes-decision-count').textContent).toBe(
      '1 decision'
    );
  });

  test('a run without a log has no count and no section', () => {
    changes();
    expect(screen.queryByTestId('agent-changes-decision-count')).toBeNull();
    expect(screen.queryByTestId('agent-run-decisions')).toBeNull();
    expect(screen.getByText('Updated the totals.')).toBeTruthy();
  });
});
