import type { ApiErrorDetail } from '@despensa/shared';
import type { RecipeData } from '@despensa/types';
import { INGREDIENT_UID, MEAL_TYPE_UID, UNIT_UID } from '../catalog/models';
import { STORE_UID } from '../sync/entities/store';
import { referenceNotFound } from '../utils/api-error';

/** Database ids of everything a recipe points at, resolved from the uids in the request. */
export interface RecipeReferences {
  ingredientIds: Map<string, number>;
  unitIds: Map<string, number>;
  storeIds: Map<string, number>;
  /** In catalog order (sortOrder). */
  mealTypeIds: number[];
}

const MESSAGES = {
  ingredient: 'Este ingrediente ya no existe.',
  unit: 'Esta unidad ya no existe.',
  store: 'Esta tienda ya no existe.',
  mealType: 'Este tipo de comida no existe.',
} as const;

interface UidRow {
  id: number;
  uid: string;
}

/** Live entries of a catalog the user may use: global ones and their own custom ones. */
async function usableCatalogEntries(
  contentType: string,
  ownerId: number,
  uids: string[],
): Promise<Map<string, number>> {
  const rows: UidRow[] = await strapi.db.query(contentType).findMany({
    select: ['id', 'uid'],
    where: {
      uid: { $in: uids },
      deletedAt: { $null: true },
      $or: [{ scope: 'global' }, { scope: 'custom', owner: { id: ownerId } }],
    },
  });
  return new Map(rows.map((row) => [row.uid, row.id]));
}

async function ownLiveStores(ownerId: number, uids: string[]): Promise<Map<string, number>> {
  if (uids.length === 0) return new Map();
  const rows: UidRow[] = await strapi.db.query(STORE_UID).findMany({
    select: ['id', 'uid'],
    where: { uid: { $in: uids }, owner: { id: ownerId }, deletedAt: { $null: true } },
  });
  return new Map(rows.map((row) => [row.uid, row.id]));
}

const unique = (values: (string | null)[]): string[] => [
  ...new Set(values.filter((value): value is string => value !== null)),
];

/**
 * Checks every reference of a recipe inside the write transaction
 * (docs/API_SPECIFICATION.md §5): each ingredient and unit must be a live
 * global entry or a live custom one of the owner, each store a live store of
 * the owner, each meal type an existing key. Four queries whatever the size
 * of the recipe. Throws 422 REFERENCE_NOT_FOUND listing every failing path.
 */
export async function resolveRecipeReferences(
  ownerId: number,
  data: RecipeData,
): Promise<RecipeReferences> {
  const [ingredientIds, unitIds, storeIds, mealTypes] = await Promise.all([
    usableCatalogEntries(
      INGREDIENT_UID,
      ownerId,
      unique(data.ingredients.map((line) => line.ingredientUid)),
    ),
    usableCatalogEntries(UNIT_UID, ownerId, unique(data.ingredients.map((line) => line.unitUid))),
    ownLiveStores(ownerId, unique(data.ingredients.map((line) => line.storeUid))),
    strapi.db.query(MEAL_TYPE_UID).findMany({
      select: ['id', 'key', 'sortOrder'],
      where: { key: { $in: data.mealTypes } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }) as Promise<{ id: number; key: string; sortOrder: number }[]>,
  ]);

  const details: ApiErrorDetail[] = [];
  const knownMealTypes = new Set(mealTypes.map((mealType) => mealType.key));
  data.mealTypes.forEach((key, index) => {
    if (!knownMealTypes.has(key)) {
      details.push({ path: `mealTypes.${index}`, message: MESSAGES.mealType });
    }
  });
  data.ingredients.forEach((line, index) => {
    if (!ingredientIds.has(line.ingredientUid)) {
      details.push({ path: `ingredients.${index}.ingredientUid`, message: MESSAGES.ingredient });
    }
    if (!unitIds.has(line.unitUid)) {
      details.push({ path: `ingredients.${index}.unitUid`, message: MESSAGES.unit });
    }
    if (line.storeUid !== null && !storeIds.has(line.storeUid)) {
      details.push({ path: `ingredients.${index}.storeUid`, message: MESSAGES.store });
    }
  });
  if (details.length > 0) throw referenceNotFound(details);

  return {
    ingredientIds,
    unitIds,
    storeIds,
    mealTypeIds: mealTypes.map((mealType) => mealType.id),
  };
}
