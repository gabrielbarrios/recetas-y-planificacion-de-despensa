import type { SyncChange, SyncChangesPage, SyncStatus } from '@despensa/shared';
import { getCatalogVersion } from '../catalog/version';
import { ApiError } from '../utils/api-error';
import { syncedEntities } from './entities';
import { readLastSeq, readSyncState, type SyncStateSnapshot } from './sync-state';
import { toIso, type SyncedEntity, type SyncedRow } from './synced-resource';

function toChange(entity: SyncedEntity, row: SyncedRow): SyncChange {
  const deletedAt = row.deletedAt ? toIso(row.deletedAt) : null;
  return {
    entity: entity.entity,
    uid: row.uid,
    changeSeq: Number(row.changeSeq),
    version: row.version,
    deletedAt,
    record: deletedAt ? null : entity.serialize(row),
  };
}

const EXPIRED_MESSAGE = 'Hay que volver a descargar tus datos.';

/**
 * 410 for a cursor that cannot be continued (docs/API_SPECIFICATION.md §8):
 * ahead of the server, or behind the purge horizon. `cursor = 0` is the
 * complete download and never expires.
 */
function assertCursorUsable(cursor: number, state: SyncStateSnapshot): void {
  // The client is ahead of the server (e.g. the database was restored): its
  // cursor means nothing here, so it must download everything again.
  if (cursor > state.lastSeq) throw new ApiError(410, 'CURSOR_EXPIRED', EXPIRED_MESSAGE);
  // Deletions between the cursor and the horizon were purged: a page from
  // here would silently lack them and the device would keep those records.
  if (cursor > 0 && cursor < state.purgedSeq) {
    throw new ApiError(410, 'CURSOR_EXPIRED', EXPIRED_MESSAGE);
  }
}

/** Changes of every entity in (after, upTo], oldest first; at most `limit` per entity. */
async function readChanges(
  ownerId: number,
  after: number,
  upTo: number,
  limit: number | null,
): Promise<SyncChange[]> {
  const perEntity = await Promise.all(
    syncedEntities.map(async (entity) => {
      const rows: SyncedRow[] = await strapi.db.query(entity.contentType).findMany({
        where: {
          owner: { id: ownerId },
          $and: [{ changeSeq: { $gt: after } }, { changeSeq: { $lte: upTo } }],
        },
        orderBy: { changeSeq: 'asc' },
        ...(limit === null ? {} : { limit }),
        populate: entity.populate,
      });
      await entity.hydrate?.(rows.filter((row) => !row.deletedAt));
      return rows.map((row) => toChange(entity, row));
    }),
  );
  return perEntity.flat().sort((a, b) => a.changeSeq - b.changeSeq);
}

/**
 * The user's lastSeq is the upper bound of every query. Writes of a user
 * commit in sequence order, so everything up to that bound is already
 * visible; without the bound, a write committing between two entity queries
 * could make the page skip a sequence number for good.
 */
async function readPage(
  ownerId: number,
  cursor: number,
  limit: number,
  { lastSeq, purgedSeq }: SyncStateSnapshot,
): Promise<SyncChangesPage> {
  const all = await readChanges(ownerId, cursor, lastSeq, limit + 1);
  const changes = all.slice(0, limit);
  const hasMore = all.length > limit;
  // With nothing left below the bound, the bound itself is the next cursor.
  const nextCursor = hasMore ? changes[changes.length - 1].changeSeq : lastSeq;

  if (nextCursor >= purgedSeq) return { changes, nextCursor, hasMore };

  // Only a complete download gets here (cursor 0, see assertCursorUsable),
  // and its next request would carry a cursor below the purge horizon, which
  // cannot be told apart from a stale device and would be answered 410 for
  // ever. So this page ignores `limit` and carries everything up to the
  // horizon: the records left there are the ones nobody touched since the
  // newest purged deletion.
  return {
    changes: await readChanges(ownerId, cursor, purgedSeq, null),
    nextCursor: purgedSeq,
    hasMore: purgedSeq < lastSeq,
  };
}

/**
 * Records of the user changed after `cursor`, oldest change first
 * (docs/API_SPECIFICATION.md §8).
 */
export async function listChanges(
  ownerId: number,
  cursor: number,
  limit: number,
): Promise<SyncChangesPage> {
  for (;;) {
    const state = await readSyncState(ownerId);
    assertCursorUsable(cursor, state);
    const page = await readPage(ownerId, cursor, limit, state);

    // A purge that committed while the page was being read took deleted
    // records out of it. Check the cursor against the new horizon and read
    // again; the horizon only moves when a purge batch of this user commits,
    // so this ends.
    const { purgedSeq } = await readSyncState(ownerId);
    if (purgedSeq === state.purgedSeq) return page;
  }
}

export async function getSyncStatus(ownerId: number): Promise<SyncStatus> {
  const [lastSeq, catalogVersion] = await Promise.all([readLastSeq(ownerId), getCatalogVersion()]);
  return { lastSeq, catalogVersion, serverTime: new Date().toISOString() };
}
