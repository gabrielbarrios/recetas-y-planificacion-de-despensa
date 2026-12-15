import { createHash, randomUUID } from 'node:crypto';
import { SAVED_RECIPES_TABLE } from '../catalog/models';
import { PANTRY_PLANS_TABLE, PLAN_COMPONENTS_TABLE, PLAN_MEALS_TABLE } from '../plans/models';
import { SHOPPING_LIST_ITEMS_TABLE } from '../shopping/models';
import {
  lockSyncState,
  nextChangeSeq,
  reserveChangeSeqs,
  type SqlExecutor,
} from '../sync/sync-state';
import { OWNER_COLUMN } from '../sync/tables';
import { recipeEntity } from '../sync/entities/recipe';
import { findByUid } from '../sync/synced-resource';
import { discardUpload } from './image';
import { findLiveCopy, isCopyableBy, isUniqueViolation, loadSourceRecipe, writeCopy } from './copy';
import type { ImageFile, RecipeRow } from './serialize';

/**
 * Conversion of saved links into copies (docs/DATABASE.md §6, "Recetas
 * guardadas → copias"). Before copies existed, saving a public recipe of
 * somebody else made a `saved-recipe` link to it. At every start, each live
 * link is replaced by a copy of the recipe for its user, the same copy
 * POST /recipes/:uid/copies makes (recipes/copy.ts):
 *
 * - The recipe is still public and alive: the copy is written (or the user's
 *   live copy of it reused), the user's live plans that use the original are
 *   pointed at the copy, and so are the origins of the products of their
 *   live shopping lists. Then the link is soft-deleted.
 * - The recipe is no longer available (private, deleted, its user removed):
 *   the link is soft-deleted. Plans keep the uid and name they had.
 *
 * Every row written takes the user's lock, a new version and a changeSeq of
 * that user, so their devices get the copy, the plans, the products and the
 * deletion of the link through the change feed.
 *
 * Idempotent and safe with several processes: each link is converted in its
 * own transaction under its user's lock, after reading it again; a link that
 * is no longer live is skipped. The copy's uid is derived from the link's
 * uid (UUID v5), so a conversion that ran halfway and is run again finds its
 * copy instead of writing a second one. Links that clients older than copies
 * still create meanwhile keep working (plans, `isSaved`) and are converted at
 * the next start.
 */

/** Arbitrary constant (see BOOTSTRAP_LOCK_KEY): saves duplicate work across processes. */
export const SAVED_RECIPES_MIGRATION_LOCK_KEY = 4_471_003;

/** Namespace of the uids of copies made from links (UUID v5, RFC 9562). */
const COPY_UID_NAMESPACE = '0b6c1f3e-8d0f-4c55-9a51-6f2f4f7e1d2a';

/** UUID v5 of `name` in `namespace`. */
export function uuidV5(name: string, namespace: string = COPY_UID_NAMESPACE): string {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replace(/-/g, ''), 'hex'))
    .update(name, 'utf8')
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** uid of the copy that replaces a saved link, the same on every run. */
export const copyUidForLink = (linkUid: string): string => uuidV5(`saved-recipe:${linkUid}`);

/** Idempotency key of the conversion of a link: stored as `lastOpId` of what it writes. */
const opIdForLink = (linkUid: string): string => uuidV5(`saved-recipe-op:${linkUid}`);

export interface SavedRecipesMigrationResult {
  /** Another process was converting at the same time; this one did nothing. */
  skipped: boolean;
  /** Links converted into a new copy. */
  copied: number;
  /** Links whose user already had a live copy of the recipe. */
  reused: number;
  /** Links removed because their recipe is no longer available. */
  removed: number;
  /** Plans pointed at a copy. */
  plans: number;
  /** Shopping list products whose origins were pointed at a copy. */
  items: number;
  failed: number;
  /** False when the time budget ran out with links still to convert. */
  done: boolean;
}

interface LinkRow {
  id: number;
  uid: string;
  version: number;
  deletedAt: string | Date | null;
  owner?: { id: number } | null;
  recipe?: { id: number; uid: string } | null;
}

interface LinkOutcome {
  kind: 'copied' | 'reused' | 'removed' | 'skipped';
  plans: number;
  items: number;
}

/**
 * Points the user's live plans that use `fromUid` at the copy. The name each
 * slot shows is kept: it is the name it had when it was planned.
 */
async function repointPlans(
  trx: SqlExecutor,
  ownerId: number,
  opId: string,
  fromUid: string,
  copy: { id: number; uid: string },
): Promise<number> {
  const plans = await trx.raw(
    `SELECT DISTINCT p.id FROM ${PANTRY_PLANS_TABLE} p
       JOIN ${PLAN_COMPONENTS_TABLE} c ON c.entity_id = p.id AND c.field = 'meals'
       JOIN ${PLAN_MEALS_TABLE} m ON m.id = c.cmp_id
      WHERE p.${OWNER_COLUMN} = ? AND p.deleted_at IS NULL AND m.recipe_uid = ?
      ORDER BY p.id`,
    [ownerId, fromUid],
  );
  const planIds = plans.rows.map((row) => Number(row.id));
  if (planIds.length === 0) return 0;

  await trx.raw(
    `UPDATE ${PLAN_MEALS_TABLE} m SET recipe_id = ?, recipe_uid = ?
       FROM ${PLAN_COMPONENTS_TABLE} c
      WHERE c.cmp_id = m.id AND c.field = 'meals' AND c.entity_id = ANY(?) AND m.recipe_uid = ?`,
    [copy.id, copy.uid, planIds, fromUid],
  );
  const now = new Date();
  for (const planId of planIds) {
    const changeSeq = await nextChangeSeq(trx, ownerId);
    await trx.raw(
      `UPDATE ${PANTRY_PLANS_TABLE}
          SET version = version + 1, change_seq = ?, last_op_id = ?, updated_at = ?
        WHERE id = ?`,
      [changeSeq, opId, now, planId],
    );
  }
  return planIds.length;
}

/**
 * Points the origins of the user's live shopping list products at the copy,
 * so a list stays consistent with the plan it was generated from.
 */
async function repointListItems(
  trx: SqlExecutor,
  ownerId: number,
  opId: string,
  fromUid: string,
  toUid: string,
): Promise<number> {
  const items = await trx.raw(
    `SELECT id FROM ${SHOPPING_LIST_ITEMS_TABLE}
      WHERE ${OWNER_COLUMN} = ? AND deleted_at IS NULL AND sources @> ?::jsonb
      ORDER BY id`,
    [ownerId, JSON.stringify([{ recipeUid: fromUid }])],
  );
  const ids = items.rows.map((row) => Number(row.id));
  if (ids.length === 0) return 0;

  const firstSeq = await reserveChangeSeqs(trx, ownerId, ids.length);
  const now = new Date();
  await trx.raw(
    `UPDATE ${SHOPPING_LIST_ITEMS_TABLE} AS t
        SET sources = (
              SELECT jsonb_agg(
                       CASE WHEN e.source->>'recipeUid' = ?
                            THEN jsonb_set(e.source, '{recipeUid}', to_jsonb(?::text))
                            ELSE e.source END
                       ORDER BY e.position)
                FROM jsonb_array_elements(t.sources) WITH ORDINALITY AS e(source, position)),
            version = t.version + 1, change_seq = ?::bigint + v.position,
            last_op_id = ?, updated_at = ?
       FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS position
               FROM ${SHOPPING_LIST_ITEMS_TABLE} WHERE id = ANY(?)) AS v
      WHERE t.id = v.id`,
    [fromUid, toUid, firstSeq, opId, now, ids],
  );
  return ids.length;
}

async function softDeleteLink(
  trx: SqlExecutor,
  ownerId: number,
  opId: string,
  link: LinkRow,
): Promise<void> {
  const changeSeq = await nextChangeSeq(trx, ownerId);
  const now = new Date();
  await trx.raw(
    `UPDATE ${SAVED_RECIPES_TABLE}
        SET deleted_at = ?, updated_at = ?, version = version + 1, change_seq = ?, last_op_id = ?
      WHERE id = ?`,
    [now, now, changeSeq, opId, link.id],
  );
}

/** Converts one link, in its own transaction. */
async function convertLink(linkId: number): Promise<LinkOutcome> {
  const files: { uploaded: ImageFile | null } = { uploaded: null };
  // The owner is read outside the lock only to know which lock to take.
  const head: LinkRow | null = await strapi.db.query('api::saved-recipe.saved-recipe').findOne({
    where: { id: linkId },
    populate: { owner: { select: ['id'] } },
  });
  const ownerId = head?.owner?.id;
  if (!head || head.deletedAt || typeof ownerId !== 'number') {
    return { kind: 'skipped', plans: 0, items: 0 };
  }

  try {
    return await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
      await lockSyncState(trx, ownerId);

      // Read again under the lock: another process may have converted it.
      const link: LinkRow | null = await strapi.db.query('api::saved-recipe.saved-recipe').findOne({
        where: { id: linkId },
        populate: { owner: { select: ['id'] }, recipe: { select: ['id', 'uid'] } },
      });
      if (!link || link.deletedAt || link.owner?.id !== ownerId) {
        return { kind: 'skipped' as const, plans: 0, items: 0 };
      }
      const opId = opIdForLink(link.uid);

      const source = link.recipe ? await loadSourceRecipe(link.recipe.uid) : null;
      if (!source || !isCopyableBy(source, ownerId)) {
        await softDeleteLink(trx, ownerId, opId, link);
        return { kind: 'removed' as const, plans: 0, items: 0 };
      }

      let kind: 'copied' | 'reused' = 'reused';
      const copyUid = copyUidForLink(link.uid);
      let copy: { id: number; uid: string } | null = await findLiveCopy(ownerId, source.uid);
      if (!copy) {
        const taken = await findByUid(recipeEntity, copyUid);
        // Its uid is taken (the user deleted the copy a previous run made):
        // the new copy gets a fresh uid.
        const uid = taken ? randomUUID() : copyUid;
        const row: RecipeRow = await writeCopy({ trx, ownerId, opId, uid, source, files });
        copy = row;
        kind = 'copied';
      }

      const plans = await repointPlans(trx, ownerId, opId, source.uid, copy);
      const items = await repointListItems(trx, ownerId, opId, source.uid, copy.uid);
      await softDeleteLink(trx, ownerId, opId, link);
      return { kind, plans, items };
    });
  } catch (error) {
    if (files.uploaded) await discardUpload(files.uploaded);
    throw error;
  }
}

const BATCH_SIZE = 100;

export interface SavedRecipesMigrationOptions {
  /** Stop starting new links after this many milliseconds (the rest waits for the next run). */
  budgetMs?: number;
}

/**
 * Converts every live saved link into a copy. Run at start (src/index.ts)
 * and by `pnpm --filter @despensa/backend run migrate:saved-recipes`.
 * A failing link is logged and left for the next run; it never stops the
 * others nor the server.
 */
export async function migrateSavedRecipes(
  options: SavedRecipesMigrationOptions = {},
): Promise<SavedRecipesMigrationResult> {
  const result: SavedRecipesMigrationResult = {
    skipped: false,
    copied: 0,
    reused: 0,
    removed: 0,
    plans: 0,
    items: 0,
    failed: 0,
    done: true,
  };
  const startedAt = Date.now();
  const connection = strapi.db.connection;

  // Held until the end by a transaction that does nothing else. It only saves
  // work: two runs at once stay correct thanks to each user's lock.
  const lock = await connection.transaction();
  try {
    const taken = await lock.raw('SELECT pg_try_advisory_xact_lock(?) AS locked', [
      SAVED_RECIPES_MIGRATION_LOCK_KEY,
    ]);
    if (taken.rows[0]?.locked !== true) return { ...result, skipped: true, done: false };

    let afterId = 0;
    for (;;) {
      const batch = await connection.raw(
        `SELECT id FROM ${SAVED_RECIPES_TABLE}
          WHERE deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        [afterId, BATCH_SIZE],
      );
      const ids: number[] = batch.rows.map((row: { id: unknown }) => Number(row.id));
      if (ids.length === 0) break;

      for (const id of ids) {
        afterId = id;
        if (options.budgetMs !== undefined && Date.now() - startedAt > options.budgetMs) {
          result.done = false;
          return result;
        }
        try {
          let outcome: LinkOutcome;
          try {
            outcome = await convertLink(id);
          } catch (error) {
            // A concurrent process won the copy's uid: once more finds it.
            if (!isUniqueViolation(error)) throw error;
            outcome = await convertLink(id);
          }
          if (outcome.kind !== 'skipped') result[outcome.kind] += 1;
          result.plans += outcome.plans;
          result.items += outcome.items;
        } catch (error) {
          result.failed += 1;
          strapi.log.error(`Conversion of saved recipe link ${id} into a copy failed`);
          strapi.log.error(error);
        }
      }
    }
  } finally {
    await lock.rollback();
  }

  const total = result.copied + result.reused + result.removed;
  if (total > 0 || result.failed > 0) {
    strapi.log.info(
      `Saved recipes converted into copies: ${result.copied} copied, ${result.reused} reused, ` +
        `${result.removed} removed, ${result.plans} plans and ${result.items} products repointed, ` +
        `${result.failed} failed`,
    );
  }
  return result;
}
