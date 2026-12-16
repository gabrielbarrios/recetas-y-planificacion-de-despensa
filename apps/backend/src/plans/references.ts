import type { ApiErrorDetail } from '@despensa/shared';
import type { PlanData } from '@despensa/types';
import { MEAL_TYPE_UID, RECIPE_UID } from '../catalog/models';
import { findLinkedRecipeIds } from '../recipes/saved';
import type { SyncedRow } from '../sync/synced-resource';
import { referenceNotFound } from '../utils/api-error';
import { slotKey, storedSeq, type PlanRow } from './serialize';

/** One slot ready to be stored. */
export interface PlanMealWrite {
  date: string;
  mealTypeId: number;
  /** Position among the slots of the same day and meal type. */
  seq: number;
  /** Null for an empty slot, or when the recipe row itself is gone. */
  recipeId: number | null;
  recipeUid: string | null;
  recipeName: string | null;
}

export interface PlanReferences {
  /** In catalog order (sortOrder). */
  mealTypeIds: number[];
  /** In the order of the request. */
  meals: PlanMealWrite[];
}

// One wording for every refused recipe: a private recipe of somebody else,
// a public one that is not saved, a deleted one and a made-up uid must not
// be told apart.
const RECIPE_MESSAGE = 'Esta receta ya no está disponible.';
const MEAL_TYPE_MESSAGE = 'Este tipo de comida no existe.';
const MESSAGE = 'El plan usa recetas que ya no están disponibles. Revisa las comidas marcadas.';

interface RecipeHead extends SyncedRow {
  name: string;
  visibility: string;
}

/**
 * Checks every reference of a plan inside the write transaction
 * (docs/API_SPECIFICATION.md §7) and resolves what gets stored.
 *
 * A recipe may be assigned when it is a live recipe of the caller, or a
 * recipe of somebody else that is public and alive right now and that the
 * caller holds a live saved link to (links left by clients older than copies,
 * until the conversion at start reaches them). The name stored next to it is
 * always the recipe's current one: the client cannot send it.
 *
 * A recipe of somebody else that the caller holds a live copy of is stored
 * as that copy (its uid and name): the plan points at the caller's own
 * recipe, as the conversion of saved links does (recipes/migrate-saved.ts).
 * That keeps a write queued by a client that still knew the original working.
 *
 * One exception keeps an old plan editable: a slot whose (date, mealType,
 * seq, recipeUid) is exactly what the stored version of this same plan holds is
 * accepted as is, with the name it already had, even when the recipe was
 * deleted or hidden since. Nothing new can be learned through it: the uid and
 * the name were already in the caller's plan.
 *
 * Four queries whatever the number of meals. Throws 422 REFERENCE_NOT_FOUND
 * listing every failing path.
 */
export async function resolvePlanReferences(
  ownerId: number,
  data: PlanData,
  existing: SyncedRow | null,
): Promise<PlanReferences> {
  const recipeUids = [
    ...new Set(data.meals.flatMap((meal) => (meal.recipeUid === null ? [] : [meal.recipeUid]))),
  ];

  const [mealTypes, recipes] = await Promise.all([
    strapi.db.query(MEAL_TYPE_UID).findMany({
      select: ['id', 'key', 'sortOrder'],
      where: { key: { $in: data.mealTypes } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }) as Promise<{ id: number; key: string; sortOrder: number }[]>,
    recipeUids.length === 0
      ? Promise.resolve<RecipeHead[]>([])
      : (strapi.db.query(RECIPE_UID).findMany({
          select: ['id', 'uid', 'name', 'visibility', 'deletedAt'],
          where: { uid: { $in: recipeUids } },
          populate: { owner: { select: ['id'] } },
        }) as Promise<RecipeHead[]>),
  ]);

  const foreign = recipes.filter((recipe) => recipe.owner?.id !== ownerId);
  const foreignPublic = foreign.filter(
    (recipe) => recipe.visibility === 'public' && !recipe.deletedAt,
  );
  const [saved, copies] = await Promise.all([
    findLinkedRecipeIds(
      ownerId,
      foreignPublic.map((recipe) => recipe.id),
    ),
    foreign.length === 0
      ? Promise.resolve<RecipeHead[]>([])
      : (strapi.db.query(RECIPE_UID).findMany({
          select: ['id', 'uid', 'name', 'copiedFromUid'],
          where: {
            owner: { id: ownerId },
            copiedFromUid: { $in: foreign.map((recipe) => recipe.uid) },
            deletedAt: { $null: true },
          },
        }) as Promise<RecipeHead[]>),
  ]);
  const copyOf = new Map(copies.map((copy) => [String(copy.copiedFromUid), copy]));

  const recipeByUid = new Map(recipes.map((recipe) => [recipe.uid, recipe]));
  const usable = (recipe: RecipeHead): boolean =>
    !recipe.deletedAt &&
    (recipe.owner?.id === ownerId || (recipe.visibility === 'public' && saved.has(recipe.id)));

  const stored = new Map(
    ((existing as PlanRow | null)?.meals ?? []).flatMap((meal) =>
      meal.mealType
        ? [[slotKey(meal.date, meal.mealType.key, storedSeq(meal)), meal] as const]
        : [],
    ),
  );

  const details: ApiErrorDetail[] = [];
  const mealTypeIdByKey = new Map(mealTypes.map((mealType) => [mealType.key, mealType.id]));
  data.mealTypes.forEach((key, index) => {
    if (!mealTypeIdByKey.has(key)) {
      details.push({ path: `mealTypes.${index}`, message: MEAL_TYPE_MESSAGE });
    }
  });

  const meals: PlanMealWrite[] = [];
  data.meals.forEach((meal, index) => {
    // The schema already tied every meal to one of the plan's meal types; an
    // unknown key was reported above.
    const mealTypeId = mealTypeIdByKey.get(meal.mealType) ?? -1;
    if (meal.recipeUid === null) {
      meals.push({
        date: meal.date,
        mealTypeId,
        seq: meal.seq,
        recipeId: null,
        recipeUid: null,
        recipeName: null,
      });
      return;
    }

    const recipe = recipeByUid.get(meal.recipeUid);
    const before = stored.get(slotKey(meal.date, meal.mealType, meal.seq));
    if (before && before.recipeUid === meal.recipeUid) {
      // Untouched slot: it keeps the name copied when the recipe was assigned.
      meals.push({
        date: meal.date,
        mealTypeId,
        seq: meal.seq,
        recipeId: recipe?.id ?? null,
        recipeUid: meal.recipeUid,
        recipeName: before.recipeName ?? (recipe && usable(recipe) ? recipe.name : null),
      });
      return;
    }
    const copy = copyOf.get(meal.recipeUid);
    if (copy) {
      meals.push({
        date: meal.date,
        mealTypeId,
        seq: meal.seq,
        recipeId: copy.id,
        recipeUid: copy.uid,
        recipeName: copy.name,
      });
      return;
    }
    if (!recipe || !usable(recipe)) {
      details.push({ path: `meals.${index}.recipeUid`, message: RECIPE_MESSAGE });
      return;
    }
    meals.push({
      date: meal.date,
      mealTypeId,
      seq: meal.seq,
      recipeId: recipe.id,
      recipeUid: recipe.uid,
      recipeName: recipe.name,
    });
  });

  if (details.length > 0) throw referenceNotFound(details, MESSAGE);

  return { mealTypeIds: mealTypes.map((mealType) => mealType.id), meals };
}
