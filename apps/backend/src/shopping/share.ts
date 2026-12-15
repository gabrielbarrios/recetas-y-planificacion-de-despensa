import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isShareToken } from '@despensa/shared';
import type {
  SharedList,
  SharedListItem,
  SharedListItemCheck,
  SharedListSummary,
  ShoppingListShare,
} from '@despensa/types';
import { PANTRY_PLANS_TABLE } from '../plans/models';
import { shoppingListEntity } from '../sync/entities/shopping-list';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { findByUid, toIso } from '../sync/synced-resource';
import { OWNER_COLUMN, USERS_TABLE } from '../sync/tables';
import { notFound } from '../utils/api-error';
import { isLaterMark, storedMark } from './items';
import {
  SHOPPING_LIST_ITEMS_TABLE,
  SHOPPING_LIST_ITEM_UID,
  SHOPPING_LIST_MEMBERS_TABLE,
  SHOPPING_LIST_MEMBER_UID,
  SHOPPING_LIST_UID,
  SHOPPING_LISTS_TABLE,
} from './models';
import {
  attachShareMembers,
  shareOf,
  storedExcluded,
  storedOrigin,
  type ItemRow,
  type ListRow,
} from './serialize';

/**
 * Shopping lists shared by link (docs/API_SPECIFICATION.md §7, "Lista
 * compartida").
 *
 * - The owner creates the link (a token of 32 random bytes) and revokes it.
 *   The token is kept in the list header because the owner's devices get it
 *   through the change feed; it is looked up by its SHA-256 (unique index),
 *   never by the token itself, and compared in constant time once found.
 * - Whoever opens the link must be signed in. The first visit of a user who
 *   is not the owner makes them a member of the list: they can read it and
 *   check its products through /shared-lists, nothing else. Members are not
 *   synced: none of the owner's records ever enters their feed.
 * - Revoking the link removes every member; deleting the plan removes the
 *   list, its link and its members.
 * - Every write here takes the owner's lock and a changeSeq of the owner, so
 *   the owner's devices get the change through their feed.
 */

export const hashShareToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const newShareToken = (): string => randomBytes(32).toString('base64url');

/** Constant-time comparison of two tokens. */
function sameToken(stored: string, presented: string): boolean {
  const a = Buffer.from(stored, 'utf8');
  const b = Buffer.from(presented, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

interface PlanHead {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
  deletedAt: string | Date | null;
}

interface SharedListRow extends ListRow {
  plan?: (ListRow['plan'] & PlanHead) | null;
  owner?: { id: number; username?: string } | null;
}

/** The caller's live list, or 404 (missing, deleted and somebody else's look the same). */
async function ownLiveList(ownerId: number, uid: string): Promise<ListRow> {
  const row = (await findByUid(shoppingListEntity, uid)) as ListRow | null;
  if (!row || row.owner?.id !== ownerId || row.deletedAt) throw notFound();
  return row;
}

async function reloadShare(listId: number): Promise<ShoppingListShare> {
  const row: ListRow | null = await strapi.db.query(SHOPPING_LIST_UID).findOne({
    where: { id: listId },
  });
  if (!row) throw notFound();
  await attachShareMembers([row]);
  const share = shareOf(row);
  if (!share) throw new Error(`Shopping list ${listId} lost its share inside its own write`);
  return share;
}

export interface ShareInput {
  ownerId: number;
  uid: string;
  /** Idempotency-Key, when the client sent one. */
  opId: string | null;
}

/**
 * PUT /shopping-lists/:uid/share: creates the link, or answers the one the
 * list already has (without writing). Creating it is a new version of the
 * list header, so the owner's other devices get `share` through the feed.
 */
export async function shareList(
  input: ShareInput,
): Promise<{ created: boolean; share: ShoppingListShare }> {
  const { ownerId, uid, opId } = input;
  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    const row = await ownLiveList(ownerId, uid);
    const current = shareOf(row);
    if (current) return { created: false, share: current };

    const token = newShareToken();
    const changeSeq = await nextChangeSeq(trx, ownerId);
    await strapi.db.query(SHOPPING_LIST_UID).update({
      where: { id: row.id },
      data: {
        shareToken: token,
        shareTokenHash: hashShareToken(token),
        sharedAt: new Date(),
        version: row.version + 1,
        changeSeq,
        lastOpId: opId ?? randomUUID(),
      },
    });
    return { created: true, share: await reloadShare(row.id) };
  });
}

/**
 * DELETE /shopping-lists/:uid/share: the link stops working at once and every
 * member loses the list. A list that is not shared is left as it is.
 */
export async function unshareList(input: ShareInput): Promise<void> {
  const { ownerId, uid, opId } = input;
  await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    const row = await ownLiveList(ownerId, uid);
    if (!row.shareToken) return;

    await trx.raw(`DELETE FROM ${SHOPPING_LIST_MEMBERS_TABLE} WHERE list_id = ?`, [row.id]);
    const changeSeq = await nextChangeSeq(trx, ownerId);
    await strapi.db.query(SHOPPING_LIST_UID).update({
      where: { id: row.id },
      data: {
        shareToken: null,
        shareTokenHash: null,
        sharedAt: null,
        version: row.version + 1,
        changeSeq,
        lastOpId: opId ?? randomUUID(),
      },
    });
  });
}

/**
 * The live, shared list a token opens, with its live plan and its owner, or
 * null. A malformed, unknown or revoked token, and the token of a list whose
 * plan was deleted, all give null.
 */
async function findByToken(token: string): Promise<SharedListRow | null> {
  if (!isShareToken(token)) return null;
  const row: SharedListRow | null = await strapi.db.query(SHOPPING_LIST_UID).findOne({
    where: { shareTokenHash: hashShareToken(token) },
    populate: {
      owner: { select: ['id', 'username'] },
      plan: { select: ['id', 'uid', 'name', 'startDate', 'endDate', 'deletedAt'] },
    },
  });
  if (!row || row.deletedAt || !row.shareToken || !sameToken(row.shareToken, token)) return null;
  if (!row.plan || row.plan.deletedAt || typeof row.owner?.id !== 'number') return null;
  return row;
}

async function isMember(listId: number, userId: number): Promise<boolean> {
  const result = await strapi.db.connection.raw(
    `SELECT 1 FROM ${SHOPPING_LIST_MEMBERS_TABLE} WHERE list_id = ? AND user_id = ?`,
    [listId, userId],
  );
  return result.rows.length > 0;
}

/**
 * Makes `userId` a member of the list, once. Runs under the owner's lock and
 * reads the token again, so a revocation that commits first wins. Joining is
 * a new version of the list header (its `share.members` changed).
 */
async function join(token: string, ownerId: number, userId: number): Promise<SharedListRow> {
  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    const row = await findByToken(token);
    if (!row || row.owner?.id !== ownerId) throw notFound();
    if (await isMember(row.id, userId)) return row;

    const now = new Date();
    await strapi.db.query(SHOPPING_LIST_MEMBER_UID).create({
      data: { list: row.id, user: userId, joinedAt: now, publishedAt: now },
    });
    const changeSeq = await nextChangeSeq(trx, ownerId);
    // The owner's last operation id is kept: joining is not one of their writes.
    await trx.raw(
      `UPDATE ${SHOPPING_LISTS_TABLE} SET version = version + 1, change_seq = ?, updated_at = ?
        WHERE id = ?`,
      [changeSeq, now, row.id],
    );
    return row;
  });
}

export function serializeSharedItem(row: ItemRow): SharedListItem {
  return {
    uid: row.uid,
    ingredientName: row.ingredientName,
    quantity: { num: row.quantityNum, den: row.quantityDen },
    unitUid: row.unitUid,
    unitName: row.unitName,
    storeName: row.storeUid ? (row.storeName ?? null) : null,
    origin: storedOrigin(row),
    checked: row.checked === true,
    checkedAt: row.checkedAt ? toIso(row.checkedAt) : null,
    checkedBy: row.checkedBy ?? null,
    sortOrder: row.sortOrder,
  };
}

/**
 * GET /shared-lists/:token. The owner reads it as is; anybody else signed in
 * joins the list on the first visit. Only products that are to be bought:
 * excluded ones and the origins of each product never leave the server.
 */
export async function readSharedList(userId: number, token: string): Promise<SharedList> {
  let row = await findByToken(token);
  if (!row) throw notFound();
  const ownerId = row.owner?.id as number;
  const isOwner = ownerId === userId;
  if (!isOwner && !(await isMember(row.id, userId))) row = await join(token, ownerId, userId);

  const items: ItemRow[] = await strapi.db.query(SHOPPING_LIST_ITEM_UID).findMany({
    where: { list: { id: row.id }, deletedAt: { $null: true } },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  const plan = row.plan as PlanHead;
  return {
    planName: plan.name,
    startDate: String(plan.startDate),
    endDate: String(plan.endDate),
    ownerName: String(row.owner?.username ?? ''),
    isOwner,
    generatedAt: toIso(row.generatedAt),
    items: items.filter((item) => !storedExcluded(item)).map(serializeSharedItem),
  };
}

export interface SharedCheckInput {
  userId: number;
  username: string;
  token: string;
  itemUid: string;
  opId: string | null;
  data: SharedListItemCheck['data'];
}

/**
 * PATCH /shared-lists/:token/items/:itemUid, by the owner or a member. Same
 * rule as PATCH /shopping-list-items/:uid (the latest `checkedAt` wins), and
 * the mark records who made it. The product takes a new version and a
 * changeSeq of the owner. A product of another list, an excluded or deleted
 * one, a bad token and a user who is not a member all get the same 404.
 */
export async function checkSharedItem(input: SharedCheckInput): Promise<SharedListItem> {
  const { userId, username, token, itemUid, opId, data } = input;
  const head = await findByToken(token);
  if (!head) throw notFound();
  const ownerId = head.owner?.id as number;

  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    // Again under the lock: the link may have been revoked meanwhile.
    const list = await findByToken(token);
    if (!list || list.id !== head.id) throw notFound();
    if (ownerId !== userId && !(await isMember(list.id, userId))) throw notFound();

    const query = strapi.db.query(SHOPPING_LIST_ITEM_UID);
    const row: ItemRow | null = await query.findOne({
      where: { uid: itemUid, list: { id: list.id }, deletedAt: { $null: true } },
    });
    if (!row || storedExcluded(row)) throw notFound();
    if (opId && row.lastOpId === opId) return serializeSharedItem(row);

    const checkedAt = new Date(data.checkedAt);
    if (!isLaterMark(checkedAt, storedMark(row))) return serializeSharedItem(row);

    const changeSeq = await nextChangeSeq(trx, ownerId);
    const updated: ItemRow = await query.update({
      where: { id: row.id },
      data: {
        checked: data.checked,
        checkedAt,
        checkedBy: username,
        version: row.version + 1,
        changeSeq,
        lastOpId: opId ?? randomUUID(),
      },
    });
    return serializeSharedItem(updated);
  });
}

/**
 * GET /shared-lists: the lists shared with the caller (where they are a
 * member, the link is still active and the plan alive), newest membership
 * first. `total` and `checked` count the products to buy (not excluded).
 * One query.
 */
export async function listSharedWithMe(userId: number): Promise<SharedListSummary[]> {
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT l.share_token, p.name AS plan_name, p.start_date::text AS start_date,
            p.end_date::text AS end_date, u.username AS owner_name,
            count(i.id) AS total, count(i.id) FILTER (WHERE i.checked IS TRUE) AS checked
       FROM ${SHOPPING_LIST_MEMBERS_TABLE} m
       JOIN ${SHOPPING_LISTS_TABLE} l
         ON l.id = m.list_id AND l.deleted_at IS NULL AND l.share_token IS NOT NULL
       JOIN ${PANTRY_PLANS_TABLE} p ON p.id = l.plan_id AND p.deleted_at IS NULL
       JOIN ${USERS_TABLE} u ON u.id = l.${OWNER_COLUMN}
       LEFT JOIN ${SHOPPING_LIST_ITEMS_TABLE} i
         ON i.list_id = l.id AND i.deleted_at IS NULL AND i.excluded IS NOT TRUE
      WHERE m.user_id = ?
      GROUP BY m.id, m.joined_at, l.share_token, p.name, p.start_date, p.end_date, u.username
      ORDER BY m.joined_at DESC, m.id DESC`,
    [userId],
  );
  return result.rows.map((row) => ({
    token: String(row.share_token),
    planName: String(row.plan_name),
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    ownerName: String(row.owner_name),
    total: Number(row.total),
    checked: Number(row.checked),
  }));
}
