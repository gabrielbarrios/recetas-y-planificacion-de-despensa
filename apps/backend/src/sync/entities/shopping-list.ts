import type { ApiErrorDetail } from '@despensa/shared';
import { shoppingListDataSchema, shoppingListItemCheckSchema } from '@despensa/validation';
import type { ShoppingList, ShoppingListData, ShoppingListItem } from '@despensa/types';
import { PANTRY_PLAN_UID } from '../../plans/models';
import {
  applyItemChanges,
  planItemChanges,
  usernameOf,
  type ItemChanges,
} from '../../shopping/items';
import { SHOPPING_LIST_ITEM_UID, SHOPPING_LIST_UID } from '../../shopping/models';
import {
  ITEM_POPULATE,
  attachShareMembers,
  LIST_POPULATE,
  serializeItem,
  serializeList,
  serializeListWithItems,
  type ListRow,
} from '../../shopping/serialize';
import { referenceNotFound, validationError } from '../../utils/api-error';
import type { SyncedEntity, SyncedRow } from '../synced-resource';

// One wording for a plan that does not exist, was deleted or belongs to
// somebody else: they must not be told apart.
const PLAN_MESSAGE = 'Este plan ya no está disponible.';
const SOURCE_MESSAGE = 'Esta receta no es parte del plan.';
const SOURCES_MESSAGE = 'La lista usa recetas que no son parte del plan.';
const PLAN_CHANGE_MESSAGE = 'Una lista no puede cambiar de plan.';
/** A list may carry thousands of origins; the answer names the first ones. */
const MAX_SOURCE_DETAILS = 50;

interface PlanHead extends SyncedRow {
  meals?: { recipeUid: string | null }[] | null;
}

interface ListPrepared {
  planId: number;
  items: ItemChanges;
}

/** The caller's live plan with the recipes of its meals, or null. */
async function findOwnLivePlan(ownerId: number, planUid: string): Promise<PlanHead | null> {
  const plan: PlanHead | null = await strapi.db.query(PANTRY_PLAN_UID).findOne({
    select: ['id', 'uid', 'deletedAt'],
    where: { uid: planUid },
    populate: { owner: { select: ['id'] }, meals: { select: ['recipeUid'] } },
  });
  return plan && plan.owner?.id === ownerId && !plan.deletedAt ? plan : null;
}

/**
 * Every origin of a product of the recipes must be a recipe assigned to some
 * meal of the plan. The recipe itself is not loaded: the plan keeps the uid
 * of a recipe its owner later hid or deleted, and that recipe is still a
 * valid origin. A product added by hand (`manual`) has no origins to check:
 * the data schema already refuses one that carries any.
 */
function sourceErrors(data: ShoppingListData, plan: PlanHead): ApiErrorDetail[] {
  const planned = new Set(
    (plan.meals ?? []).flatMap((meal) => (meal.recipeUid ? [meal.recipeUid] : [])),
  );
  const details: ApiErrorDetail[] = [];
  for (const [itemIndex, item] of data.items.entries()) {
    if (item.origin !== 'recipes') continue;
    for (const [sourceIndex, source] of item.sources.entries()) {
      if (planned.has(source.recipeUid)) continue;
      details.push({
        path: `items.${itemIndex}.sources.${sourceIndex}.recipeUid`,
        message: SOURCE_MESSAGE,
      });
      if (details.length === MAX_SOURCE_DETAILS) return details;
    }
  }
  return details;
}

/**
 * Shopping lists (docs/API_SPECIFICATION.md §7). The row is the header (plan
 * and generation time); the products are rows of their own, written in
 * `afterSave` and carried by the feed as `shopping-list-item`.
 *
 * The server checks structure, ownership of the plan and that every origin
 * is a recipe of the plan. It does not recompute the sums (decision D-06).
 */
export const shoppingListEntity: SyncedEntity<
  typeof shoppingListDataSchema,
  ShoppingList,
  ListPrepared
> = {
  entity: 'shopping-list',
  contentType: SHOPPING_LIST_UID,
  dataSchema: shoppingListDataSchema,
  populate: LIST_POPULATE,

  toAttributes: (data, prepared) => ({ plan: prepared.planId, generatedAt: data.generatedAt }),

  serialize: serializeList,
  hydrate: attachShareMembers,
  serializeWrite: serializeListWithItems,

  // A plan has one live list. A new uid for a plan that already has one (two
  // devices generating the list of the same plan while offline) is answered
  // with the list that exists, without writing; the client replaces its copy.
  // The query is scoped to the caller's lists, so it finds nothing for a plan
  // of somebody else and that case falls through to the 422 of `beforeWrite`.
  async resolve({ ownerId, data, existing }) {
    if (existing) return null;
    const other: SyncedRow | null = await strapi.db.query(SHOPPING_LIST_UID).findOne({
      where: {
        owner: { id: ownerId },
        plan: { uid: data.planUid },
        deletedAt: { $null: true },
      },
      populate: { owner: { select: ['id'] }, ...LIST_POPULATE },
    });
    if (!other) return null;
    return {
      record: await serializeListWithItems(other),
      meta: { resolvedTo: 'existing', existingUid: other.uid },
    };
  },

  async beforeWrite({ ownerId, data, existing }) {
    const plan = await findOwnLivePlan(ownerId, data.planUid);
    if (!plan) {
      throw referenceNotFound([{ path: 'planUid', message: PLAN_MESSAGE }], PLAN_MESSAGE);
    }
    if (existing && (existing as ListRow).plan?.id !== plan.id) {
      throw validationError(
        [{ path: 'planUid', message: PLAN_CHANGE_MESSAGE }],
        PLAN_CHANGE_MESSAGE,
      );
    }

    const details = sourceErrors(data, plan);
    if (details.length > 0) throw referenceNotFound(details, SOURCES_MESSAGE);

    return {
      planId: plan.id,
      items: await planItemChanges(
        { ownerId, username: await usernameOf(ownerId) },
        existing?.id ?? null,
        data.items,
      ),
    };
  },

  afterSave: ({ trx, ownerId, opId, row, prepared }) =>
    applyItemChanges(trx, { ownerId, listId: row.id, opId }, prepared.items),

  // The unique index on the plan backs `resolve` up: a violation makes the
  // write run again, and that run finds the list that won.
};

const checkDataSchema = shoppingListItemCheckSchema.shape.data;

/**
 * Products of a shopping list. Registered so the change feed and the common
 * indexes cover them; they have no PUT of their own: they are written with
 * their list (`shoppingListEntity`) and marked through
 * PATCH /shopping-list-items/:uid (shopping/check.ts).
 */
export const shoppingListItemEntity: SyncedEntity<typeof checkDataSchema, ShoppingListItem> = {
  entity: 'shopping-list-item',
  contentType: SHOPPING_LIST_ITEM_UID,
  dataSchema: checkDataSchema,
  populate: ITEM_POPULATE,
  toAttributes: (data) => ({ checked: data.checked, checkedAt: data.checkedAt }),
  serialize: (row) => serializeItem(row),
};
