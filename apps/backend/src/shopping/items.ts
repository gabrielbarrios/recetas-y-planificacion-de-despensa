import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { ApiErrorDetail } from '@despensa/shared';
import type { ShoppingListItemData } from '@despensa/types';
import { placeholders } from '../recipes/components';
import { reserveChangeSeqs, type SqlExecutor } from '../sync/sync-state';
import { OWNER_COLUMN, USERS_TABLE } from '../sync/tables';
import { validationError } from '../utils/api-error';
import {
  SHOPPING_LIST_ITEMS_TABLE,
  SHOPPING_LIST_ITEM_UID,
  SHOPPING_LIST_MEMBER_UID,
  SHOPPING_LIST_MEMBERS_TABLE,
  SHOPPING_LIST_UID,
  SHOPPING_LISTS_TABLE,
} from './models';
import { storedExcluded, storedOrigin, toSource, type ItemRow } from './serialize';

/** State of the "bought" mark of a product. */
export interface Mark {
  checked: boolean;
  checkedAt: Date | null;
  /** Username of whoever made the mark. */
  checkedBy: string | null;
}

const toDate = (value: string | Date | null | undefined): Date | null =>
  value === null || value === undefined ? null : new Date(value);

export const storedMark = (row: ItemRow): Mark => ({
  checked: row.checked === true,
  checkedAt: toDate(row.checkedAt),
  checkedBy: row.checkedBy ?? null,
});

/** Username of a user, for `checkedBy`. */
export async function usernameOf(userId: number): Promise<string | null> {
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT username FROM ${USERS_TABLE} WHERE id = ?`,
    [userId],
  );
  const username = result.rows[0]?.username;
  return typeof username === 'string' ? username : null;
}

/**
 * Whether a mark made at `sentAt` replaces the stored one: only when it is
 * strictly later. A stored mark without a date loses to any dated one.
 */
export const isLaterMark = (sentAt: Date, stored: Mark): boolean =>
  stored.checkedAt === null || sentAt.getTime() > stored.checkedAt.getTime();

/** A product to insert or rewrite, with the mark it ends up with. */
interface ItemWrite {
  item: ShoppingListItemData;
  mark: Mark;
}

/** What a PUT does to the products of its list. Products left as they are do not appear. */
export interface ItemChanges {
  create: ItemWrite[];
  update: (ItemWrite & { id: number })[];
  /** Row ids of the products the new list no longer has. */
  remove: number[];
}

const sourcesKey = (sources: readonly ShoppingListItemData['sources'][number][] | null): string =>
  JSON.stringify((sources ?? []).map(toSource));

function sameContent(row: ItemRow, { item, mark }: ItemWrite): boolean {
  const stored = storedMark(row);
  return (
    row.ingredientUid === item.ingredientUid &&
    row.ingredientName === item.ingredientName &&
    row.quantityNum === item.quantity.num &&
    row.quantityDen === item.quantity.den &&
    row.unitUid === item.unitUid &&
    row.unitName === item.unitName &&
    (row.storeUid ?? null) === item.storeUid &&
    (row.storeName ?? null) === item.storeName &&
    storedOrigin(row) === item.origin &&
    storedExcluded(row) === item.excluded &&
    row.sortOrder === item.sortOrder &&
    stored.checked === mark.checked &&
    (stored.checkedAt?.getTime() ?? null) === (mark.checkedAt?.getTime() ?? null) &&
    stored.checkedBy === mark.checkedBy &&
    sourcesKey(row.sources) === sourcesKey(item.sources)
  );
}

// One wording for a product uid of another user and for one of another list
// of the caller: the answer must not tell them apart.
const FOREIGN_ITEM = 'Este identificador de producto no se puede usar.';

/**
 * Compares the products sent with the ones the list holds and decides what
 * to write (docs/API_SPECIFICATION.md §7). One query whatever the number of
 * products; nothing is written here.
 *
 * - A uid the list already has is rewritten only when something differs,
 *   `origin` and `excluded` included. Its mark is the one with the latest
 *   `checkedAt` between the stored and the sent one; a product sent without
 *   `checkedAt` keeps the stored mark.
 * - A uid the list had and deleted in an earlier regeneration comes back to
 *   life under the same rule.
 * - A uid that exists anywhere else (another list, another user) is refused.
 * - Live products that were not sent are removed.
 * - `checkedBy` (who made the latest mark) is kept unless the sent mark wins
 *   and changes `checked`: then it is the caller. A new product that arrives
 *   checked is marked by the caller.
 */
export async function planItemChanges(
  caller: { ownerId: number; username: string | null },
  listId: number | null,
  items: readonly ShoppingListItemData[],
): Promise<ItemChanges> {
  const filters: Record<string, unknown>[] = [];
  if (items.length > 0) filters.push({ uid: { $in: items.map((item) => item.uid) } });
  if (listId !== null) filters.push({ list: { id: listId }, deletedAt: { $null: true } });

  const rows: ItemRow[] =
    filters.length === 0
      ? []
      : await strapi.db.query(SHOPPING_LIST_ITEM_UID).findMany({
          where: { $or: filters },
          populate: { owner: { select: ['id'] }, list: { select: ['id'] } },
        });
  const rowByUid = new Map(rows.map((row) => [row.uid, row]));
  const { ownerId, username } = caller;

  const details: ApiErrorDetail[] = [];
  const changes: ItemChanges = { create: [], update: [], remove: [] };
  const sent = new Set<string>();

  items.forEach((item, index) => {
    sent.add(item.uid);
    const sentMark: Mark = {
      checked: item.checked,
      checkedAt: toDate(item.checkedAt),
      checkedBy: item.checked ? username : null,
    };
    const row = rowByUid.get(item.uid);
    if (!row) {
      changes.create.push({ item, mark: sentMark });
      return;
    }
    if (listId === null || row.owner?.id !== ownerId || row.list?.id !== listId) {
      details.push({ path: `items.${index}.uid`, message: FOREIGN_ITEM });
      return;
    }
    const stored = storedMark(row);
    const mark =
      sentMark.checkedAt !== null && isLaterMark(sentMark.checkedAt, stored)
        ? {
            ...sentMark,
            checkedBy: sentMark.checked === stored.checked ? stored.checkedBy : username,
          }
        : stored;
    const write = { item, mark };
    if (row.deletedAt || !sameContent(row, write)) changes.update.push({ ...write, id: row.id });
  });

  if (details.length > 0) throw validationError(details);

  changes.remove = rows
    .filter((row) => row.list?.id === listId && !row.deletedAt && !sent.has(row.uid))
    .map((row) => row.id);
  return changes;
}

const ITEM_COLUMNS = [
  'ingredient_uid',
  'ingredient_name',
  'quantity_num',
  'quantity_den',
  'unit_uid',
  'unit_name',
  'store_uid',
  'store_name',
  'origin',
  'excluded',
  'sources',
  'checked',
  'checked_at',
  'checked_by',
  'sort_order',
] as const;

/** Casts for the values that reach an UPDATE through a VALUES list, where they arrive as text. */
const ITEM_CASTS: Partial<Record<(typeof ITEM_COLUMNS)[number], string>> = {
  quantity_num: 'integer',
  quantity_den: 'integer',
  excluded: 'boolean',
  sources: 'jsonb',
  checked: 'boolean',
  checked_at: 'timestamp',
  sort_order: 'integer',
};

const itemValues = ({ item, mark }: ItemWrite): unknown[] => [
  item.ingredientUid,
  item.ingredientName,
  item.quantity.num,
  item.quantity.den,
  item.unitUid,
  item.unitName,
  item.storeUid,
  item.storeName,
  item.origin,
  item.excluded,
  JSON.stringify(item.sources.map(toSource)),
  mark.checked,
  mark.checkedAt,
  mark.checkedBy,
  item.sortOrder,
];

/**
 * Soft-deletes products in one statement. Each one takes its own sequence
 * number, starting at `firstSeq`, and travels in the feed as a deletion.
 */
async function softDeleteItems(
  trx: SqlExecutor,
  ids: readonly number[],
  firstSeq: number,
  opId: string,
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await trx.raw(
    `UPDATE ${SHOPPING_LIST_ITEMS_TABLE} AS t
        SET deleted_at = ?, updated_at = ?, last_op_id = ?,
            version = t.version + 1, change_seq = ?::bigint + v.position
       FROM (SELECT id, row_number() OVER (ORDER BY sort_order, id) - 1 AS position
               FROM ${SHOPPING_LIST_ITEMS_TABLE} WHERE id = ANY(?)) AS v
      WHERE t.id = v.id`,
    [now, now, opId, firstSeq, [...ids]],
  );
}

/**
 * Writes what `planItemChanges` decided: one multi-row INSERT, one UPDATE
 * and one soft delete, whatever the number of products. Every product
 * written takes its own `changeSeq`, so each one is an entry of the change
 * feed; a product left as it was takes none.
 */
export async function applyItemChanges(
  trx: SqlExecutor,
  context: { ownerId: number; listId: number; opId: string },
  changes: ItemChanges,
): Promise<void> {
  const { ownerId, listId, opId } = context;
  const total = changes.create.length + changes.update.length + changes.remove.length;
  if (total === 0) return;

  const now = new Date();
  let seq = await reserveChangeSeqs(trx, ownerId, total);

  if (changes.create.length > 0) {
    const columns = [
      'document_id',
      'uid',
      OWNER_COLUMN,
      'list_id',
      'version',
      'change_seq',
      'last_op_id',
      'created_at',
      'updated_at',
      'published_at',
      ...ITEM_COLUMNS,
    ];
    const rows = changes.create.map((write) => [
      randomUUID().replace(/-/g, ''),
      write.item.uid,
      ownerId,
      listId,
      1,
      seq++,
      opId,
      now,
      now,
      now,
      ...itemValues(write),
    ]);
    await trx.raw(
      `INSERT INTO ${SHOPPING_LIST_ITEMS_TABLE} (${columns.join(', ')})
       VALUES ${placeholders(rows.length, columns.length)}`,
      rows.flat(),
    );
  }

  if (changes.update.length > 0) {
    const assignments = ITEM_COLUMNS.map((column) => {
      const cast = ITEM_CASTS[column];
      return `${column} = v.${column}${cast ? `::${cast}` : ''}`;
    });
    const rows = changes.update.map((write) => [write.id, seq++, ...itemValues(write)]);
    await trx.raw(
      `UPDATE ${SHOPPING_LIST_ITEMS_TABLE} AS t
          SET version = t.version + 1, change_seq = v.change_seq::bigint,
              last_op_id = ?, updated_at = ?, deleted_at = NULL,
              ${assignments.join(', ')}
         FROM (VALUES ${placeholders(rows.length, ITEM_COLUMNS.length + 2)})
              AS v(id, change_seq, ${ITEM_COLUMNS.join(', ')})
        WHERE t.id = v.id::integer`,
      [opId, now, ...rows.flat()],
    );
  }

  await softDeleteItems(trx, changes.remove, seq, opId, now);
}

/**
 * Soft-deletes the live list of a plan and its products, inside the
 * transaction that deletes the plan. The list and each product take their
 * own sequence number and travel in the feed as deletions.
 */
export async function deleteListOfPlan(
  trx: SqlExecutor,
  context: { ownerId: number; planId: number; opId: string },
): Promise<void> {
  const { ownerId, planId, opId } = context;
  const lists = await trx.raw(
    `SELECT id FROM ${SHOPPING_LISTS_TABLE}
      WHERE plan_id = ? AND ${OWNER_COLUMN} = ? AND deleted_at IS NULL`,
    [planId, ownerId],
  );
  // The unique index allows one live list per plan; the loop only keeps this
  // correct if that ever stops being true.
  for (const list of lists.rows) {
    const listId = Number(list.id);
    const items = await trx.raw(
      `SELECT id FROM ${SHOPPING_LIST_ITEMS_TABLE} WHERE list_id = ? AND deleted_at IS NULL`,
      [listId],
    );
    const itemIds = items.rows.map((row) => Number(row.id));
    const now = new Date();
    const firstSeq = await reserveChangeSeqs(trx, ownerId, itemIds.length + 1);
    await softDeleteItems(trx, itemIds, firstSeq, opId, now);
    // The link of a shared list and its members die with it (shopping/share.ts).
    await trx.raw(`DELETE FROM ${SHOPPING_LIST_MEMBERS_TABLE} WHERE list_id = ?`, [listId]);
    await trx.raw(
      `UPDATE ${SHOPPING_LISTS_TABLE}
          SET deleted_at = ?, updated_at = ?, last_op_id = ?, version = version + 1, change_seq = ?,
              share_token = NULL, share_token_hash = NULL, shared_at = NULL
        WHERE id = ?`,
      [now, now, opId, firstSeq + itemIds.length, listId],
    );
  }
}

/**
 * Fails at start if Strapi no longer lays shopping lists out the way the
 * statements above write them, instead of failing at the first list saved.
 */
export function assertShoppingLayout(app: Core.Strapi): void {
  const expect = (what: string, actual: unknown, expected: string) => {
    if (actual !== expected) {
      throw new Error(
        `Shopping list storage layout changed: ${what} is "${String(actual)}", expected "${expected}"`,
      );
    }
  };
  type Attributes = Record<string, { columnName?: string; joinColumn?: { name?: string } }>;

  const list = app.db.metadata.get(SHOPPING_LIST_UID);
  expect('list table', list.tableName, SHOPPING_LISTS_TABLE);
  const listAttributes = list.attributes as Attributes;
  expect('list owner column', listAttributes.owner?.joinColumn?.name, OWNER_COLUMN);
  expect('list plan column', listAttributes.plan?.joinColumn?.name, 'plan_id');
  for (const [attribute, column] of [
    ['shareToken', 'share_token'],
    ['shareTokenHash', 'share_token_hash'],
    ['sharedAt', 'shared_at'],
  ] as const) {
    expect(`list ${attribute} column`, listAttributes[attribute]?.columnName, column);
  }

  const member = app.db.metadata.get(SHOPPING_LIST_MEMBER_UID);
  expect('member table', member.tableName, SHOPPING_LIST_MEMBERS_TABLE);
  const memberAttributes = member.attributes as Attributes;
  expect('member list column', memberAttributes.list?.joinColumn?.name, 'list_id');
  expect('member user column', memberAttributes.user?.joinColumn?.name, 'user_id');
  expect('member joinedAt column', memberAttributes.joinedAt?.columnName, 'joined_at');

  const item = app.db.metadata.get(SHOPPING_LIST_ITEM_UID);
  expect('item table', item.tableName, SHOPPING_LIST_ITEMS_TABLE);
  const itemAttributes = item.attributes as Attributes;
  expect('item owner column', itemAttributes.owner?.joinColumn?.name, OWNER_COLUMN);
  expect('item list column', itemAttributes.list?.joinColumn?.name, 'list_id');
  for (const [attribute, column] of [
    ['uid', 'uid'],
    ['version', 'version'],
    ['changeSeq', 'change_seq'],
    ['lastOpId', 'last_op_id'],
    ['deletedAt', 'deleted_at'],
    ['ingredientUid', 'ingredient_uid'],
    ['ingredientName', 'ingredient_name'],
    ['quantityNum', 'quantity_num'],
    ['quantityDen', 'quantity_den'],
    ['unitUid', 'unit_uid'],
    ['unitName', 'unit_name'],
    ['storeUid', 'store_uid'],
    ['storeName', 'store_name'],
    ['origin', 'origin'],
    ['excluded', 'excluded'],
    ['sources', 'sources'],
    ['checked', 'checked'],
    ['checkedAt', 'checked_at'],
    ['checkedBy', 'checked_by'],
    ['sortOrder', 'sort_order'],
  ] as const) {
    expect(`item ${attribute} column`, itemAttributes[attribute]?.columnName, column);
  }
}
