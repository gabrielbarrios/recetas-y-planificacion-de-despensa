import { normalizeName } from '@despensa/shared';
import type { PublicRecipeSummary, PublicRecipesPage, PublicRecipesQuery } from '@despensa/types';
import { hasPublicRecipeFilters } from '@despensa/validation';
import {
  MEAL_TYPES_TABLE,
  RECIPES_TABLE,
  RECIPE_MEAL_TYPES_TABLE,
  RECIPE_UID,
} from '../catalog/models';
import { OWNER_COLUMN } from '../sync/tables';
import { findSavedRecipeIds } from './saved';
import { serializeImage, type RecipeRow } from './serialize';

/** Predicate of the partial indexes the search relies on (bootstrap/indexes.ts). */
export const PUBLIC_LIVE_SQL = "visibility = 'public' AND deleted_at IS NULL";

const SUMMARY_POPULATE = {
  owner: { select: ['id', 'username'] },
  mealTypes: { select: ['key', 'sortOrder'] },
  image: true,
} as const;

/** Escapes the wildcards of LIKE so the search text only matches itself. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (char) => `\\${char}`);

type Binding = string | number | string[];

interface Sql {
  where: string;
  orderBy: string;
  bindings: Binding[];
  orderBindings: Binding[];
}

function buildSql(query: PublicRecipesQuery): Sql {
  const where = [
    "r.visibility = 'public'",
    'r.deleted_at IS NULL',
    // A recipe whose user was removed from the admin panel is unreachable.
    `r.${OWNER_COLUMN} IS NOT NULL`,
  ];
  const bindings: Binding[] = [];

  // Names are stored normalized (lowercase, no accents) by the same function,
  // so the comparison ignores case and accents on both sides.
  const text = query.q === undefined ? '' : normalizeName(query.q);
  if (text !== '') {
    where.push("r.name_normalized LIKE ? ESCAPE '\\'");
    bindings.push(`%${escapeLike(text)}%`);
  }
  if (query.mealTypes.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM ${RECIPE_MEAL_TYPES_TABLE} l
               JOIN ${MEAL_TYPES_TABLE} m ON m.id = l.meal_type_id
               WHERE l.recipe_id = r.id AND m.key = ANY(?))`,
    );
    bindings.push(query.mealTypes);
  }
  for (const [value, condition] of [
    [query.servingsMin, 'r.servings >= ?'],
    [query.servingsMax, 'r.servings <= ?'],
    // A recipe without duration never satisfies a comparison (NULL), so a
    // duration bound leaves it out.
    [query.durationMin, 'r.duration_minutes >= ?'],
    [query.durationMax, 'r.duration_minutes <= ?'],
  ] as const) {
    if (value !== undefined) {
      where.push(condition);
      bindings.push(value);
    }
  }
  if (query.difficulty.length > 0) {
    where.push('r.difficulty = ANY(?)');
    bindings.push(query.difficulty);
  }
  if (query.cost.length > 0) {
    where.push('r.cost = ANY(?)');
    bindings.push(query.cost);
  }

  const newest = 'r.updated_at DESC, r.id DESC';
  let orderBy = newest;
  const orderBindings: Binding[] = [];
  if (text !== '') {
    // Relevance of the name: the whole name, then its beginning, then anywhere.
    orderBy = `CASE WHEN r.name_normalized = ? THEN 0
                    WHEN r.name_normalized LIKE ? ESCAPE '\\' THEN 1
                    ELSE 2 END, ${newest}`;
    orderBindings.push(text, `${escapeLike(text)}%`);
  } else if (!hasPublicRecipeFilters(query) && query.seed !== undefined) {
    // Stable shuffle: the same seed always gives the same order, so pages of
    // one seed neither repeat nor skip recipes.
    orderBy = 'md5(? || r.uid), r.id';
    orderBindings.push(query.seed);
  }

  return { where: where.join(' AND '), orderBy, bindings, orderBindings };
}

export function serializeRecipeSummary(
  row: RecipeRow,
  viewer: { userId: number; isSaved: boolean },
): PublicRecipeSummary {
  return {
    uid: row.uid,
    version: row.version,
    name: row.name,
    mealTypes: [...(row.mealTypes ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((mealType) => mealType.key),
    servings: row.servings,
    durationMinutes: row.durationMinutes ?? null,
    difficulty: row.difficulty ?? null,
    cost: row.cost ?? null,
    image: serializeImage(row.image),
    owner: { username: String(row.owner?.username ?? '') },
    isOwner: row.owner?.id === viewer.userId,
    isSaved: viewer.isSaved,
  };
}

/**
 * GET /recipes/public (docs/API_SPECIFICATION.md §5). A fixed number of
 * queries per page whatever its size: the count, the ids of the page, the
 * rows with their relations (owner, meal types, image; Strapi loads each with
 * `IN (…)`, never per row) and the caller's saved links.
 */
export async function searchPublicRecipes(
  userId: number,
  query: PublicRecipesQuery,
): Promise<PublicRecipesPage> {
  const { page, pageSize } = query;
  const sql = buildSql(query);
  const db = strapi.db.connection;

  const [count, pageIds]: { rows: Record<string, unknown>[] }[] = await Promise.all([
    db.raw(`SELECT count(*) AS total FROM ${RECIPES_TABLE} r WHERE ${sql.where}`, sql.bindings),
    db.raw(
      `SELECT r.id FROM ${RECIPES_TABLE} r WHERE ${sql.where}
       ORDER BY ${sql.orderBy} LIMIT ? OFFSET ?`,
      [...sql.bindings, ...sql.orderBindings, pageSize, (page - 1) * pageSize],
    ),
  ]);
  const total = Number(count.rows[0]?.total ?? 0);
  const ids = pageIds.rows.map((row) => Number(row.id));

  const [rows, saved] = await Promise.all([
    ids.length === 0
      ? Promise.resolve<RecipeRow[]>([])
      : (strapi.db.query(RECIPE_UID).findMany({
          where: { id: { $in: ids } },
          populate: SUMMARY_POPULATE,
        }) as Promise<RecipeRow[]>),
    findSavedRecipeIds(userId, ids),
  ]);

  const byId = new Map(rows.map((row) => [row.id, row]));
  const data = ids.flatMap((id) => {
    const row = byId.get(id);
    // Left out if it stopped being public between the two reads.
    if (!row || row.deletedAt || row.visibility !== 'public') return [];
    return [serializeRecipeSummary(row, { userId, isSaved: saved.has(id) })];
  });

  return { data, meta: { page, pageSize, total, hasMore: page * pageSize < total } };
}
