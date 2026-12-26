/**
 * @vitest-environment happy-dom
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@notesgraph/component', () => ({
  Progress: ({ value }: { value: number }) => (
    <div data-testid="embedding-progress" data-value={value} />
  ),
}));

vi.mock('@notesgraph/i18n', () => {
  const messages: Record<string, string> = {
    'com.notesgraph.settings.workspace.indexer-embedding.embedding.progress.syncing':
      'Syncing',
    'com.notesgraph.settings.workspace.indexer-embedding.embedding.progress.paused':
      'Paused',
    'com.notesgraph.settings.workspace.indexer-embedding.embedding.progress.paused-description':
      "Embedding is paused: the server's embedding model isn't working. It resumes by itself once the model works again.",
  };
  const t = new Proxy(
    {},
    { get: (_target, key: string) => () => messages[key] ?? key }
  );
  return { useI18n: () => t };
});

import EmbeddingProgress from './embedding-progress';

afterEach(cleanup);

describe('EmbeddingProgress', () => {
  test('a paused job shows that it is paused, and why', () => {
    render(
      <EmbeddingProgress
        status={{
          embedded: 2,
          total: 5,
          pausedReason:
            'snowflake-arctic-embed-m: Expected 1024 dimensions, got 768; pick a model that outputs 1024',
        }}
      />
    );

    const title = screen.getByTestId('embedding-progress-title');
    expect(title.dataset.progress).toBe('paused');
    expect(title.textContent).toContain('Paused');
    expect(screen.getByTestId('embedding-progress-count').textContent).toBe(
      '2/5'
    );
    const paused = screen.getByTestId('embedding-progress-paused');
    expect(paused.textContent).toContain("isn't working");
    expect(paused.textContent).toContain('got 768');
  });

  test('a running job shows no pause', () => {
    render(<EmbeddingProgress status={{ embedded: 2, total: 5 }} />);

    expect(
      screen.getByTestId('embedding-progress-title').dataset.progress
    ).toBe('syncing');
    expect(screen.queryByTestId('embedding-progress-paused')).toBeNull();
  });
});
