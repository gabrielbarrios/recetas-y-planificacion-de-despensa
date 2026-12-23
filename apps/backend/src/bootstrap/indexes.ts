import type { Core } from '@strapi/strapi';
import {
  INGREDIENTS_TABLE,
  MEAL_TYPES_TABLE,
  RECIPES_TABLE,
  RECIPE_INGREDIENTS_TABLE,
  SAVED_RECIPES_TABLE,
  UNITS_TABLE,
} from '../catalog/models';
import { assertPlanLayout } from '../plans/meals';
import { PANTRY_PLANS_TABLE, PLAN_MEALS_TABLE } from '../plans/models';
import { assertRecipeLayout } from '../recipes/components';
import { RECIPE_COPY_INDEX } from '../recipes/copy';
import { RECIPE_SHARE_INDEX } from '../recipes/share';
import { PUBLIC_LIVE_SQL } from '../recipes/public';
import { assertShoppingLayout } from '../shopping/items';
import {
  SHOPPING_LIST_ITEMS_TABLE,
  SHOPPING_LIST_MEMBER_INDEX,
  SHOPPING_LIST_MEMBERS_TABLE,
  SHOPPING_LIST_PLAN_INDEX,
  SHOPPING_LIST_SHARE_INDEX,
  SHOPPING_LISTS_TABLE,
} from '../shopping/models';
import { syncedEntities } from '../sync/entities';
import { customNameIndex } from '../sync/entities/custom-catalog';
import { assertPurgeLayout } from '../sync/purge';
import { SAVED_RECIPE_INDEX } from '../sync/entities/saved-recipe';
import { STORE_NAME_INDEX } from '../sync/entities/store';
import type { SqlExecutor } from '../sync/sync-state';
import { OWNER_COLUMN, SESSIONS_TABLE, SYNC_STATE_TABLE, USERS_TABLE } from '../sync/tables';
import { BOOTSTRAP_LOCK_KEY } from './permissions';

interface IndexDefinition {
  name: string;
  table: string;
  /** Column list or expressions, as written inside the parentheses. */
  columns: string;
  unique?: boolean;
  where?: string;
  /** Access method when it is not a b-tree, e.g. `gin`. */
  using?: string;
  /** Extension the index needs; it is skipped, with a warning, when missing. */
  extension?: string;
}

interface CheckDefinition {
  name: string;
  table: string;
  /** Boolean expression, as written inside CHECK ( … ). */
  expression: string;
}

/** Indexes every synced table needs (docs/DATABASE.md §5). */
function syncedTableIndexes(table: string): IndexDefinition[] {
  return [
    { name: `${table}_uid_uq`, table, columns: 'uid', unique: true },
    { name: `${table}_owner_change_seq_idx`, table, columns: `${OWNER_COLUMN}, change_seq` },
    // The purge looks for deleted records older than the retention period.
    {
      name: `${table}_deleted_at_idx`,
      table,
      columns: `deleted_at, ${OWNER_COLUMN}`,
      where: 'deleted_at IS NOT NULL',
    },
  ];
}

/** Uniqueness of names in a catalog that mixes global and custom rows. */
function catalogNameIndexes(table: string): IndexDefinition[] {
  return [
    // One global entry per normalized name.
    {
      name: `${table}_global_name_uq`,
      table,
      columns: 'name_normalized',
      unique: true,
      where: "scope = 'global'",
    },
    // A user cannot have two live custom entries with the same normalized name.
    {
      name: customNameIndex(table),
      table,
      columns: `${OWNER_COLUMN}, name_normalized`,
      unique: true,
      where: "scope = 'custom' AND deleted_at IS NULL",
    },
  ];
}

function definitions(strapi: Core.Strapi): IndexDefinition[] {
  const syncedTables = [
    ...new Set(
      syncedEntities.map((entity) => strapi.db.metadata.get(entity.contentType).tableName),
    ),
  ];

  return [
    // One sync-state row per user; lockSyncState relies on it (ON CONFLICT).
    { name: 'sync_states_owner_uq', table: SYNC_STATE_TABLE, columns: OWNER_COLUMN, unique: true },
    // Username and email are unique regardless of case.
    {
      name: 'up_users_username_lower_uq',
      table: USERS_TABLE,
      columns: 'lower(username)',
      unique: true,
    },
    { name: 'up_users_email_lower_uq', table: USERS_TABLE, columns: 'lower(email)', unique: true },
    // Every authenticated request looks its session up by id (auth/session-check.ts);
    // Strapi creates no index for it.
    { name: 'strapi_sessions_session_id_idx', table: SESSIONS_TABLE, columns: 'session_id' },
    ...syncedTables.flatMap(syncedTableIndexes),
    // A user cannot have two live stores with the same normalized name.
    {
      name: STORE_NAME_INDEX,
      table: 'stores',
      columns: `${OWNER_COLUMN}, name_normalized`,
      unique: true,
      where: 'deleted_at IS NULL',
    },
    { name: 'meal_types_key_uq', table: MEAL_TYPES_TABLE, columns: 'key', unique: true },
    ...catalogNameIndexes(INGREDIENTS_TABLE),
    ...catalogNameIndexes(UNITS_TABLE),
    // Public search only ever looks at live public recipes: newest first…
    {
      name: 'recipes_public_live_idx',
      table: RECIPES_TABLE,
      columns: 'updated_at DESC, id',
      where: PUBLIC_LIVE_SQL,
    },
    // …by a piece of the name (LIKE '%text%')…
    {
      name: 'recipes_public_name_trgm_idx',
      table: RECIPES_TABLE,
      columns: 'name_normalized gin_trgm_ops',
      where: PUBLIC_LIVE_SQL,
      using: 'gin',
      extension: 'pg_trgm',
    },
    // …and by the two numeric filters. Difficulty and cost have three values
    // each: an index on them would not be selective.
    {
      name: 'recipes_public_servings_idx',
      table: RECIPES_TABLE,
      columns: 'servings',
      where: PUBLIC_LIVE_SQL,
    },
    {
      name: 'recipes_public_duration_idx',
      table: RECIPES_TABLE,
      columns: 'duration_minutes',
      where: PUBLIC_LIVE_SQL,
    },
    // A user holds one live link per saved recipe; also answers `isSaved`.
    {
      name: SAVED_RECIPE_INDEX,
      table: SAVED_RECIPES_TABLE,
      columns: `${OWNER_COLUMN}, recipe_id`,
      unique: true,
      where: 'deleted_at IS NULL',
    },
    // A user holds one live copy of a given recipe; also answers `isSaved`
    // and the copies a plan is pointed at (recipes/copy.ts).
    {
      name: RECIPE_COPY_INDEX,
      table: RECIPES_TABLE,
      columns: `${OWNER_COLUMN}, copied_from_uid`,
      unique: true,
      where: 'deleted_at IS NULL AND copied_from_uid IS NOT NULL',
    },
    // A shared recipe is found by the hash of its link's token (recipes/share.ts).
    {
      name: RECIPE_SHARE_INDEX,
      table: RECIPES_TABLE,
      columns: 'share_token_hash',
      unique: true,
      where: 'share_token_hash IS NOT NULL',
    },
    // A shared list is found by the hash of its link's token (shopping/share.ts).
    {
      name: SHOPPING_LIST_SHARE_INDEX,
      table: SHOPPING_LISTS_TABLE,
      columns: 'share_token_hash',
      unique: true,
      where: 'share_token_hash IS NOT NULL',
    },
    // A user joins a shared list once…
    {
      name: SHOPPING_LIST_MEMBER_INDEX,
      table: SHOPPING_LIST_MEMBERS_TABLE,
      columns: 'list_id, user_id',
      unique: true,
    },
    // …and GET /shared-lists looks the lists of a user up.
    {
      name: 'shopping_list_members_user_idx',
      table: SHOPPING_LIST_MEMBERS_TABLE,
      columns: 'user_id',
    },
    // A plan has one live shopping list.
    {
      name: SHOPPING_LIST_PLAN_INDEX,
      table: SHOPPING_LISTS_TABLE,
      columns: 'plan_id',
      unique: true,
      where: 'deleted_at IS NULL',
    },
    // Products of a list, in the order they are shown.
    {
      name: 'shopping_list_items_list_sort_idx',
      table: SHOPPING_LIST_ITEMS_TABLE,
      columns: 'list_id, sort_order',
    },
  ];
}

const CHECKS: CheckDefinition[] = [
  {
    name: 'components_recipe_ingredients_quantity_ck',
    table: RECIPE_INGREDIENTS_TABLE,
    expression: 'quantity_num > 0 AND quantity_den > 0',
  },
  // Last line of defence behind planDataSchema: a plan never runs backwards
  // nor longer than 31 days.
  {
    name: 'pantry_plans_dates_ck',
    table: PANTRY_PLANS_TABLE,
    expression: 'end_date >= start_date AND end_date <= start_date + 30',
  },
  // Position of a slot among those of its day and meal type
  // (PLAN_LIMITS.maxRepeatsPerDay). A null passes, like the origin check
  // below: a previous release still inserts slots without the column during
  // a rolling deploy, and they read as 0.
  {
    name: 'components_plan_meals_seq_ck',
    table: PLAN_MEALS_TABLE,
    expression: 'seq >= 0 AND seq <= 4',
  },
  {
    name: 'shopping_list_items_quantity_ck',
    table: SHOPPING_LIST_ITEMS_TABLE,
    expression: 'quantity_num > 0 AND quantity_den > 0',
  },
  // Two origins, and a product added by hand carries no recipe origin. A null
  // passes on purpose: during a rolling deploy the previous release still
  // inserts products without the column, and they are filled at next start
  // (backfillShoppingItems) and read as `recipes` meanwhile.
  {
    name: 'shopping_list_items_origin_ck',
    table: SHOPPING_LIST_ITEMS_TABLE,
    expression: "origin IN ('recipes', 'manual') AND (origin <> 'manual' OR sources = '[]'::jsonb)",
  },
];

/**
 * Gives a value to the columns that shopping list products gained after
 * databases with data were deployed (docs/DATABASE.md §5): Strapi adds them
 * empty and sets no column default. Every product written before then came
 * from the recipes and was not excluded. Runs before the CHECK constraints
 * are added; after the first start it matches no row.
 */
async function backfillShoppingItems(strapi: Core.Strapi, trx: SqlExecutor): Promise<void> {
  const result = await trx.raw(
    `UPDATE ${SHOPPING_LIST_ITEMS_TABLE}
        SET origin = COALESCE(origin, 'recipes'), excluded = COALESCE(excluded, false)
      WHERE origin IS NULL OR excluded IS NULL`,
  );
  // pg reports the rows an UPDATE touched in rowCount.
  const filled = Number((result as { rowCount?: number | null }).rowCount ?? 0);
  if (filled > 0) {
    strapi.log.info(`Shopping list products: filled origin and excluded on ${filled} rows`);
  }
}

/**
 * Gives `seq` to the plan slots stored before the column existed (Strapi adds
 * it empty): each was the only slot of its day and meal type, so 0. After the
 * first start it matches no row.
 */
async function backfillPlanMeals(strapi: Core.Strapi, trx: SqlExecutor): Promise<void> {
  const result = await trx.raw(`UPDATE ${PLAN_MEALS_TABLE} SET seq = 0 WHERE seq IS NULL`);
  const filled = Number((result as { rowCount?: number | null }).rowCount ?? 0);
  if (filled > 0) strapi.log.info(`Plan meals: filled seq on ${filled} rows`);
}

/**
 * Installs a PostgreSQL extension if the database role may do so. A role
 * without that right only loses the indexes that depend on it (the queries
 * still work, unindexed), so this warns instead of stopping the server.
 */
async function ensureExtension(
  strapi: Core.Strapi,
  trx: SqlExecutor,
  extension: string,
): Promise<boolean> {
  const installed = await trx.raw('SELECT 1 FROM pg_extension WHERE extname = ?', [extension]);
  if (installed.rows.length > 0) return true;
  try {
    // A failed statement aborts the transaction unless it runs in a savepoint.
    await trx.raw('SAVEPOINT ensure_extension');
    await trx.raw(`CREATE EXTENSION IF NOT EXISTS ${extension}`);
    await trx.raw('RELEASE SAVEPOINT ensure_extension');
    return true;
  } catch (error) {
    await trx.raw('ROLLBACK TO SAVEPOINT ensure_extension');
    strapi.log.warn(
      `PostgreSQL extension "${extension}" is not installed and could not be created; ` +
        `the indexes that need it are skipped (${error instanceof Error ? error.message : String(error)})`,
    );
    return false;
  }
}

/**
 * Creates the indexes and constraints the content type schemas cannot
 * express. It runs at bootstrap instead of database/migrations because Strapi
 * runs migrations BEFORE it creates the tables, so on an empty database a
 * migration has nothing to index. Strapi's schema sync only drops indexes it
 * created itself and never touches CHECK constraints, so these survive
 * restarts; every statement is a no-op after the first start.
 */
export async function ensureIndexes(strapi: Core.Strapi): Promise<void> {
  assertRecipeLayout(strapi);
  assertPlanLayout(strapi);
  assertShoppingLayout(strapi);
  assertPurgeLayout(strapi);

  await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [BOOTSTRAP_LOCK_KEY]);

    const available = new Map<string, boolean>();
    for (const index of definitions(strapi)) {
      if (index.extension) {
        if (!available.has(index.extension)) {
          available.set(index.extension, await ensureExtension(strapi, trx, index.extension));
        }
        if (!available.get(index.extension)) continue;
      }
      const unique = index.unique ? 'UNIQUE ' : '';
      const using = index.using ? ` USING ${index.using}` : '';
      const where = index.where ? ` WHERE ${index.where}` : '';
      // Identifiers come from the constants above, never from user input.
      await trx.raw(
        `CREATE ${unique}INDEX IF NOT EXISTS ${index.name} ON ${index.table}${using} (${index.columns})${where}`,
      );
    }

    await backfillShoppingItems(strapi, trx);
    await backfillPlanMeals(strapi, trx);

    for (const check of CHECKS) {
      // PostgreSQL has no ADD CONSTRAINT IF NOT EXISTS.
      const existing = await trx.raw(
        'SELECT 1 FROM pg_constraint WHERE conname = ? AND conrelid = to_regclass(?)',
        [check.name, check.table],
      );
      if (existing.rows.length === 0) {
        await trx.raw(
          `ALTER TABLE ${check.table} ADD CONSTRAINT ${check.name} CHECK (${check.expression})`,
        );
      }
    }
  });
}
