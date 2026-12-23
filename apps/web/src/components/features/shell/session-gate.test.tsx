import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as DataModule from '@/data';
import type { SessionState } from '@/data';
import {
  OptionalSession,
  RequireGuest,
  RequireSession,
  isSharedListPath,
  isSharedRecipePath,
  nextQuery,
  safeNextPath,
  sharedListPath,
  sharedRecipePath,
} from './session-gate';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';

const mocks = vi.hoisted(() => ({
  state: { status: 'guest', notice: null } as SessionState,
  replace: vi.fn<(href: string) => void>(),
  pathname: '/compartida/',
}));

vi.mock('@/data', async (importOriginal) => ({
  ...(await importOriginal<typeof DataModule>()),
  useSessionState: () => mocks.state,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, push: vi.fn() }),
  usePathname: () => mocks.pathname,
}));

const at = (pathAndSearch: string) => window.history.replaceState(null, '', pathAndSearch);

describe('return target after login', () => {
  it('accepts the shared list page with its token, and builds it', () => {
    expect(sharedListPath(TOKEN)).toBe(`/compartida/?t=${TOKEN}`);
    expect(isSharedListPath(`/compartida/?t=${TOKEN}`)).toBe(true);
    expect(isSharedListPath(`/compartida?t=${TOKEN}`)).toBe(true);
    expect(safeNextPath(`/compartida/?t=${TOKEN}`)).toBe(`/compartida/?t=${TOKEN}`);
  });

  it.each([
    [null],
    [''],
    ['https://evil.test/compartida/?t=abc'],
    ['//evil.test/compartida/?t=abc'],
    ['/\\evil.test'],
    ['javascript:alert(1)'],
    ['/compartida/?t=abc&next=//evil.test'],
    ['/compartida/?t=a%2F%2Fevil'],
    ['/compartida/'],
    ['/compartida/../login/'],
    ['/compartidas/?t=abc'],
    ['/compartida/?t=abc\n'],
  ])('rejects %j and falls back to Home', (value) => {
    expect(safeNextPath(value)).toBe('/');
    expect(isSharedListPath(value)).toBe(false);
  });

  it('accepts the shared recipe page with its token, and builds it', () => {
    expect(sharedRecipePath(TOKEN)).toBe(`/receta-compartida/?t=${TOKEN}`);
    expect(isSharedRecipePath(`/receta-compartida/?t=${TOKEN}`)).toBe(true);
    expect(isSharedRecipePath(`/receta-compartida?t=${TOKEN}`)).toBe(true);
    expect(safeNextPath(`/receta-compartida/?t=${TOKEN}`)).toBe(`/receta-compartida/?t=${TOKEN}`);
    expect(safeNextPath('/receta-compartida/?t=abc')).toBe('/receta-compartida/?t=abc');
  });

  it.each([
    ['https://evil.test/receta-compartida/?t=abc'],
    ['//evil.test/receta-compartida/?t=abc'],
    ['/receta-compartida/?t=abc&next=//evil.test'],
    ['/receta-compartida/?t=a%2F%2Fevil'],
    ['/receta-compartida/'],
    ['/receta-compartida/?t='],
    ['/receta-compartida/../login/'],
    ['/receta-compartidas/?t=abc'],
    ['/receta-compartida/?t=abc\n'],
    [`/receta-compartida/?t=${'a'.repeat(65)}`],
    ['/receta-compartida/?id=abc'],
  ])('rejects the shared recipe path %j and falls back to Home', (value) => {
    expect(safeNextPath(value)).toBe('/');
    expect(isSharedRecipePath(value)).toBe(false);
  });

  it('keeps other routes of the app', () => {
    expect(safeNextPath('/recetas/ver/?id=1')).toBe('/recetas/ver/?id=1');
  });

  it('carries only a safe ?next= between login and registro', () => {
    const next = `/compartida/?t=${TOKEN}`;
    expect(nextQuery(`?next=${encodeURIComponent(next)}`)).toBe(
      `?next=${encodeURIComponent(next)}`,
    );
    expect(nextQuery('?next=https%3A%2F%2Fevil.test')).toBe('');
    expect(nextQuery('')).toBe('');
  });
});

describe('guards', () => {
  beforeEach(() => {
    mocks.replace.mockReset();
    mocks.pathname = '/compartida/';
  });

  afterEach(() => at('/'));

  it('a guest opening a shared link is sent to login with the link to come back to', () => {
    at(`/compartida/?t=${TOKEN}`);
    mocks.state = { status: 'guest', notice: null };
    render(<RequireSession>lista</RequireSession>);

    expect(mocks.replace).toHaveBeenCalledWith(
      `/login/?next=${encodeURIComponent(`/compartida/?t=${TOKEN}`)}`,
    );
    expect(screen.queryByText('lista')).toBeNull();
  });

  it('after signing in, login returns to the shared list', () => {
    at(`/login/?next=${encodeURIComponent(`/compartida/?t=${TOKEN}`)}`);
    mocks.state = {
      status: 'ready',
      user: { id: 1, username: 'ana', email: 'ana@example.mx' },
    } as unknown as SessionState;
    render(<RequireGuest>login</RequireGuest>);

    expect(mocks.replace).toHaveBeenCalledWith(`/compartida/?t=${TOKEN}`);
  });

  it('after signing in, login returns to the shared recipe', () => {
    at(`/login/?next=${encodeURIComponent(`/receta-compartida/?t=${TOKEN}`)}`);
    mocks.state = {
      status: 'ready',
      user: { id: 1, username: 'ana', email: 'ana@example.mx' },
    } as unknown as SessionState;
    render(<RequireGuest>login</RequireGuest>);

    expect(mocks.replace).toHaveBeenCalledWith(`/receta-compartida/?t=${TOKEN}`);
  });

  it('a shared recipe page shows to guests and signed-in users without redirecting', () => {
    mocks.state = { status: 'guest', notice: null };
    const { unmount } = render(<OptionalSession>receta</OptionalSession>);
    expect(screen.getByText('receta')).toBeInTheDocument();
    unmount();

    mocks.state = { status: 'ready' } as unknown as SessionState;
    const second = render(<OptionalSession>receta</OptionalSession>);
    expect(screen.getByText('receta')).toBeInTheDocument();
    second.unmount();

    mocks.state = { status: 'loading' };
    render(<OptionalSession>receta</OptionalSession>);
    expect(screen.queryByText('receta')).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('a forged return target is ignored: Home', () => {
    at(`/login/?next=${encodeURIComponent('//evil.test/compartida/?t=x')}`);
    mocks.state = {
      status: 'ready',
      user: { id: 1, username: 'ana', email: 'ana@example.mx' },
    } as unknown as SessionState;
    render(<RequireGuest>login</RequireGuest>);

    expect(mocks.replace).toHaveBeenCalledWith('/');
  });
});
