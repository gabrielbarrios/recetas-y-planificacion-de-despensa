import type { Recipe } from '@despensa/types';
import { RECIPES_TABLE, RECIPE_UID, SAVED_RECIPES_TABLE } from '../catalog/models';
import { OWNER_COLUMN } from '../sync/tables';
import { RECIPE_POPULATE, serializeRecipe, type RecipeRow } from './serialize';

/**
 * The one place responses ask "did this user save these recipes?"
 * (`isSaved` in docs/API_SPECIFICATION.md §5): true when the user holds a
 * live copy of the recipe (./copy.ts), or a live saved link that the
 * conversion to copies has not reached yet (./migrate-saved.ts). One indexed
 * query whatever the number of recipes.
 */
export async function findSavedRecipeIds(
  userId: number,
  recipeIds: readonly number[],
): Promise<Set<number>> {
  if (recipeIds.length === 0) return new Set();
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT recipe_id AS id FROM ${SAVED_RECIPES_TABLE}
      WHERE ${OWNER_COLUMN} = ? AND deleted_at IS NULL AND recipe_id = ANY(?)
     UNION
     SELECT s.id FROM ${RECIPES_TABLE} s
       JOIN ${RECIPES_TABLE} c ON c.copied_from_uid = s.uid
      WHERE c.${OWNER_COLUMN} = ? AND c.deleted_at IS NULL AND s.id = ANY(?)`,
    [userId, [...recipeIds], userId, [...recipeIds]],
  );
  return new Set(result.rows.map((row) => Number(row.id)));
}

/** Recipes among `recipeIds` the user holds a live saved link to (links only, no copies). */
export async function findLinkedRecipeIds(
  userId: number,
  recipeIds: readonly number[],
): Promise<Set<number>> {
  if (recipeIds.length === 0) return new Set();
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT recipe_id FROM ${SAVED_RECIPES_TABLE}
     WHERE ${OWNER_COLUMN} = ? AND deleted_at IS NULL AND recipe_id = ANY(?)`,
    [userId, [...recipeIds]],
  );
  return new Set(result.rows.map((row) => Number(row.recipe_id)));
}

/** The rule of GET /recipes/:uid: the owner's live recipes and everybody's public ones. */
export function canReadRecipe(
  row: {
    deletedAt?: unknown;
    visibility?: unknown;
    owner?: { id: number } | null;
  },
  userId: number,
): boolean {
  if (row.deletedAt) return false;
  return row.owner?.id === userId || row.visibility === 'public';
}

export interface SavedRecipesCheck {
  updated: Recipe[];
  unavailable: string[];
}

/**
 * POST /saved-recipes/check (docs/API_SPECIFICATION.md §6): for each recipe
 * the client holds a copy of, the whole recipe when its version is not the
 * one the client has, or its uid in `unavailable` when the caller can no
 * longer read it. A fixed number of queries whatever the number of items.
 */
export async function checkSavedRecipes(
  userId: number,
  items: readonly { recipeUid: string; version: number }[],
): Promise<SavedRecipesCheck> {
  // The first mention of a recipe wins; both lists keep the request order.
  const asked = new Map<string, number>();
  for (const item of items) {
    if (!asked.has(item.recipeUid)) asked.set(item.recipeUid, item.version);
  }
  if (asked.size === 0) return { updated: [], unavailable: [] };

  const heads: RecipeRow[] = await strapi.db.query(RECIPE_UID).findMany({
    select: ['id', 'uid', 'version', 'visibility', 'deletedAt'],
    where: { uid: { $in: [...asked.keys()] } },
    populate: { owner: { select: ['id'] } },
  });

  const readable = new Map<string, RecipeRow>();
  for (const head of heads) {
    if (canReadRecipe(head, userId)) readable.set(head.uid, head);
  }

  const changedIds = [...readable.values()]
    .filter((head) => head.version !== asked.get(head.uid))
    .map((head) => head.id);

  const [rows, saved] = await Promise.all([
    changedIds.length === 0
      ? Promise.resolve<RecipeRow[]>([])
      : (strapi.db.query(RECIPE_UID).findMany({
          where: { id: { $in: changedIds } },
          populate: RECIPE_POPULATE,
        }) as Promise<RecipeRow[]>),
    findSavedRecipeIds(userId, changedIds),
  ]);

  // The recipe may have changed between the two reads: the full row decides.
  const changed = new Map<string, RecipeRow>();
  const gone = new Set<string>();
  for (const id of changedIds) {
    const row = rows.find((candidate) => candidate.id === id);
    if (row && canReadRecipe(row, userId)) changed.set(row.uid, row);
    else for (const head of readable.values()) if (head.id === id) gone.add(head.uid);
  }

  const updated: Recipe[] = [];
  const unavailable: string[] = [];
  for (const recipeUid of asked.keys()) {
    const row = changed.get(recipeUid);
    if (row) {
      updated.push(serializeRecipe(row, { userId, isSaved: saved.has(row.id) }));
    } else if (!readable.has(recipeUid) || gone.has(recipeUid)) {
      unavailable.push(recipeUid);
    }
  }
  return { updated, unavailable };
}
