import {
  SHOPPING_LIST_LIMITS,
  buildShoppingList,
  combineShoppingChoices,
  isShoppingItemExcluded,
  mergeShoppingMarks,
  reconcileShoppingList,
  reduceFraction,
  shoppingItemOrigin,
  shoppingListIsCurrent,
  sameShoppingAmount,
  shoppingUnitLabel,
  type Fraction,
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
import type {
  ShoppingListData,
  ShoppingListItem,
  ShoppingListItemData,
  ShoppingListShare,
} from '@despensa/types';
import { shoppingListItemSchema, shoppingListShareSchema } from '@despensa/validation';
import type {
  LocalPlan,
  LocalRecipe,
  LocalShoppingItem,
  LocalShoppingList,
  LocalUnit,
  PlanShoppingList,
  ShoppingProgress,
} from '../local/records';
import type { CatalogRef } from './catalog-repository';
import type { IngredientsRepository } from './ingredients-repository';
import type { StoresRepository } from './stores-repository';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';
import type { UnitsRepository } from './units-repository';

type ListContent = Pick<LocalShoppingList, 'planUid' | 'generatedAt' | 'share'>;

/** What a list is computed from, read in one go. */
interface ListInputs {
  recipes: ShoppingRecipe[];
  units: ShoppingUnit[];
  stores: ShoppingStore[];
}

/** Tables a list is computed from; a change in any of them may leave it out of date. */
const SOURCE_TABLES: TableName[] = ['plans', 'recipes', 'units', 'stores'];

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
    origin: item.origin,
    excluded: item.excluded,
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
  item: Omit<ShoppingListItemState, 'origin' | 'excluded'> & {
    origin?: ShoppingListItemState['origin'] | null;
    excluded?: boolean | null;
  },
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
    // Products stored before the pantry review read as products of the recipes.
    origin: shoppingItemOrigin(item),
    excluded: isShoppingItemExcluded(item),
    sources: item.origin === 'manual' ? [] : item.sources,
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
  /** How the server has it shared; undefined when the answer did not say. */
  share: ShoppingListShare | null | undefined;
}

function readRemote(current: unknown): RemoteList | null {
  if (typeof current !== 'object' || current === null) return null;
  const { uid, version, deletedAt, generatedAt, items, share } = current as Record<string, unknown>;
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
    share:
      share === undefined
        ? undefined
        : (shoppingListShareSchema.nullable().safeParse(share).data ?? null),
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
export interface ShoppingListsRepositoryOptions extends Omit<SyncedRepositoryOptions, 'entity'> {
  /**
   * Catalog repositories, to add products by hand (`addManual`, `updateManual`):
   * a new ingredient, unit or store typed there is created like in a recipe.
   */
  catalog?: {
    ingredients: IngredientsRepository;
    units: UnitsRepository;
    stores: StoresRepository;
  };
  /** Username of the account: who the marks made on this device are by. */
  username?: string;
}

/** A product added by hand in "Revisa tu despensa", as the form gives it. */
export interface ManualShoppingItemInput {
  ingredient: CatalogRef;
  quantity: Fraction;
  unit: CatalogRef;
  /** Null: "Sin asignar". */
  store: CatalogRef | null;
}

export class ShoppingListNotFoundError extends Error {
  override readonly name = 'ShoppingListNotFoundError';

  constructor(readonly planUid: string) {
    super(`The plan "${planUid}" has no shopping list on this device.`);
  }
}

export class ShoppingListsRepository extends SyncedRepository<ShoppingListData, ListContent> {
  private readonly catalog: ShoppingListsRepositoryOptions['catalog'];
  private readonly username: string | null;

  constructor({ catalog, username, ...options }: ShoppingListsRepositoryOptions) {
    super({ ...options, entity: 'shopping-list' });
    this.catalog = catalog;
    this.username = username ?? null;
  }

  override get tables(): TableName[] {
    return ['shoppingLists', 'shoppingListItems', ...SOURCE_TABLES, 'outbox', 'conflicts'];
  }

  protected override async toLocal(
    data: ShoppingListData,
    existing: LocalShoppingList | undefined,
  ): Promise<ListContent> {
    // The link is not part of the content: only the share endpoints change it.
    return { planUid: data.planUid, generatedAt: data.generatedAt, share: existing?.share ?? null };
  }

  /**
   * Writes on the device how the list is shared, as the share endpoints just
   * answered. Not queued: the server already has it, and the feed brings the
   * header with it later.
   */
  async applyShare(listUid: string, share: ShoppingListShare | null): Promise<void> {
    await this.store.transaction(['shoppingLists'], async (tx) => {
      const list = await tx.get<LocalShoppingList>('shoppingLists', listUid);
      if (!list || list.deletedAt !== null) return;
      await tx.put<LocalShoppingList>('shoppingLists', { ...list, share });
    });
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
        // "Ya lo tengo" is not bought: it does not count.
        if (isShoppingItemExcluded(item)) continue;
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
    /** A change of the user's choices ("Ya lo tengo", products added by hand) to apply first. */
    edit?: (items: ShoppingListItemState[]) => ShoppingListItemState[],
  ): Promise<LocalShoppingList> {
    const inputs = await this.inputs(tx);
    const list = await findList(tx, plan.uid);
    const stored = list ? (await itemsOf(tx, list.uid)).map(toItemState) : [];
    const previous = edit ? edit(stored) : stored;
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

  // ---------------------------------------------------------------------------
  // Pantry review ("Revisa tu despensa")
  // ---------------------------------------------------------------------------

  /**
   * "No lo necesito" (`excluded: true`) and "Volver a agregar" (`false`). The
   * product stays in the list, out of what is bought, counted and printed,
   * and keeps being excluded when the list is generated again. Like every
   * other change of a list, it is a regeneration sent with its base version.
   */
  async setExcluded(planUid: string, itemUid: string, excluded: boolean): Promise<void> {
    await this.editList(planUid, (items) =>
      items.map((item) => (item.uid === itemUid ? { ...item, excluded } : item)),
    );
  }

  /**
   * Adds a product by hand: an extra the recipes do not ask for (50 g of
   * pepper). A new ingredient, unit or store is created in the user's
   * catalog, as in a recipe. Returns the new product's uid.
   */
  async addManual(planUid: string, input: ManualShoppingItemInput): Promise<string> {
    const uid = this.newId();
    await this.editList(planUid, async (items, tx) => [
      ...items,
      await this.manualItem(tx, input, { uid, checked: false, checkedAt: null }),
    ]);
    return uid;
  }

  /**
   * Changes a product added by hand. It keeps its uid and mark while it is
   * still the same amount of the same thing; otherwise it is a new product,
   * unmarked (the same rule as a regeneration).
   */
  async updateManual(
    planUid: string,
    itemUid: string,
    input: ManualShoppingItemInput,
  ): Promise<void> {
    await this.editList(planUid, async (items, tx) => {
      const before = items.find((item) => item.uid === itemUid && item.origin === 'manual');
      if (!before) return items;
      const units = await tx.query<LocalUnit>('units');
      const draft = await this.manualItem(tx, input, before);
      const same = sameShoppingAmount(draft, before, units);
      const next = same ? draft : { ...draft, uid: this.newId(), checked: false, checkedAt: null };
      return items.map((item) => (item.uid === itemUid ? next : item));
    });
  }

  /** Deletes a product added by hand. Products of the recipes are excluded, not deleted. */
  async removeManual(planUid: string, itemUid: string): Promise<void> {
    await this.editList(planUid, (items) =>
      items.filter((item) => !(item.uid === itemUid && item.origin === 'manual')),
    );
  }

  /** Puts back a product added by hand that was just deleted ("Deshacer"). */
  async restoreManual(planUid: string, item: LocalShoppingItem & { uid: string }): Promise<void> {
    await this.editList(planUid, (items) =>
      items.some((other) => other.uid === item.uid)
        ? items
        : [...items, { ...toItemState(item), origin: 'manual', sources: [] }],
    );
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
          // The server records the same once the mark arrives.
          checkedBy: this.username,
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
      // The user's choices made here ("Ya lo tengo", products added by hand)
      // are kept over the server's copy, and the ones made there are added.
      const items = mergeShoppingMarks(
        reconcileShoppingList({
          previous: mergeShoppingMarks(
            combineShoppingChoices(theirs ?? local, local, inputs.units),
            local,
            inputs.units,
          ),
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
        items.length === theirs.length &&
        items.every((item) => {
          const there = marks.get(item.uid);
          return (
            there !== undefined &&
            there.checked === item.checked &&
            there.checkedAt === item.checkedAt &&
            there.excluded === item.excluded &&
            there.origin === item.origin &&
            (item.origin === 'recipes' ||
              (there.ingredientUid === item.ingredientUid &&
                there.unitUid === item.unitUid &&
                there.storeUid === item.storeUid &&
                there.quantity.num * item.quantity.den === item.quantity.num * there.quantity.den))
          );
        });
      if (nothingToSend && remote.items) {
        await tx.put<LocalShoppingList>('shoppingLists', {
          ...list,
          generatedAt: remote.generatedAt ?? list.generatedAt,
          share: remote.share === undefined ? (list.share ?? null) : remote.share,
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
        share: remote.share === undefined ? (list.share ?? null) : remote.share,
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

  /** Applies a change of the user's choices to the list of a plan, as a regeneration. */
  private async editList(
    planUid: string,
    edit: (
      items: ShoppingListItemState[],
      tx: LocalStore,
    ) => ShoppingListItemState[] | Promise<ShoppingListItemState[]>,
  ): Promise<void> {
    const tables: TableName[] = [...new Set<TableName>([...this.tables, 'ingredients'])];
    await this.store.transaction(tables, async (tx) => {
      const plan = await tx.get<LocalPlan>('plans', planUid);
      const list = await findList(tx, planUid);
      if (!plan || plan.deletedAt !== null || !list) throw new ShoppingListNotFoundError(planUid);
      const stored = (await itemsOf(tx, list.uid)).map(toItemState);
      const edited = await edit(stored, tx);
      await this.generateWithin(tx, plan, () => edited);
    });
    this.notifyChange();
  }

  /** A product added by hand, with its ingredient, unit and store resolved (or created). */
  private async manualItem(
    tx: LocalStore,
    input: ManualShoppingItemInput,
    identity: Pick<ShoppingListItemState, 'uid' | 'checked' | 'checkedAt'>,
  ): Promise<ShoppingListItemState> {
    if (!this.catalog) throw new Error('ShoppingListsRepository needs `catalog` to add products.');
    const ingredient = await this.catalog.ingredients.resolveWithin(tx, input.ingredient);
    const unit = await this.catalog.units.resolveWithin(tx, input.unit);
    const store = input.store ? await this.catalog.stores.resolveWithin(tx, input.store) : null;
    const quantity = reduceFraction(input.quantity);
    const known = await tx.get<LocalUnit>('units', unit.uid);
    return {
      uid: identity.uid,
      ingredientUid: ingredient.uid,
      ingredientName: ingredient.name,
      quantity,
      unitUid: unit.uid,
      unitName: shoppingUnitLabel(known ?? { name: unit.name }, quantity),
      storeUid: store?.uid ?? null,
      storeName: store?.name ?? null,
      sources: [],
      origin: 'manual',
      excluded: false,
      checked: identity.checked,
      checkedAt: identity.checkedAt,
      // Placed by `orderShoppingItems` when the list is reconciled.
      sortOrder: Number.MAX_SAFE_INTEGER,
    };
  }

  private lines(plan: Pick<LocalPlan, 'meals'>, inputs: ListInputs): ShoppingListLine[] {
    // Far beyond any real plan; the server refuses longer lists.
    return buildShoppingList({ meals: plan.meals, ...inputs }).slice(
      0,
      SHOPPING_LIST_LIMITS.itemsMax,
    );
  }

  /** Recipes the user can cook from (their own, copies included), units and stores. */
  private async inputs(tx: LocalStore): Promise<ListInputs> {
    const recipes: ShoppingRecipe[] = await tx.query<LocalRecipe>('recipes');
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
        // Who made a mark stays while the mark is the same one.
        checkedBy:
          before && before.checkedAt === item.checkedAt ? (before.checkedBy ?? null) : null,
        version: before?.version ?? 0,
        updatedAt: timestamp,
        deletedAt: null,
        syncState: 'pending',
      });
    }
  }
}
