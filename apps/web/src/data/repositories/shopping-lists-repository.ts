import {
  SHOPPING_LIST_LIMITS,
  buildShoppingList,
  mergeShoppingMarks,
  reconcileShoppingList,
  shoppingListIsCurrent,
  type LocalStore,
  type OutboxOperation,
  type ShoppingCheckPayload,
  type ShoppingListItemState,
  type ShoppingListLine,
  type ShoppingRecipe,
  type ShoppingStore,
  type ShoppingUnit,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { ShoppingListData, ShoppingListItem, ShoppingListItemData } from '@despensa/types';
import { shoppingListItemSchema } from '@despensa/validation';
import type {
  LocalPlan,
  LocalRecipe,
  LocalSavedLink,
  LocalShoppingItem,
  LocalShoppingList,
  LocalUnit,
  PlanShoppingList,
  SavedRecipeCopy,
  ShoppingProgress,
} from '../local/records';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';

type ListContent = Pick<LocalShoppingList, 'planUid' | 'generatedAt'>;

/** What a list is computed from, read in one go. */
interface ListInputs {
  recipes: ShoppingRecipe[];
  units: ShoppingUnit[];
  stores: ShoppingStore[];
}

/** Tables a list is computed from; a change in any of them may leave it out of date. */
const SOURCE_TABLES: TableName[] = [
  'plans',
  'recipes',
  'savedRecipes',
  'savedRecipeCopies',
  'units',
  'stores',
];

const clip = (text: string): string => text.slice(0, SHOPPING_LIST_LIMITS.nameMax);

/** A product as it travels in `PUT /shopping-lists/:uid`. */
function toItemData(item: ShoppingListItemState): ShoppingListItemData {
  return {
    uid: item.uid,
    ingredientUid: item.ingredientUid,
    ingredientName: clip(item.ingredientName),
    quantity: { num: item.quantity.num, den: item.quantity.den },
    unitUid: item.unitUid,
    unitName: clip(item.unitName),
    storeUid: item.storeUid,
    storeName: item.storeName === null ? null : clip(item.storeName),
    sources: item.sources.map((source) => ({
      ...source,
      recipeName: clip(source.recipeName),
      unitName: clip(source.unitName),
    })) as ShoppingListItemData['sources'],
    checked: item.checked,
    checkedAt: item.checkedAt,
    sortOrder: item.sortOrder,
  };
}

function toItemState(
  item: Omit<ShoppingListItemState, 'sources'> & { sources: ShoppingListItemState['sources'] },
): ShoppingListItemState {
  return {
    uid: item.uid,
    ingredientUid: item.ingredientUid,
    ingredientName: item.ingredientName,
    quantity: item.quantity,
    unitUid: item.unitUid,
    unitName: item.unitName,
    storeUid: item.storeUid,
    storeName: item.storeName,
    sources: item.sources,
    checked: item.checked,
    checkedAt: item.checkedAt,
    sortOrder: item.sortOrder,
  };
}

/**
 * The list the server has: the header a 409 reports in `details.current`
 * (its products travel in the feed), or the whole list, products included,
 * when the server answers a creation with the list the plan already had.
 */
interface RemoteList {
  uid: string | null;
  version: number;
  generatedAt: string | null;
  deleted: boolean;
  /** Null when the answer did not bring the products. */
  items: ShoppingListItem[] | null;
}

function readRemote(current: unknown): RemoteList | null {
  if (typeof current !== 'object' || current === null) return null;
  const { uid, version, deletedAt, generatedAt, items } = current as Record<string, unknown>;
  if (typeof version !== 'number') return null;
  let parsed: ShoppingListItem[] | null = null;
  if (Array.isArray(items)) {
    parsed = [];
    for (const item of items) {
      const result = shoppingListItemSchema.safeParse(item);
      if (!result.success) {
        parsed = null;
        break;
      }
      if (result.data.deletedAt === null) parsed.push(result.data);
    }
  }
  return {
    uid: typeof uid === 'string' ? uid : null,
    version,
    generatedAt: typeof generatedAt === 'string' ? generatedAt : null,
    deleted: typeof deletedAt === 'string',
    items: parsed,
  };
}

async function findList(tx: LocalStore, planUid: string): Promise<LocalShoppingList | undefined> {
  const [list] = await tx.query<LocalShoppingList>('shoppingLists', { where: { planUid } });
  return list;
}

function itemsOf(tx: LocalStore, listUid: string): Promise<LocalShoppingItem[]> {
  return tx.query<LocalShoppingItem>('shoppingListItems', {
    where: { listUid },
    orderBy: 'sortOrder',
  });
}

/** Removes from the queue whatever is waiting for a record that is going away. */
async function dropQueued(
  tx: LocalStore,
  entity: OutboxOperation['entity'],
  uid: string,
): Promise<void> {
  const queued = await tx.query<OutboxOperation>('outbox', { where: { uid } });
  for (const op of queued) {
    if (op.entity !== entity) continue;
    await tx.delete('outbox', op.opId);
    await tx.delete('conflicts', op.opId);
  }
}

/**
 * Takes the shopping list of a plan off the device: header, products and
 * anything queued for them. Nothing is sent: the server removes the list
 * together with its plan (API_SPECIFICATION §7). The transaction must include
 * `shoppingLists`, `shoppingListItems`, `outbox` and `conflicts`.
 */
export async function removeShoppingListOfPlan(tx: LocalStore, planUid: string): Promise<void> {
  const lists = await tx.query<LocalShoppingList>('shoppingLists', {
    where: { planUid },
    includeDeleted: true,
  });
  for (const list of lists) {
    const items = await tx.query<LocalShoppingItem>('shoppingListItems', {
      where: { listUid: list.uid },
      includeDeleted: true,
    });
    for (const item of items) {
      await dropQueued(tx, 'shopping-list-item', item.uid);
      await tx.delete('shoppingListItems', item.uid);
    }
    await dropQueued(tx, 'shopping-list', list.uid);
    await tx.delete('shoppingLists', list.uid);
  }
}

/**
 * Shopping lists (USER_FLOWS §6, API_SPECIFICATION §7). A list is derived
 * from its plan: it is computed on the device with the shared builder, saved
 * locally and queued as one `PUT /shopping-lists/:uid` that carries every
 * product. Marking a product is the only other write: local first, then a
 * queued `PATCH /shopping-list-items/:uid`; several marks of one product
 * waiting to be sent become the last one.
 *
 * Because it is derived, a version conflict of a list is never shown: the
 * list is computed again on top of the server's version, keeping the most
 * recent mark of every product, and sent again (`resolveConflict`).
 */
export class ShoppingListsRepository extends SyncedRepository<ShoppingListData, ListContent> {
  constructor(options: Omit<SyncedRepositoryOptions, 'entity'>) {
    super({ ...options, entity: 'shopping-list' });
  }

  override get tables(): TableName[] {
    return ['shoppingLists', 'shoppingListItems', ...SOURCE_TABLES, 'outbox', 'conflicts'];
  }

  protected override async toLocal(data: ShoppingListData): Promise<ListContent> {
    return { planUid: data.planUid, generatedAt: data.generatedAt };
  }

  // ---------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------

  /** The list of a plan with its products. */
  async forPlan(planUid: string): Promise<PlanShoppingList | null> {
    const list = await findList(this.store, planUid);
    return list ? { list, items: await itemsOf(this.store, list.uid) } : null;
  }

  /** Live list of a plan; null while the plan has none. */
  observeForPlan(planUid: string, onChange: (value: PlanShoppingList | null) => void): Unsubscribe {
    let lists: LocalShoppingList[] | undefined;
    let items: LocalShoppingItem[] | undefined;
    const emit = () => {
      if (!lists || !items) return;
      const list = lists[0];
      onChange(list ? { list, items: items.filter((item) => item.listUid === list.uid) } : null);
    };
    const stops = [
      this.store.observe<LocalShoppingList>('shoppingLists', { where: { planUid } }, (rows) => {
        lists = rows;
        emit();
      }),
      this.store.observe<LocalShoppingItem>(
        'shoppingListItems',
        { orderBy: 'sortOrder' },
        (rows) => {
          items = rows;
          emit();
        },
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }

  /** Live progress of every list, by plan: what the plan cards show. */
  observeProgress(onChange: (progress: Map<string, ShoppingProgress>) => void): Unsubscribe {
    let lists: LocalShoppingList[] | undefined;
    let items: LocalShoppingItem[] | undefined;
    const emit = () => {
      if (!lists || !items) return;
      const byList = new Map<string, ShoppingProgress>();
      for (const item of items) {
        const entry = byList.get(item.listUid) ?? { checked: 0, total: 0 };
        entry.total += 1;
        if (item.checked) entry.checked += 1;
        byList.set(item.listUid, entry);
      }
      onChange(
        new Map(
          lists.map((list) => [list.planUid, byList.get(list.uid) ?? { checked: 0, total: 0 }]),
        ),
      );
    };
    const stops = [
      this.store.observe<LocalShoppingList>('shoppingLists', {}, (rows) => {
        lists = rows;
        emit();
      }),
      this.store.observe<LocalShoppingItem>('shoppingListItems', {}, (rows) => {
        items = rows;
        emit();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }

  /**
   * True when the plan would generate a different list now (a recipe of the
   * plan was edited, a store was renamed or deleted…). A plan without a list
   * is not "out of date": it has nothing to update.
   */
  async isOutdated(planUid: string): Promise<boolean> {
    const plan = await this.store.get<LocalPlan>('plans', planUid);
    const list = await findList(this.store, planUid);
    if (!plan || plan.deletedAt !== null || !list) return false;
    const inputs = await this.inputs(this.store);
    const lines = this.lines(plan, inputs);
    const items = await itemsOf(this.store, list.uid);
    return !shoppingListIsCurrent(items, lines, inputs.units);
  }

  /** Live `isOutdated`: checked again whenever something a list depends on changes. */
  observeOutdated(planUid: string, onChange: (outdated: boolean) => void): Unsubscribe {
    let active = true;
    let round = 0;
    let scheduled = false;
    const check = () => {
      if (scheduled) return;
      scheduled = true;
      // One check for a burst of emissions (every table reports when it is subscribed).
      queueMicrotask(() => {
        scheduled = false;
        const current = (round += 1);
        void this.isOutdated(planUid)
          .catch(() => false)
          .then((outdated) => {
            if (active && current === round) onChange(outdated);
          });
      });
    };
    const tables: TableName[] = [...SOURCE_TABLES, 'shoppingLists', 'shoppingListItems'];
    const stops = tables.map((table) => this.store.observe(table, {}, check));
    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }

  // ---------------------------------------------------------------------------
  // Writing
  // ---------------------------------------------------------------------------

  /**
   * Creates the list of a plan, or generates it again keeping the marks of
   * the products that did not change (shared `reconcileShoppingList`), and
   * queues it. Runs inside the caller's transaction, which must include this
   * repository's `tables`; the caller notifies afterwards.
   */
  async generateWithin(
    tx: LocalStore,
    plan: Pick<LocalPlan, 'uid' | 'meals'>,
  ): Promise<LocalShoppingList> {
    const inputs = await this.inputs(tx);
    const list = await findList(tx, plan.uid);
    const previous = list ? (await itemsOf(tx, list.uid)).map(toItemState) : [];
    const items = reconcileShoppingList({
      previous,
      lines: this.lines(plan, inputs),
      units: inputs.units,
      newId: this.newId,
    });
    const data: ShoppingListData = {
      planUid: plan.uid,
      generatedAt: this.now(),
      items: items.map(toItemData),
    };
    const header = list
      ? await this.updateWithin(tx, list.uid, data)
      : await this.createWithin(tx, data);
    await this.writeItems(tx, header.uid, data.items);
    return header;
  }

  /** "Actualizar lista" (and "Generar lista" for a plan that has none). */
  async regenerate(planUid: string): Promise<void> {
    await this.store.transaction(this.tables, async (tx) => {
      const plan = await tx.get<LocalPlan>('plans', planUid);
      if (!plan || plan.deletedAt !== null) return;
      await this.generateWithin(tx, plan);
    });
    this.notifyChange();
  }

  /**
   * Marks a product as bought, or takes the mark off. Works offline; the
   * mark with the latest `checkedAt` wins on the server.
   */
  async setChecked(itemUid: string, checked: boolean): Promise<void> {
    const changed = await this.store.transaction(
      ['shoppingListItems', 'outbox', 'conflicts'],
      async (tx) => {
        const item = await tx.get<LocalShoppingItem>('shoppingListItems', itemUid);
        if (!item || item.deletedAt !== null || item.checked === checked) return false;
        const checkedAt = this.now();
        await tx.put<LocalShoppingItem>('shoppingListItems', {
          ...item,
          checked,
          checkedAt,
          syncState: 'pending',
        });
        const payload: ShoppingCheckPayload = { listUid: item.listUid, checked, checkedAt };
        await this.enqueue(tx, {
          opId: this.newId(),
          entity: 'shopping-list-item',
          uid: itemUid,
          type: 'upsert',
          baseVersion: item.version,
          payload,
          createdAt: checkedAt,
          attempts: 0,
          status: 'pending',
        });
        return true;
      },
    );
    if (changed) this.notifyChange();
  }

  /** See `removeShoppingListOfPlan`. */
  removeForPlanWithin(tx: LocalStore, planUid: string): Promise<void> {
    return removeShoppingListOfPlan(tx, planUid);
  }

  /**
   * Settles, without the user, the two ways a list can collide with another
   * device (see `ConflictResolver` in the shared engine):
   *
   * - `409 VERSION_CONFLICT`: the server has a newer version. `current` is
   *   its header. The plan on this device is still what the user sees, so
   *   the list is computed from it once more and queued on top of the
   *   server's version, in the same place of the queue. Products keep their
   *   `uid`, so the server keeps the most recent mark of each.
   * - The plan already had a list there, under another uid (two devices
   *   generated it offline). `current` is that list with its products. It
   *   becomes the list of the plan here; this device's generation is laid
   *   over it (same products keep the server's `uid` and the most recent of
   *   the two marks) and is queued only if it says something different.
   */
  resolveConflict = async (op: OutboxOperation, current: unknown | null): Promise<boolean> => {
    if (op.entity !== 'shopping-list' || op.type !== 'upsert') return false;
    const remote = readRemote(current);

    await this.store.transaction(this.tables, async (tx) => {
      const queued = (await tx.query<OutboxOperation>('outbox', { where: { uid: op.uid } })).filter(
        (other) => other.entity === 'shopping-list',
      );
      const stored = await tx.get<LocalShoppingList>('shoppingLists', op.uid);
      const plan = stored ? await tx.get<LocalPlan>('plans', stored.planUid) : undefined;
      for (const other of queued) {
        await tx.delete('outbox', other.opId);
        await tx.delete('conflicts', other.opId);
      }
      if (!stored) return;

      if (remote?.deleted || !plan || plan.deletedAt !== null) {
        // Its plan was deleted (there or here): the list goes with it.
        await removeShoppingListOfPlan(tx, stored.planUid);
        return;
      }
      if (!remote) {
        // The server did not say what it has. The feed brings its list; if it
        // is not what the plan needs, "Actualizar lista" is offered.
        await tx.put<LocalShoppingList>('shoppingLists', { ...stored, syncState: 'synced' });
        return;
      }

      const inputs = await this.inputs(tx);
      const local = (await itemsOf(tx, stored.uid)).map(toItemState);
      let list = stored;
      if (remote.uid !== null && remote.uid !== stored.uid) {
        // The server's list takes the place of the one made here.
        await removeShoppingListOfPlan(tx, stored.planUid);
        list = { ...stored, uid: remote.uid };
      }

      const lines = this.lines(plan, inputs);
      const theirs = remote.items?.map(toItemState) ?? null;
      // Marks made here count twice over: on the products the server also
      // has, and on the ones only this device's generation has.
      const items = mergeShoppingMarks(
        reconcileShoppingList({
          previous: mergeShoppingMarks(theirs ?? local, local, inputs.units),
          lines,
          units: inputs.units,
          newId: this.newId,
        }),
        local,
        inputs.units,
      );

      const marks = new Map(theirs?.map((item) => [item.uid, item]));
      const nothingToSend =
        remote.items !== null &&
        theirs !== null &&
        shoppingListIsCurrent(theirs, lines, inputs.units) &&
        items.every((item) => {
          const there = marks.get(item.uid);
          return there?.checked === item.checked && there.checkedAt === item.checkedAt;
        });
      if (nothingToSend && remote.items) {
        await tx.put<LocalShoppingList>('shoppingLists', {
          ...list,
          generatedAt: remote.generatedAt ?? list.generatedAt,
          version: remote.version,
          syncState: 'synced',
        });
        for (const item of remote.items) {
          await tx.put<LocalShoppingItem>('shoppingListItems', {
            ...item,
            listUid: list.uid,
            syncState: 'synced',
          });
        }
        return;
      }

      const data: ShoppingListData = {
        planUid: plan.uid,
        generatedAt: this.now(),
        items: items.map(toItemData),
      };
      await tx.put<LocalShoppingList>('shoppingLists', {
        ...list,
        generatedAt: data.generatedAt,
        version: remote.version,
        syncState: 'pending',
      });
      await this.writeItems(tx, list.uid, data.items);
      await tx.put<OutboxOperation>('outbox', {
        opId: this.newId(),
        entity: 'shopping-list',
        uid: list.uid,
        type: 'upsert',
        baseVersion: remote.version,
        payload: data,
        // Same place in the queue: marks made after it still go after it.
        createdAt: op.createdAt,
        attempts: 0,
        status: 'pending',
      });
    });
    return true;
  };

  // ---------------------------------------------------------------------------

  private lines(plan: Pick<LocalPlan, 'meals'>, inputs: ListInputs): ShoppingListLine[] {
    // Far beyond any real plan; the server refuses longer lists.
    return buildShoppingList({ meals: plan.meals, ...inputs }).slice(
      0,
      SHOPPING_LIST_LIMITS.itemsMax,
    );
  }

  /** Recipes the user can cook from (own and saved ones still available), units and stores. */
  private async inputs(tx: LocalStore): Promise<ListInputs> {
    const recipes: ShoppingRecipe[] = await tx.query<LocalRecipe>('recipes');
    const saved = new Set(
      (await tx.query<LocalSavedLink>('savedRecipes')).map((link) => link.recipeUid),
    );
    for (const copy of await tx.query<SavedRecipeCopy>('savedRecipeCopies')) {
      if (saved.has(copy.uid) && copy.unavailable !== true) recipes.push(copy);
    }
    return {
      recipes,
      units: await tx.query<LocalUnit>('units'),
      stores: await tx.query<ShoppingStore>('stores'),
    };
  }

  /** Makes the local products of a list exactly `items`; marks queued for the others are dropped. */
  private async writeItems(
    tx: LocalStore,
    listUid: string,
    items: readonly ShoppingListItemData[],
  ): Promise<void> {
    const existing = new Map(
      (
        await tx.query<LocalShoppingItem>('shoppingListItems', {
          where: { listUid },
          includeDeleted: true,
        })
      ).map((item) => [item.uid, item]),
    );
    const kept = new Set(items.map((item) => item.uid));
    for (const uid of existing.keys()) {
      if (kept.has(uid)) continue;
      await dropQueued(tx, 'shopping-list-item', uid);
      await tx.delete('shoppingListItems', uid);
    }
    const timestamp = this.now();
    for (const item of items) {
      const before = existing.get(item.uid);
      await tx.put<LocalShoppingItem>('shoppingListItems', {
        ...item,
        listUid,
        version: before?.version ?? 0,
        updatedAt: timestamp,
        deletedAt: null,
        syncState: 'pending',
      });
    }
  }
}
