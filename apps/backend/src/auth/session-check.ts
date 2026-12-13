import type { Core } from '@strapi/strapi';
import type { SqlExecutor } from '../sync/sync-state';
import { SESSIONS_TABLE } from '../sync/tables';

/** Origin under which users-permissions keeps its sessions in the session manager. */
const ORIGIN = 'users-permissions';

/** Arbitrary constant: namespace of the advisory locks that serialize refreshes of one session. */
const REFRESH_LOCK_NAMESPACE = 4_471_002;

/**
 * True while the session an access token was minted for is still open.
 *
 * An access token is a signed JWT: on its own it stays valid until it
 * expires, even after logout, a password change or a revocation deleted its
 * session. Every authenticated request therefore asks the database, with one
 * indexed query, whether the session is still there.
 *
 * A token minted before a refresh points at a session that has since been
 * rotated; it is accepted while the chain of rotations still ends in an
 * active session, and rejected once that session is gone (logout deletes it).
 */
export async function isSessionOpen(strapi: Core.Strapi, sessionId: string): Promise<boolean> {
  const result: { rows: unknown[] } = await strapi.db.connection.raw(
    `WITH RECURSIVE chain AS (
       SELECT session_id, child_id, status, 0 AS depth
         FROM ${SESSIONS_TABLE} WHERE session_id = ? AND origin = ?
       UNION ALL
       SELECT next.session_id, next.child_id, next.status, chain.depth + 1
         FROM ${SESSIONS_TABLE} next
         JOIN chain ON next.session_id = chain.child_id
        WHERE chain.status = 'rotated' AND next.origin = ? AND chain.depth < 20
     )
     SELECT 1 FROM chain WHERE status = 'active' LIMIT 1`,
    [sessionId, ORIGIN, ORIGIN],
  );
  return result.rows.length > 0;
}

/** `sessionId` claim of a refresh token, read without verifying it: it is only a lock key. */
function sessionIdOf(token: string): string | null {
  try {
    const payload: unknown = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    );
    const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId;
    return typeof sessionId === 'string' && sessionId !== '' ? sessionId : null;
  } catch {
    return null;
  }
}

/**
 * Runs `rotate` while holding a lock on the session of `refreshToken`, so two
 * requests presenting the same refresh token rotate it one after the other:
 * the first one wins and the second finds the session already rotated and is
 * rejected. Without it both read the session as active and both get tokens.
 */
export async function withRefreshLock<T>(
  strapi: Core.Strapi,
  refreshToken: string,
  rotate: () => Promise<T>,
): Promise<T> {
  const sessionId = sessionIdOf(refreshToken);
  // Not a token of ours: there is nothing to serialize, it will be rejected.
  if (!sessionId) return rotate();

  // The session manager's queries join this transaction (Strapi keeps the
  // current one in async local storage), so they see the committed rotation
  // of whoever held the lock before.
  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?, hashtext(?))', [
      REFRESH_LOCK_NAMESPACE,
      sessionId,
    ]);
    return rotate();
  });
}
