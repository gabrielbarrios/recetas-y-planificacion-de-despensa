import {
  MEAL_TYPE_KEYS,
  canRemovePlanSlot,
  planMealTypesOf,
  type LocalStore,
  type PlanSlot,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { PlanData, PlanInput, PlanMeal } from '@despensa/types';
import { planDataSchema } from '@despensa/validation';
import type { LocalPlan, LocalRecipe, LocalSavedLink, SavedRecipeCopy } from '../local/records';
import { NEW_PLAN_DRAFT_UID } from './plan-drafts-repository';
import type { ShoppingListsRepository } from './shopping-lists-repository';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';

type PlanContent = Omit<LocalPlan, 'uid' | 'version' | 'updatedAt' | 'deletedAt' | 'syncState'>;

export class PlanNotFoundError extends Error {
  override readonly name = 'PlanNotFoundError';

  constructor(readonly uid: string) {
    super(`Plan "${uid}" does not exist on this device.`);
  }
}

/**
 * A plan points at recipes that are no longer available (deleted, or saved
 * ones whose author made them private). The server would refuse it with
 * `422 REFERENCE_NOT_FOUND` (API_SPECIFICATION §7); saying so here lets the
 * user fix the slots before anything is queued.
 */
/** The last slot of a plan cannot be removed: a plan keeps at least one meal. */
export class LastPlanMealError extends Error {
  override readonly name = 'LastPlanMealError';

  constructor() {
    super('A plan keeps at least one meal.');
  }
}

export class PlanRecipesUnavailableError extends Error {
  override readonly name = 'PlanRecipesUnavailableError';

  constructor(readonly slots: PlanSlot[]) {
    super(`The plan uses ${slots.length} recipe(s) that are not available any more.`);
  }
}

/** A meal of a plan as it is written: a slot and the recipe in it. */
type SlotMeal = PlanSlot & { recipeUid: string | null };

const slotKey = (slot: { date: string; mealType: string }): string =>
  `${slot.date}|${slot.mealType}`;

/** The payload a stored plan stands for: what the server receives, without the copied names. */
export function planPayload(plan: Pick<LocalPlan, keyof PlanData>): PlanInput {
  return {
    name: plan.name,
    planType: plan.planType,
    startDate: plan.startDate,
    endDate: plan.endDate,
    mealTypes: [...plan.mealTypes] as PlanInput['mealTypes'],
    filters: {
      durationMin: plan.filters.durationMin,
      durationMax: plan.filters.durationMax,
      difficulties: [...plan.filters.difficulties],
      costs: [...plan.filters.costs],
    },
    meals: plan.meals.map((meal) => ({
      date: meal.date,
      mealType: meal.mealType as PlanInput['meals'][number]['mealType'],
      recipeUid: meal.recipeUid,
    })),
  };
}

/**
 * Accepted pantry plans (USER_FLOWS §5, API_SPECIFICATION §7). Written like
 * any other synced record: locally first and queued in the outbox, so
 * accepting, changing and deleting a plan work offline.
 *
 * The client never sends `recipeName`; the device keeps its own copy next to
 * each meal so the plan can be read when the recipe is gone, and the server
 * answers with the copy it made.
 *
 * A plan carries its shopping list (USER_FLOWS §5 and §6): accepting a plan
 * generates the list, changing a slot generates it again keeping what was
 * already bought, and deleting the plan takes the list with it. Each of those
 * happens in the same local transaction as the change of the plan, and the
 * list is queued after the plan.
 */
export interface PlansRepositoryOptions extends Omit<SyncedRepositoryOptions, 'entity'> {
  shoppingLists: ShoppingListsRepository;
}

export class PlansRepository extends SyncedRepository<PlanData, PlanContent> {
  private readonly shoppingLists: ShoppingListsRepository;

  constructor({ shoppingLists, ...options }: PlansRepositoryOptions) {
    super({ ...options, entity: 'pantry-plan' });
    this.shoppingLists = shoppingLists;
  }

  override get tables(): TableName[] {
    return [
      ...new Set<TableName>([
        'plans',
        'planDrafts',
        'recipes',
        'savedRecipes',
        'savedRecipeCopies',
        'outbox',
        'conflicts',
        ...this.shoppingLists.tables,
      ]),
    ];
  }

  /** Deleting a plan deletes its shopping list on the device; the server does the same. */
  override async removeWithin(tx: LocalStore, uid: string): Promise<boolean> {
    const changed = await super.removeWithin(tx, uid);
    await this.shoppingLists.removeForPlanWithin(tx, uid);
    return changed;
  }

  /** Every plan, by start date (USER_FLOWS §5: the Despensa list). */
  observeAll(onChange: (plans: LocalPlan[]) => void): Unsubscribe {
    return this.observe({ orderBy: 'startDate' }, onChange);
  }

  /**
   * Accepts the plan being put together: saves it, generates its shopping
   * list, queues both and removes the draft, all in one local transaction. Validates with the shared schema
   * (throws ZodError) and refuses recipes that are not available any more
   * (throws PlanRecipesUnavailableError).
   */
  async accept(input: PlanInput): Promise<LocalPlan> {
    const data = planDataSchema.parse(input);
    const plan = await this.store.transaction(this.tables, async (tx) => {
      await this.assertAvailable(tx, data, undefined);
      const created = await this.createWithin(tx, data);
      await this.shoppingLists.generateWithin(tx, created);
      await tx.delete('planDrafts', NEW_PLAN_DRAFT_UID);
      return created;
    });
    this.notifyChange();
    return plan;
  }

  /**
   * Puts another recipe (or none) in one slot of an accepted plan, generates
   * its shopping list again (marks of unchanged products stay) and queues
   * both. The other slots are sent as they are: the server accepts an
   * unchanged slot even if its recipe disappeared. A slot the plan does not
   * have is added (see `addMeal`).
   */
  async setMeal(uid: string, slot: PlanSlot, recipeUid: string | null): Promise<LocalPlan> {
    const key = slotKey(slot);
    return this.rewriteMeals(uid, (meals) => [
      ...meals.filter((meal) => slotKey(meal) !== key),
      { date: slot.date, mealType: slot.mealType, recipeUid },
    ]);
  }

  /**
   * "Agregar comida": a slot the plan did not have (a dessert on Tuesday).
   * A meal type new to the plan joins its meal types. Same as `setMeal`
   * otherwise: the list is generated again and both are queued.
   */
  addMeal(uid: string, slot: PlanSlot, recipeUid: string | null): Promise<LocalPlan> {
    return this.setMeal(uid, slot, recipeUid);
  }

  /**
   * "Quitar": takes a slot out of the plan (no dessert on Friday). A meal
   * type no day has any more leaves the plan's meal types. The last slot of
   * a plan cannot be removed (throws LastPlanMealError). Returns the plan
   * and the slot as it was, to undo with `addMeal`.
   */
  async removeMeal(
    uid: string,
    slot: PlanSlot,
  ): Promise<{ plan: LocalPlan; removed: PlanMeal | null }> {
    let removed: PlanMeal | null = null;
    const plan = await this.rewriteMeals(uid, (meals, existing) => {
      if (!canRemovePlanSlot(meals, slot)) {
        if (meals.length <= 1) throw new LastPlanMealError();
        return meals;
      }
      const key = slotKey(slot);
      removed = existing.meals.find((meal) => slotKey(meal) === key) ?? null;
      return meals.filter((meal) => slotKey(meal) !== key);
    });
    return { plan, removed };
  }

  /**
   * Writes the meals of an accepted plan (its slots), with the meal types
   * they use, generates its shopping list again and queues both, all in one
   * local transaction.
   */
  private async rewriteMeals(
    uid: string,
    change: (meals: SlotMeal[], existing: LocalPlan) => SlotMeal[],
  ): Promise<LocalPlan> {
    const plan = await this.store.transaction(this.tables, async (tx) => {
      const existing = await tx.get<LocalPlan>('plans', uid);
      if (!existing || existing.deletedAt !== null) throw new PlanNotFoundError(uid);
      const payload = planPayload(existing);
      const meals = change(
        payload.meals.map((meal) => ({
          date: meal.date,
          mealType: meal.mealType,
          recipeUid: meal.recipeUid ?? null,
        })),
        existing,
      );
      // The slots of a plan are its meals: its meal types are the ones they use.
      const mealTypes = planMealTypesOf(meals, MEAL_TYPE_KEYS);
      const data = planDataSchema.parse({
        ...payload,
        mealTypes: mealTypes.length > 0 ? mealTypes : payload.mealTypes,
        meals: sortMeals(meals, MEAL_TYPE_KEYS),
      });
      await this.assertAvailable(tx, data, existing);
      const updated = await this.updateWithin(tx, uid, data);
      await this.shoppingLists.generateWithin(tx, updated);
      return updated;
    });
    this.notifyChange();
    return plan;
  }

  // ---------------------------------------------------------------------------

  /** Names of the recipes a plan may use: the user's own and the saved ones still available. */
  private async availableNames(tx: LocalStore): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const recipe of await tx.query<LocalRecipe>('recipes')) names.set(recipe.uid, recipe.name);
    const saved = new Set(
      (await tx.query<LocalSavedLink>('savedRecipes')).map((link) => link.recipeUid),
    );
    for (const copy of await tx.query<SavedRecipeCopy>('savedRecipeCopies')) {
      if (saved.has(copy.uid) && copy.unavailable !== true) names.set(copy.uid, copy.name);
    }
    return names;
  }

  /** Mirrors the server rule: a new or changed slot needs a recipe the user can use. */
  private async assertAvailable(
    tx: LocalStore,
    data: PlanData,
    existing: LocalPlan | undefined,
  ): Promise<void> {
    const names = await this.availableNames(tx);
    const stored = new Map(existing?.meals.map((meal) => [slotKey(meal), meal.recipeUid]));
    const missing = data.meals.filter(
      (meal) =>
        meal.recipeUid !== null &&
        !names.has(meal.recipeUid) &&
        stored.get(slotKey(meal)) !== meal.recipeUid,
    );
    if (missing.length > 0) {
      throw new PlanRecipesUnavailableError(
        missing.map((meal) => ({ date: meal.date, mealType: meal.mealType })),
      );
    }
  }

  protected override async toLocal(
    data: PlanData,
    existing: LocalPlan | undefined,
    tx: LocalStore,
  ): Promise<PlanContent> {
    const names = await this.availableNames(tx);
    const stored = new Map(existing?.meals.map((meal) => [slotKey(meal), meal]));
    const meals: PlanMeal[] = data.meals.map((meal) => {
      const before = stored.get(slotKey(meal));
      const recipeName =
        meal.recipeUid === null
          ? null
          : (names.get(meal.recipeUid) ??
            // The recipe is gone: the name it had when it was assigned stays.
            (before?.recipeUid === meal.recipeUid ? before.recipeName : null));
      return { date: meal.date, mealType: meal.mealType, recipeUid: meal.recipeUid, recipeName };
    });
    return {
      name: data.name,
      planType: data.planType,
      startDate: data.startDate,
      endDate: data.endDate,
      mealTypes: data.mealTypes,
      filters: data.filters,
      meals,
    };
  }
}

/** Day by day and, inside a day, in the order of the plan's meal types. */
function sortMeals<T extends { date: string; mealType: string }>(
  meals: readonly T[],
  mealTypes: readonly string[],
): T[] {
  const position = new Map(mealTypes.map((mealType, index) => [mealType, index]));
  return meals
    .slice()
    .sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        (position.get(a.mealType) ?? 0) - (position.get(b.mealType) ?? 0),
    );
}
