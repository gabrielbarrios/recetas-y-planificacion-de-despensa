import type { Core } from '@strapi/strapi';
import type { EntityName } from '@despensa/shared';
import {
  INGREDIENTS_TABLE,
  RECIPES_TABLE,
  RECIPE_COMPONENTS_TABLE,
  RECIPE_INGREDIENTS_TABLE,
  RECIPE_STEPS_TABLE,
  RECIPE_UID,
  SAVED_RECIPES_TABLE,
  UNITS_TABLE,
} from '../catalog/models';
import { PANTRY_PLANS_TABLE, PLAN_COMPONENTS_TABLE, PLAN_MEALS_TABLE } from '../plans/models';
import { SHOPPING_LIST_ITEMS_TABLE, SHOPPING_LISTS_TABLE } from '../shopping/models';
import { syncedEntities } from './entities';
import { lockSyncState, raisePurgedSeq, type SqlExecutor } from './sync-state';
import { OWNER_COLUMN } from './tables';

/**
 * Scheduled purge of soft-deleted records (docs/DATABASE.md §6).
 *
 * A deleted record stays in its table so the change feed can tell every
 * device about the deletion. After the retention period it is removed for
 * good, and the user's purge horizon (`sync_states.purged_seq`) is raised to
 * its changeSeq in the same transaction: a device whose cursor is older than
 * that gets 410 CURSOR_EXPIRED and downloads everything again, instead of a
 * page that silently lacks the deletion (sync/changes.ts).
 */

const STORES_TABLE = 'stores';
const UPLOAD_FILE_UID = 'plugin::upload.file';
/** Polymorphic link of an uploaded file to the record that uses it. */
const FILE_LINKS_TABLE = 'files_related_mph';

/** Arbitrary constant (see BOOTSTRAP_LOCK_KEY): one purge run at a time across processes. */
export const PURGE_LOCK_KEY = 4_471_002;

/** What a batch leaves to do once its transaction is committed. */
interface AfterCommit {
  fileIds: number[];
}

interface PurgeRule {
  table: string;
  /**
   * Extra condition on the candidate row (alias `t`): a deleted record that
   * something still points at waits for a later run instead of leaving a
   * dangling reference (the foreign keys Strapi creates are ON DELETE SET NULL).
   */
  guard?: string;
  /** Removes the rows that hang from the records about to be deleted. */
  detach?(trx: SqlExecutor, ids: number[], after: AfterCommit): Promise<void>;
}

const noReference = (table: string, column: string): string =>
  `NOT EXISTS (SELECT 1 FROM ${table} ref WHERE ref.${column} = t.id)`;

/** Component rows of a repeatable component, then their links. */
async function deleteComponents(
  trx: SqlExecutor,
  linkTable: string,
  componentTables: Record<string, string>,
  ids: number[],
): Promise<void> {
  for (const [field, table] of Object.entries(componentTables)) {
    await trx.raw(
      `DELETE FROM ${table} WHERE id IN (
         SELECT cmp_id FROM ${linkTable} WHERE entity_id = ANY(?::int[]) AND field = ?)`,
      [ids, field],
    );
  }
  await trx.raw(`DELETE FROM ${linkTable} WHERE entity_id = ANY(?::int[])`, [ids]);
}

/**
 * How each synced entity is purged. Keyed by entity name so that a new
 * entity does not compile, and does not start (`assertPurgeLayout`), until
 * it says how it is purged.
 */
const RULES: Record<EntityName, PurgeRule> = {
  'shopping-list-item': { table: SHOPPING_LIST_ITEMS_TABLE },

  // A list goes after its products, and a plan after its list.
  'shopping-list': {
    table: SHOPPING_LISTS_TABLE,
    guard: noReference(SHOPPING_LIST_ITEMS_TABLE, 'list_id'),
  },

  'pantry-plan': {
    table: PANTRY_PLANS_TABLE,
    guard: noReference(SHOPPING_LISTS_TABLE, 'plan_id'),
    // The link to the meal types goes with the plan (ON DELETE CASCADE).
    detach: (trx, ids) =>
      deleteComponents(trx, PLAN_COMPONENTS_TABLE, { meals: PLAN_MEALS_TABLE }, ids),
  },

  'saved-recipe': { table: SAVED_RECIPES_TABLE },

  recipe: {
    table: RECIPES_TABLE,
    // Somebody's saved link, deleted or not, is serialized with the uid of
    // its recipe: the recipe stays until no link points at it. Plans keep
    // copies of the uid and the name, so they do not hold a recipe back.
    guard: noReference(SAVED_RECIPES_TABLE, 'recipe_id'),
    async detach(trx, ids, after) {
      await deleteComponents(
        trx,
        RECIPE_COMPONENTS_TABLE,
        { ingredients: RECIPE_INGREDIENTS_TABLE, steps: RECIPE_STEPS_TABLE },
        ids,
      );
      const links = await trx.raw(
        `DELETE FROM ${FILE_LINKS_TABLE}
          WHERE related_type = ? AND related_id = ANY(?::int[]) RETURNING file_id`,
        [RECIPE_UID, ids],
      );
      after.fileIds.push(...links.rows.map((row) => Number(row.file_id)));
    },
  },

  // A custom entry goes after the deleted recipes whose lines still use it
  // (it cannot be deleted while a live recipe does). Global rows have no
  // owner and are never candidates.
  ingredient: {
    table: INGREDIENTS_TABLE,
    guard: `t.scope = 'custom' AND ${noReference(RECIPE_INGREDIENTS_TABLE, 'ingredient_id')}`,
  },
  unit: {
    table: UNITS_TABLE,
    guard: `t.scope = 'custom' AND ${noReference(RECIPE_INGREDIENTS_TABLE, 'unit_id')}`,
  },

  // A recipe line that points at a deleted store already reads as "no
  // store" (recipes/serialize.ts), so the store does not wait for anything.
  store: { table: STORES_TABLE },
};

/** Children before parents; see the guards above. */
const ORDER: readonly EntityName[] = [
  'shopping-list-item',
  'shopping-list',
  'pantry-plan',
  'saved-recipe',
  'recipe',
  'ingredient',
  'unit',
  'store',
];

/**
 * Fails at start if the purge no longer matches the registry of synced
 * entities or the tables Strapi generates, instead of leaving an entity
 * unpurged or failing at three in the morning.
 */
export function assertPurgeLayout(app: Core.Strapi): void {
  for (const entity of syncedEntities) {
    const rule = RULES[entity.entity] as PurgeRule | undefined;
    const table = app.db.metadata.get(entity.contentType).tableName;
    if (!rule || !ORDER.includes(entity.entity)) {
      throw new Error(`Synced entity "${entity.entity}" has no purge rule (sync/purge.ts)`);
    }
    if (rule.table !== table) {
      throw new Error(
        `Purge layout changed: "${entity.entity}" lives in "${table}", expected "${rule.table}"`,
      );
    }
  }
  const related = (
    app.db.metadata.get(UPLOAD_FILE_UID).attributes as Record<
      string,
      { joinTable?: { name?: string } }
    >
  ).related?.joinTable?.name;
  if (related !== FILE_LINKS_TABLE) {
    throw new Error(
      `Purge layout changed: file links live in "${String(related)}", expected "${FILE_LINKS_TABLE}"`,
    );
  }
}

export interface PurgeConfig {
  enabled: boolean;
  /** Days a deleted record is kept before it is removed for good. */
  retentionDays: number;
  /** Cron rule of the scheduled run. */
  cron: string;
  /** Most records deleted in one transaction. */
  batchSize: number;
}

export interface PurgeOptions {
  /** Defaults to the current time. */
  now?: Date;
  retentionDays?: number;
  batchSize?: number;
}

export interface PurgeResult {
  /** True when another run held the lock and this one did nothing. */
  skipped: boolean;
  /** Records deleted before this instant were purged. */
  cutoff: string;
  /** Users that had something purged. */
  users: number;
  /** Users whose purge failed; they are tried again on the next run. */
  failedUsers: number;
  purged: Record<EntityName, number>;
  /** Recipe images removed from the storage. */
  files: number;
}

interface KnexTransaction extends SqlExecutor {
  commit(): Promise<unknown>;
  rollback(): Promise<unknown>;
}

interface KnexConnection {
  transaction(): Promise<KnexTransaction>;
  transaction<T>(work: (trx: KnexTransaction) => Promise<T>): Promise<T>;
}

// Plain Knex transactions, not strapi.db.transaction: Strapi's are tracked per
// async context, so the batches would all join the transaction that holds the
// run lock and become one.
const connection = (): KnexConnection => strapi.db.connection as unknown as KnexConnection;

/** Users with at least one deleted record older than the cutoff. */
async function findOwners(cutoff: Date): Promise<number[]> {
  const tables = [...new Set(ORDER.map((entity) => RULES[entity].table))];
  const result: { rows: Record<string, unknown>[] } = await strapi.db.connection.raw(
    tables
      .map(
        (table) =>
          `SELECT ${OWNER_COLUMN} FROM ${table}
            WHERE deleted_at IS NOT NULL AND deleted_at < ? AND ${OWNER_COLUMN} IS NOT NULL`,
      )
      .join(' UNION ') + ' ORDER BY 1',
    tables.map(() => cutoff),
  );
  return result.rows.map((row) => Number(row[OWNER_COLUMN]));
}

interface BatchResult {
  purged: Partial<Record<EntityName, number>>;
  total: number;
  fileIds: number[];
}

/**
 * One transaction: at most `batchSize` expired records of one user, and the
 * user's purge horizon. It holds the user's sync lock, like every synced
 * write, so it never interleaves with a write or with another purge of the
 * same user.
 */
function purgeBatch(ownerId: number, cutoff: Date, batchSize: number): Promise<BatchResult> {
  return connection().transaction(async (trx) => {
    await lockSyncState(trx, ownerId);

    const batch: BatchResult = { purged: {}, total: 0, fileIds: [] };
    let horizon = 0;

    for (const entity of ORDER) {
      const remaining = batchSize - batch.total;
      if (remaining <= 0) break;

      const rule = RULES[entity];
      const candidates = await trx.raw(
        `SELECT t.id, t.change_seq FROM ${rule.table} t
          WHERE t.${OWNER_COLUMN} = ? AND t.deleted_at IS NOT NULL AND t.deleted_at < ?
            ${rule.guard ? `AND ${rule.guard}` : ''}
          ORDER BY t.id LIMIT ?`,
        [ownerId, cutoff, remaining],
      );
      if (candidates.rows.length === 0) continue;

      const ids = candidates.rows.map((row) => Number(row.id));
      await rule.detach?.(trx, ids, batch);
      await trx.raw(`DELETE FROM ${rule.table} WHERE id = ANY(?::int[])`, [ids]);

      batch.purged[entity] = ids.length;
      batch.total += ids.length;
      horizon = Math.max(horizon, ...candidates.rows.map((row) => Number(row.change_seq)));
    }

    if (batch.total > 0) await raisePurgedSeq(trx, ownerId, horizon);
    return batch;
  });
}

/** Removes the stored image of a purged recipe, with its reduced copies. */
async function removeFile(id: number): Promise<boolean> {
  try {
    const file: unknown = await strapi.db.query(UPLOAD_FILE_UID).findOne({ where: { id } });
    if (!file) return false;
    const upload = strapi.plugin('upload').service('upload') as {
      remove(file: unknown): Promise<unknown>;
    };
    await upload.remove(file);
    return true;
  } catch (error) {
    // The recipe is gone either way; a leftover file is not worth failing for.
    strapi.log.error(`Could not remove the image ${id} of a purged recipe`);
    strapi.log.error(error);
    return false;
  }
}

const emptyCounts = (): Record<EntityName, number> =>
  Object.fromEntries(ORDER.map((entity) => [entity, 0])) as Record<EntityName, number>;

/**
 * Removes for good every deleted record older than the retention period.
 * Live records, recent deletions and records without an owner are never
 * touched. Running it again, or twice at once, changes nothing more.
 */
export async function purgeDeleted(options: PurgeOptions = {}): Promise<PurgeResult> {
  const config = strapi.config.get('despensa.purge') as PurgeConfig;
  const retentionDays = options.retentionDays ?? config.retentionDays;
  const batchSize = options.batchSize ?? config.batchSize;
  if (!Number.isFinite(retentionDays) || retentionDays < 1) {
    throw new Error(`Purge retention must be at least 1 day, got ${retentionDays}`);
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error(`Purge batch size must be a positive integer, got ${batchSize}`);
  }

  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const result: PurgeResult = {
    skipped: false,
    cutoff: cutoff.toISOString(),
    users: 0,
    failedUsers: 0,
    purged: emptyCounts(),
    files: 0,
  };

  // Held until the end of the run by a transaction that does nothing else.
  // It only saves work: two runs at once would still be correct, because
  // every batch takes the user's row lock.
  const lock = await connection().transaction();
  try {
    const taken = await lock.raw('SELECT pg_try_advisory_xact_lock(?) AS locked', [PURGE_LOCK_KEY]);
    if (taken.rows[0]?.locked !== true) return { ...result, skipped: true };

    for (const ownerId of await findOwners(cutoff)) {
      try {
        let purgedSomething = false;
        for (;;) {
          const batch = await purgeBatch(ownerId, cutoff, batchSize);
          if (batch.total === 0) break;
          purgedSomething = true;
          for (const [entity, count] of Object.entries(batch.purged)) {
            result.purged[entity as EntityName] += count;
          }
          // Only once the batch is committed: a rollback must not leave a
          // recipe pointing at a file that is gone.
          for (const fileId of batch.fileIds) {
            if (await removeFile(fileId)) result.files += 1;
          }
        }
        if (purgedSomething) result.users += 1;
      } catch (error) {
        // One user must not stop the purge of everybody else.
        result.failedUsers += 1;
        strapi.log.error(`Purge of deleted records failed for user ${ownerId}`);
        strapi.log.error(error);
      }
    }
  } finally {
    await lock.rollback();
  }

  const total = Object.values(result.purged).reduce((sum, count) => sum + count, 0);
  if (total > 0 || result.failedUsers > 0) {
    strapi.log.info(
      `Purge of deleted records: ${total} records of ${result.users} users, ` +
        `${result.files} files, ${result.failedUsers} users failed`,
    );
  }
  return result;
}
