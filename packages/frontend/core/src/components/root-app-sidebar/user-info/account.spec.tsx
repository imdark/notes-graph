/**
 * @vitest-environment happy-dom
 */

import type * as Infra from '@notesgraph/infra';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const AuthToken = vi.hoisted(() => class AuthService {});

vi.mock('@notesgraph/component', () => ({
  Avatar: ({ name, url }: { name?: string; url?: string | null }) => (
    <span data-testid="avatar" data-name={name} data-url={url ?? ''} />
  ),
}));

vi.mock('@notesgraph/core/modules/cloud', () => ({
  AuthService: AuthToken,
}));

vi.mock('@notesgraph/infra', async importOriginal => {
  const actual = await importOriginal<typeof Infra>();
  return {
    ...actual,
    useService: () => ({
      session: {
        account$: new actual.LiveData({
          id: 'u1',
          label: 'Robin Example',
          email: 'robin@example.com',
          avatar: 'https://example.com/robin.png',
        }),
      },
    }),
  };
});

import { Account } from './account';

const openAt = (url: string) => window.history.replaceState(null, '', url);

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  openAt('/');
});

describe('Account card', () => {
  test('shows the signed-in account', () => {
    openAt('/');
    render(<Account />);
    expect(screen.getByText('robin@example.com')).toBeTruthy();
    expect(screen.getByText('Robin Example')).toBeTruthy();
  });

  test('in demo mode, hides the email, name and avatar', () => {
    openAt('/?demo=1');
    render(<Account />);
    const card = screen.getByTestId('user-info-card');
    expect(card.textContent).not.toContain('robin@example.com');
    expect(card.textContent).not.toContain('Robin Example');
    expect(screen.getByTestId('avatar').dataset.url).toBe('');
  });

  test('demo mode lasts after in-app links drop the query', () => {
    openAt('/?demo=1');
    render(<Account />);
    cleanup();
    openAt('/workspace/w1/all');
    render(<Account />);
    expect(screen.getByTestId('user-info-card').textContent).not.toContain(
      'robin@example.com'
    );
  });
});
