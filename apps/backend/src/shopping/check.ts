import type { ShoppingListItem, ShoppingListItemCheck } from '@despensa/types';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { notFound } from '../utils/api-error';
import { isLaterMark, storedMark } from './items';
import { SHOPPING_LIST_ITEM_UID } from './models';
import { ITEM_POPULATE, serializeItem, type ItemRow } from './serialize';

export interface CheckInput {
  ownerId: number;
  /** Username of whoever marks: recorded as `checkedBy`. */
  username: string;
  uid: string;
  opId: string;
  data: ShoppingListItemCheck['data'];
}

/**
 * PATCH /shopping-list-items/:uid (docs/API_SPECIFICATION.md §7): the only
 * synced write without `baseVersion`. The mark with the latest `checkedAt`
 * wins, whatever the order the marks arrive in; a mark that is not later than
 * the stored one changes nothing and is answered with the stored state, which
 * also makes a repeated operation harmless.
 *
 * Same lock and sequence as every other synced write. The list itself is not
 * touched.
 */
export async function checkItem(input: CheckInput): Promise<ShoppingListItem> {
  const { ownerId, uid, opId, data, username } = input;
  const query = strapi.db.query(SHOPPING_LIST_ITEM_UID);
  const populate = { owner: { select: ['id'] }, ...ITEM_POPULATE };

  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);

    const row: ItemRow | null = await query.findOne({ where: { uid }, populate });
    // Missing, removed and somebody else's look the same.
    if (!row || row.owner?.id !== ownerId || row.deletedAt) throw notFound();

    const checkedAt = new Date(data.checkedAt);
    if (!isLaterMark(checkedAt, storedMark(row))) return serializeItem(row);

    const changeSeq = await nextChangeSeq(trx, ownerId);
    const updated: ItemRow = await query.update({
      where: { id: row.id },
      data: {
        checked: data.checked,
        checkedAt,
        checkedBy: username,
        version: row.version + 1,
        changeSeq,
        lastOpId: opId,
      },
      populate,
    });
    return serializeItem(updated);
  });
}
