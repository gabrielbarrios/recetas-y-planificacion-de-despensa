import type { ShoppingItemOrigin } from '@despensa/shared';
import type {
  ShoppingList,
  ShoppingListItem,
  ShoppingListSource,
  ShoppingListWithItems,
} from '@despensa/types';
import { commonFields, toIso, type SyncedRow } from '../sync/synced-resource';
import { USERS_TABLE } from '../sync/tables';
import { SHOPPING_LIST_ITEM_UID, SHOPPING_LIST_MEMBERS_TABLE } from './models';

/** A list row loaded with LIST_POPULATE. */
export interface ListRow extends SyncedRow {
  generatedAt: string | Date;
  plan?: { id: number; uid: string } | null;
  /** Secret of the link while the list is shared (./share.ts); null otherwise. */
  shareToken?: string | null;
  shareTokenHash?: string | null;
  sharedAt?: string | Date | null;
  /** Usernames of the members, loaded by `attachShareMembers` (not a column). */
  shareMembers?: { username: string }[];
}

/** A product row loaded with ITEM_POPULATE. */
export interface ItemRow extends SyncedRow {
  list?: { id: number; uid: string } | null;
  ingredientUid: string;
  ingredientName: string;
  quantityNum: number;
  quantityDen: number;
  unitUid: string;
  unitName: string;
  storeUid: string | null;
  storeName: string | null;
  /** Null only on rows written before the column existed (filled at bootstrap). */
  origin: ShoppingItemOrigin | null;
  excluded: boolean | null;
  sources: ShoppingListSource[] | null;
  checked: boolean | null;
  checkedAt: string | Date | null;
  /** Username of whoever made the latest mark; null on rows written before the column. */
  checkedBy?: string | null;
  sortOrder: number;
}

export const LIST_POPULATE = { plan: { select: ['id', 'uid'] } } as const;
export const ITEM_POPULATE = { list: { select: ['id', 'uid'] } } as const;

/**
 * Origin of a stored product. A null comes from a row written before the
 * column existed, or by a previous release during a rolling deploy: those
 * products always came from the recipes.
 */
export const storedOrigin = (row: ItemRow): ShoppingItemOrigin =>
  row.origin === 'manual' ? 'manual' : 'recipes';

/** Whether a stored product is excluded; a null (older row) is not. */
export const storedExcluded = (row: ItemRow): boolean => row.excluded === true;

/** One origin of a product, with its keys in a fixed order. */
export const toSource = (source: ShoppingListSource): ShoppingListSource => ({
  recipeUid: source.recipeUid,
  recipeName: source.recipeName,
  date: source.date,
  mealType: source.mealType,
  quantityText: source.quantityText,
  unitName: source.unitName,
});

/**
 * How a list is shared, as its owner sees it. The token only ever leaves the
 * server in the owner's own responses and change feed.
 */
export function shareOf(list: ListRow): ShoppingList['share'] {
  if (list.deletedAt || !list.shareToken || !list.sharedAt) return null;
  return {
    token: list.shareToken,
    createdAt: toIso(list.sharedAt),
    members: (list.shareMembers ?? []).map((member) => ({ username: member.username })),
  };
}

/**
 * Loads the members of the shared lists among `rows` (one query whatever the
 * number of lists), oldest member first, for `shareOf`.
 */
export async function attachShareMembers(rows: SyncedRow[]): Promise<void> {
  const shared = (rows as ListRow[]).filter((row) => row.shareToken && !row.deletedAt);
  for (const row of rows as ListRow[]) row.shareMembers = [];
  if (shared.length === 0) return;
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT m.list_id, u.username FROM ${SHOPPING_LIST_MEMBERS_TABLE} m
       JOIN ${USERS_TABLE} u ON u.id = m.user_id
      WHERE m.list_id = ANY(?)
      ORDER BY m.joined_at, m.id`,
    [shared.map((row) => row.id)],
  );
  const byList = new Map(shared.map((row) => [row.id, row]));
  for (const member of result.rows) {
    byList.get(Number(member.list_id))?.shareMembers?.push({ username: String(member.username) });
  }
}

/** List header: the record of `shopping-list` in the change feed. */
export function serializeList(row: SyncedRow): ShoppingList {
  const list = row as ListRow;
  return {
    ...commonFields(row),
    // The plan row is never physically deleted, so a list always has one.
    planUid: String(list.plan?.uid ?? ''),
    generatedAt: toIso(list.generatedAt),
    share: shareOf(list),
  };
}

/**
 * Product: the record of `shopping-list-item` in the change feed and the
 * answer of PATCH /shopping-list-items/:uid.
 */
export function serializeItem(row: SyncedRow, listUid?: string): ShoppingListItem {
  const item = row as ItemRow;
  return {
    ...commonFields(row),
    listUid: listUid ?? String(item.list?.uid ?? ''),
    ingredientUid: item.ingredientUid,
    ingredientName: item.ingredientName,
    quantity: { num: item.quantityNum, den: item.quantityDen },
    unitUid: item.unitUid,
    unitName: item.unitName,
    storeUid: item.storeUid ?? null,
    storeName: item.storeUid ? (item.storeName ?? null) : null,
    origin: storedOrigin(item),
    excluded: storedExcluded(item),
    sources: (item.sources ?? []).map(toSource),
    checked: item.checked === true,
    checkedAt: item.checkedAt ? toIso(item.checkedAt) : null,
    checkedBy: item.checkedBy ?? null,
    sortOrder: item.sortOrder,
  };
}

/** Answer of PUT /shopping-lists/:uid: the header with its live products, by `sortOrder`. */
export async function serializeListWithItems(row: SyncedRow): Promise<ShoppingListWithItems> {
  const items: ItemRow[] = await strapi.db.query(SHOPPING_LIST_ITEM_UID).findMany({
    where: { list: { id: row.id }, deletedAt: { $null: true } },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  await attachShareMembers([row]);
  return { ...serializeList(row), items: items.map((item) => serializeItem(item, row.uid)) };
}
