import type { LocalStore } from '../local-store';
import type { OutboxOperation, SyncedResource } from './protocol';

/**
 * What the sync engine has to know about shopping lists
 * (API_SPECIFICATION §7, OFFLINE_STRATEGY §7).
 *
 * A list travels as two entities. `shopping-list` is written whole with
 * `PUT /shopping-lists/:uid` (the header plus every product) and answered the
 * same way, but the feed carries the header alone. `shopping-list-item` is
 * never written whole: the only change a product takes is its mark, sent with
 * `PATCH /shopping-list-items/:uid` and no base version.
 */

/** Payload of the queued mark of a product. Only `checked` and `checkedAt` are sent. */
export interface ShoppingCheckPayload {
  /** List of the product: the mark waits while that list has something queued. */
  listUid: string;
  checked: boolean;
  checkedAt: string;
}

/** True for the queued mark of a product (the only write a product has). */
export function isShoppingCheck(op: Pick<OutboxOperation, 'entity' | 'type'>): boolean {
  return op.entity === 'shopping-list-item' && op.type === 'upsert';
}

function field(payload: unknown, name: string): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const value = (payload as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : null;
}

/**
 * True while `op` must stay in the queue because what it depends on has not
 * reached the server:
 *
 * - a list waits for every queued change of its plan (the server checks the
 *   list against the plan it has), including one the server refused: the
 *   list is derived from the plan and goes out once the plan does;
 * - a mark waits for every queued write of its list, which may be the one
 *   that creates the product.
 */
export async function waitsForParent(store: LocalStore, op: OutboxOperation): Promise<boolean> {
  if (op.type !== 'upsert') return false;
  let parent: { entity: OutboxOperation['entity']; uid: string } | null = null;
  if (op.entity === 'shopping-list') {
    const planUid = field(op.payload, 'planUid');
    if (planUid) parent = { entity: 'pantry-plan', uid: planUid };
  } else if (op.entity === 'shopping-list-item') {
    const listUid = field(op.payload, 'listUid');
    if (listUid) parent = { entity: 'shopping-list', uid: listUid };
  }
  if (!parent) return false;
  const queued = await store.query<OutboxOperation>('outbox', { where: { uid: parent.uid } });
  return queued.some((other) => other.entity === parent.entity && other.type !== 'image');
}

/** The answer of `PUT /shopping-lists/:uid` split into the header and its products. */
export function splitShoppingListRecord(record: SyncedResource): {
  header: SyncedResource;
  items: SyncedResource[] | null;
} {
  const { items, ...header } = record as SyncedResource & { items?: unknown };
  const valid =
    Array.isArray(items) &&
    items.every((item) => typeof item === 'object' && item !== null && 'uid' in item);
  return { header, items: valid ? (items as SyncedResource[]) : null };
}

/**
 * Makes the local products of a list the ones the server answered with. A
 * product with a mark still queued keeps its local row: the mark is newer
 * than the answer and is sent next.
 */
export async function applyShoppingListItems(
  tx: LocalStore,
  listUid: string,
  items: readonly SyncedResource[],
): Promise<void> {
  const queued = new Set(
    (await tx.query<OutboxOperation>('outbox', { where: { entity: 'shopping-list-item' } })).map(
      (op) => op.uid,
    ),
  );
  const kept = new Set(items.map((item) => item.uid));
  const local = await tx.query<SyncedResource>('shoppingListItems', {
    where: { listUid },
    includeDeleted: true,
  });
  for (const row of local) {
    if (!kept.has(row.uid)) await tx.delete('shoppingListItems', row.uid);
  }
  for (const item of items) {
    if (queued.has(item.uid)) continue;
    await tx.put('shoppingListItems', { ...item, listUid, syncState: 'synced' });
  }
}

/** Removes the local products of a list that is gone. */
export async function removeShoppingListItems(tx: LocalStore, listUid: string): Promise<void> {
  const local = await tx.query<SyncedResource>('shoppingListItems', {
    where: { listUid },
    includeDeleted: true,
  });
  for (const row of local) await tx.delete('shoppingListItems', row.uid);
}
