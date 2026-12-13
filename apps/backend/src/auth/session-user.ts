import type { SessionUser } from '@despensa/types';

/**
 * Public shape of the signed-in user: exactly `{ id, username, email }`.
 * Never forwards provider, confirmed, blocked, role or any other field.
 */
export function toSessionUser(user: unknown): SessionUser {
  const source = (user ?? {}) as Record<string, unknown>;
  return {
    id: Number(source.id),
    username: String(source.username ?? ''),
    email: String(source.email ?? ''),
  };
}
