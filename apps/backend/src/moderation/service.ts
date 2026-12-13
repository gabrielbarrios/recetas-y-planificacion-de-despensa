import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RECIPE_LIMITS, normalizeName } from '@despensa/shared';
import { collapseLine } from '@despensa/validation';
import { BOOTSTRAP_LOCK_KEY } from '../bootstrap/permissions';
import {
  CATALOG_KINDS,
  RECIPES_TABLE,
  RECIPE_COMPONENTS_TABLE,
  RECIPE_INGREDIENTS_TABLE,
} from '../catalog/models';
import {
  findGlobalIngredientByName,
  findGlobalUnitByName,
  toCatalogIngredient,
  toCatalogUnit,
  type GlobalIngredientRow,
  type GlobalUnitRow,
} from '../catalog/read';
import { normalizeSynonyms } from '../catalog/seed';
import { bumpCatalogVersion, getCatalogVersion } from '../catalog/version';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { OWNER_COLUMN } from '../sync/tables';
import { notFound } from '../utils/api-error';

const kindSchema = z.enum(['ingredient', 'unit']);

const queryInteger = (min: number, max: number, fallback: number) =>
  z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number)
    .pipe(z.number().min(min).max(max))
    .default(fallback);

export const candidatesQuerySchema = z.object({
  kind: kindSchema,
  /** Fewest distinct users a name needs to be listed. */
  minUsers: queryInteger(1, 1000, 2),
  limit: queryInteger(1, 200, 50),
});

const optionalLine = (max: number) =>
  z
    .string()
    .transform(collapseLine)
    .pipe(z.string().max(max))
    .nullish()
    .transform((value) => (value ? value : null));

export const promoteSchema = z.object({
  kind: kindSchema,
  /** Custom name to promote, in any spelling: it is matched normalized. */
  name: z
    .string()
    .transform(collapseLine)
    .pipe(z.string().min(1).max(RECIPE_LIMITS.ingredientNameMax)),
  /** Name the global entry is created with; by default the most common spelling among users. */
  displayName: optionalLine(RECIPE_LIMITS.ingredientNameMax),
  /** Ingredients: other names that mean the same; custom entries with these names are merged too. */
  synonyms: z
    .array(z.string().transform(collapseLine).pipe(z.string().min(1).max(80)))
    .max(20)
    .default([]),
  /** Units only. */
  namePlural: optionalLine(RECIPE_LIMITS.unitNameMax),
  abbreviation: optionalLine(12),
});

export interface ModerationCandidate {
  nameNormalized: string;
  /** Most common spelling among the users who have it. */
  name: string;
  /** Distinct users with a live custom entry of that name. */
  userCount: number;
  /** Live recipes that use one of those entries. */
  recipeCount: number;
}

/**
 * Custom names several users created on their own, most shared first: the
 * candidates to become part of the global catalog (docs/DATABASE.md,
 * "Promoción al catálogo general"). Entries already merged are not listed.
 */
export async function listCandidates(
  input: z.output<typeof candidatesQuerySchema>,
): Promise<ModerationCandidate[]> {
  const { table } = CATALOG_KINDS[input.kind];
  const column = input.kind === 'ingredient' ? 'ingredient_id' : 'unit_id';

  // Identifiers are constants of the code base; values travel as bindings.
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    `SELECT e.name_normalized,
            mode() WITHIN GROUP (ORDER BY e.name) AS name,
            COUNT(DISTINCT e.${OWNER_COLUMN}) AS user_count,
            COUNT(DISTINCT r.id) AS recipe_count
       FROM ${table} e
       LEFT JOIN ${RECIPE_INGREDIENTS_TABLE} i ON i.${column} = e.id
       LEFT JOIN ${RECIPE_COMPONENTS_TABLE} c ON c.cmp_id = i.id AND c.field = 'ingredients'
       LEFT JOIN ${RECIPES_TABLE} r ON r.id = c.entity_id AND r.deleted_at IS NULL
      WHERE e.scope = 'custom' AND e.status = 'active' AND e.deleted_at IS NULL
        AND e.${OWNER_COLUMN} IS NOT NULL
      GROUP BY e.name_normalized
     HAVING COUNT(DISTINCT e.${OWNER_COLUMN}) >= ?
      ORDER BY user_count DESC, recipe_count DESC, e.name_normalized ASC
      LIMIT ?`,
    [input.minUsers, input.limit],
  );

  return result.rows.map((row) => ({
    nameNormalized: String(row.name_normalized),
    name: String(row.name),
    userCount: Number(row.user_count),
    recipeCount: Number(row.recipe_count),
  }));
}

interface CustomRow {
  id: number;
  name: string;
  version: number;
  owner: { id: number } | null;
}

export interface PromotionResult {
  /** The global entry, as GET /catalog returns it. */
  global: unknown;
  /** False when a global entry with that name already existed and was reused. */
  created: boolean;
  /** Custom entries marked as merged into it. */
  merged: number;
  catalogVersion: number;
}

/**
 * Promotes a custom name to the global catalog: creates the global entry
 * (unless one already answers to that name), marks every live custom entry
 * with that name as `merged` into it and, if the catalog changed, increases
 * `catalogVersion` so devices download it again.
 *
 * Recipes keep pointing at the custom entries: reassigning them is a later
 * maintenance task. Each merged entry gets a new version and change sequence
 * so its owner's devices learn about `mergedIntoUid` through the feed.
 */
export async function promote(input: z.output<typeof promoteSchema>): Promise<PromotionResult> {
  const { contentType } = CATALOG_KINDS[input.kind];
  const query = strapi.db.query(contentType);
  const isIngredient = input.kind === 'ingredient';

  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    // One catalog change at a time (the seed takes the same lock).
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [BOOTSTRAP_LOCK_KEY]);

    const synonyms = isIngredient ? normalizeSynonyms(input.name, input.synonyms) : [];
    const names = [normalizeName(input.name), ...synonyms];

    const customs: CustomRow[] = await query.findMany({
      select: ['id', 'name', 'version'],
      where: {
        scope: 'custom',
        status: 'active',
        deletedAt: { $null: true },
        nameNormalized: { $in: names },
      },
      populate: { owner: { select: ['id'] } },
      orderBy: { id: 'asc' },
    });

    let global: GlobalIngredientRow | GlobalUnitRow | null = isIngredient
      ? await findGlobalIngredientByName(input.name)
      : await findGlobalUnitByName(input.name);
    const created = global === null;

    if (!global) {
      if (customs.length === 0)
        throw notFound('Nadie tiene un elemento personalizado con ese nombre.');
      const name = input.displayName ?? mostCommon(customs.map((row) => row.name)) ?? input.name;
      global = (await query.create({
        data: {
          uid: randomUUID(),
          name,
          nameNormalized: normalizeName(name),
          scope: 'global',
          status: 'active',
          version: 1,
          changeSeq: 0,
          publishedAt: new Date(),
          ...(isIngredient
            ? { synonyms: normalizeSynonyms(name, [input.name, ...input.synonyms]) }
            : {
                namePlural: input.namePlural,
                abbreviation: input.abbreviation,
                dimension: 'other',
                baseFactorNum: null,
                baseFactorDen: null,
              }),
        },
      })) as GlobalIngredientRow | GlobalUnitRow;
    }

    // Owners in id order: every transaction that takes several user locks
    // takes them in the same order, so they cannot deadlock each other.
    const byOwner = [...customs].sort((a, b) => (a.owner?.id ?? 0) - (b.owner?.id ?? 0));
    let merged = 0;
    for (const custom of byOwner) {
      if (!custom.owner) continue;
      await lockSyncState(trx, custom.owner.id);
      const changeSeq = await nextChangeSeq(trx, custom.owner.id);
      await query.update({
        where: { id: custom.id },
        data: {
          status: 'merged',
          mergedInto: global.id,
          version: custom.version + 1,
          changeSeq,
        },
      });
      merged += 1;
    }

    const catalogVersion = created ? await bumpCatalogVersion() : await getCatalogVersion();
    return {
      global: isIngredient
        ? toCatalogIngredient(global as GlobalIngredientRow)
        : toCatalogUnit(global as GlobalUnitRow),
      created,
      merged,
      catalogVersion,
    };
  });
}

function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return (
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
  );
}
