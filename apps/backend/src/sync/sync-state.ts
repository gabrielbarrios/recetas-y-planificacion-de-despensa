import { randomUUID } from 'node:crypto';
import { OWNER_COLUMN, SYNC_STATE_TABLE } from './tables';

/** Minimal surface of a Knex transaction used for raw statements. */
export interface SqlExecutor {
  raw(sql: string, bindings?: readonly unknown[]): PromiseLike<{ rows: Record<string, unknown>[] }>;
}

/**
 * Takes the row lock of the user's sync-state, creating the row on first use.
 * Every synced write of a user holds this lock until its transaction ends, so
 * the writes of one user run one at a time and their changeSeq values are
 * committed in order (docs/DATABASE.md, sync-state).
 *
 * The insert relies on the unique index on owner_id: two first writes racing
 * each other end up with a single row, and the second waits for the first.
 */
export async function lockSyncState(trx: SqlExecutor, ownerId: number): Promise<void> {
  const now = new Date();
  await trx.raw(
    `INSERT INTO ${SYNC_STATE_TABLE} (document_id, ${OWNER_COLUMN}, last_seq, purged_seq, created_at, updated_at, published_at)
     VALUES (?, ?, 0, 0, ?, ?, ?)
     ON CONFLICT (${OWNER_COLUMN}) DO NOTHING`,
    [randomUUID().replace(/-/g, ''), ownerId, now, now, now],
  );
  await trx.raw(`SELECT id FROM ${SYNC_STATE_TABLE} WHERE ${OWNER_COLUMN} = ? FOR UPDATE`, [
    ownerId,
  ]);
}

/**
 * Takes `count` consecutive numbers of the user's sequence and returns the
 * first one. Call it only after lockSyncState and once the write is known to
 * go ahead: a rolled back transaction gives the values back, so the sequence
 * has no gaps.
 */
export async function reserveChangeSeqs(
  trx: SqlExecutor,
  ownerId: number,
  count: number,
): Promise<number> {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error(`Cannot reserve ${count} sequence numbers`);
  }
  const result = await trx.raw(
    `UPDATE ${SYNC_STATE_TABLE} SET last_seq = last_seq + ?, updated_at = ?
     WHERE ${OWNER_COLUMN} = ? RETURNING last_seq`,
    [count, new Date(), ownerId],
  );
  const last = Number(result.rows[0]?.last_seq);
  if (!Number.isSafeInteger(last)) {
    throw new Error(`sync-state row missing for user ${ownerId}`);
  }
  return last - count + 1;
}

/** Increments and returns the user's sequence; see `reserveChangeSeqs`. */
export const nextChangeSeq = (trx: SqlExecutor, ownerId: number): Promise<number> =>
  reserveChangeSeqs(trx, ownerId, 1);

export interface SyncStateSnapshot {
  /** Last sequence committed for the user; 0 when they never wrote anything. */
  lastSeq: number;
  /**
   * Highest changeSeq among the deleted records the purge removed for good
   * (sync/purge.ts); 0 when nothing was purged. A cursor below it may have
   * missed one of those deletions.
   */
  purgedSeq: number;
}

/** The user's sequence and purge horizon, read in one statement. */
export async function readSyncState(ownerId: number): Promise<SyncStateSnapshot> {
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT last_seq, COALESCE(purged_seq, 0) AS purged_seq
       FROM ${SYNC_STATE_TABLE} WHERE ${OWNER_COLUMN} = ?`,
    [ownerId],
  );
  return {
    lastSeq: Number(result.rows[0]?.last_seq ?? 0),
    purgedSeq: Number(result.rows[0]?.purged_seq ?? 0),
  };
}

/** Last sequence committed for the user; 0 when they never wrote anything. */
export async function readLastSeq(ownerId: number): Promise<number> {
  return (await readSyncState(ownerId)).lastSeq;
}

/**
 * Raises the user's purge horizon to `changeSeq` (never lowers it). Call it
 * inside the transaction that deletes the records, with the user's lock held.
 */
export async function raisePurgedSeq(
  trx: SqlExecutor,
  ownerId: number,
  changeSeq: number,
): Promise<void> {
  await trx.raw(
    `UPDATE ${SYNC_STATE_TABLE}
        SET purged_seq = GREATEST(COALESCE(purged_seq, 0), ?), updated_at = ?
      WHERE ${OWNER_COLUMN} = ?`,
    [changeSeq, new Date(), ownerId],
  );
}
