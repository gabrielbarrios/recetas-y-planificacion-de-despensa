import type { ShoppingItemOrigin } from '@despensa/shared';
import type {
  ShoppingList,
  ShoppingListItem,
  ShoppingListSource,
  ShoppingListWithItems,
} from '@despensa/types';
import { commonFields, toIso, type SyncedRow } from '../sync/synced-resource';
import { SHOPPING_LIST_ITEM_UID } from './models';

/** A list row loaded with LIST_POPULATE. */
export interface ListRow extends SyncedRow {
  generatedAt: string | Date;
  plan?: { id: number; uid: string } | null;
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

/** List header: the record of `shopping-list` in the change feed. */
export function serializeList(row: SyncedRow): ShoppingList {
  const list = row as ListRow;
  return {
    ...commonFields(row),
    // The plan row is never physically deleted, so a list always has one.
    planUid: String(list.plan?.uid ?? ''),
    generatedAt: toIso(list.generatedAt),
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
    sortOrder: item.sortOrder,
  };
}

/** Answer of PUT /shopping-lists/:uid: the header with its live products, by `sortOrder`. */
export async function serializeListWithItems(row: SyncedRow): Promise<ShoppingListWithItems> {
  const items: ItemRow[] = await strapi.db.query(SHOPPING_LIST_ITEM_UID).findMany({
    where: { list: { id: row.id }, deletedAt: { $null: true } },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  return { ...serializeList(row), items: items.map((item) => serializeItem(item, row.uid)) };
}
