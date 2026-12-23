import { randomUUID } from 'node:crypto';
import { isShareToken } from '@despensa/shared';
import type { Recipe, SharedRecipe } from '@despensa/types';
import { RECIPE_UID } from '../catalog/models';
import { recipeEntity } from '../sync/entities/recipe';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { findByUid } from '../sync/synced-resource';
import { notFound } from '../utils/api-error';
import { hashShareToken, newShareToken, sameToken } from '../utils/share-token';
import { copyRecipe, findLiveCopy, loadSourceRecipe, type CopyResult } from './copy';
import { RECIPE_POPULATE, serializeRecipe, shareOf, type RecipeRow } from './serialize';

/**
 * Recipes shared by link (docs/API_SPECIFICATION.md §6, "Receta compartida").
 *
 * - The owner creates the link for any recipe of theirs, private ones
 *   included, and revokes it. The token (utils/share-token.ts) is kept in the
 *   recipe row because the owner's devices get it through the change feed as
 *   `share`; nobody else ever receives it.
 * - Whoever has the link may read the recipe, without an account, as any
 *   other user reads a public recipe (no stores, no `share`). Saving a copy
 *   needs a session and follows the rules of every copy (./copy.ts).
 * - Revoking the link, or deleting the recipe, makes it stop working at once;
 *   a bad, revoked or dead link all answer the same 404.
 * - Creating and revoking take the owner's lock and a changeSeq of the owner.
 */

/** Unique partial index on recipes.share_token_hash (bootstrap/indexes.ts). */
export const RECIPE_SHARE_INDEX = 'recipes_share_token_hash_uq';

/** The caller's live recipe, or 404 (missing, deleted and somebody else's look the same). */
async function ownLiveRecipe(ownerId: number, uid: string): Promise<RecipeRow> {
  const row = (await findByUid(recipeEntity, uid)) as RecipeRow | null;
  if (!row || row.owner?.id !== ownerId || row.deletedAt) throw notFound();
  return row;
}

export interface RecipeShareInput {
  ownerId: number;
  uid: string;
  /** Idempotency-Key, when the client sent one. */
  opId: string | null;
}

type RecipeShare = NonNullable<Recipe['share']>;

/**
 * PUT /recipes/:uid/share: creates the link, or answers the one the recipe
 * already has (without writing). Creating it is a new version of the
 * recipe, so the owner's other devices get `share` through the feed.
 */
export async function shareRecipe(
  input: RecipeShareInput,
): Promise<{ created: boolean; share: RecipeShare }> {
  const { ownerId, uid, opId } = input;
  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    const row = await ownLiveRecipe(ownerId, uid);
    const current = shareOf(row);
    if (current) return { created: false, share: current };

    const token = newShareToken();
    const changeSeq = await nextChangeSeq(trx, ownerId);
    const updated: RecipeRow = await strapi.db.query(RECIPE_UID).update({
      where: { id: row.id },
      data: {
        shareToken: token,
        shareTokenHash: hashShareToken(token),
        sharedAt: new Date(),
        version: row.version + 1,
        changeSeq,
        lastOpId: opId ?? randomUUID(),
      },
    });
    const share = shareOf(updated);
    if (!share) throw new Error(`Recipe ${uid} lost its share inside its own write`);
    return { created: true, share };
  });
}

/** DELETE /recipes/:uid/share: the link stops working at once. A recipe not shared is left as it is. */
export async function unshareRecipe(input: RecipeShareInput): Promise<void> {
  const { ownerId, uid, opId } = input;
  await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);
    const row = await ownLiveRecipe(ownerId, uid);
    if (!row.shareToken) return;

    const changeSeq = await nextChangeSeq(trx, ownerId);
    await strapi.db.query(RECIPE_UID).update({
      where: { id: row.id },
      data: {
        shareToken: null,
        shareTokenHash: null,
        sharedAt: null,
        version: row.version + 1,
        changeSeq,
        lastOpId: opId ?? randomUUID(),
      },
    });
  });
}

/**
 * The live, shared recipe a token opens, of an owner who still exists, or
 * null. A malformed, unknown or revoked token and the token of a deleted
 * recipe all give null.
 */
async function findByToken(token: string): Promise<RecipeRow | null> {
  if (!isShareToken(token)) return null;
  const row: RecipeRow | null = await strapi.db.query(RECIPE_UID).findOne({
    where: { shareTokenHash: hashShareToken(token) },
    populate: RECIPE_POPULATE,
  });
  if (!row || row.deletedAt || !row.shareToken || !sameToken(row.shareToken, token)) return null;
  if (typeof row.owner?.id !== 'number') return null;
  return row;
}

/**
 * GET /shared-recipes/:token, with or without a session (`userId` null).
 * The recipe comes as any other user sees it: no stores and no `share`, even
 * for its owner; `isOwner` (also inside `recipe`) and `copyUid` tell the
 * signed-in caller apart.
 */
export async function readSharedRecipe(
  userId: number | null,
  token: string,
): Promise<SharedRecipe> {
  const row = await findByToken(token);
  if (!row) throw notFound();

  const isOwner = userId !== null && row.owner?.id === userId;
  const copy = userId !== null && !isOwner ? await findLiveCopy(userId, row.uid) : null;
  // No real user has id -1: stores and the link are left out for everybody.
  const recipe = serializeRecipe(row, { userId: -1, isSaved: copy !== null });
  return {
    recipe: { ...recipe, isOwner },
    ownerName: String(row.owner?.username ?? ''),
    isOwner,
    copyUid: copy?.uid ?? null,
  };
}

export interface SharedCopyInput {
  ownerId: number;
  token: string;
  uid: string;
  opId: string;
}

/**
 * POST /shared-recipes/:token/copies: saves a copy of the recipe behind the
 * link, private or not, with the same rules and answers as
 * POST /recipes/:uid/copies. The link is checked again inside the copy's
 * transaction, so a revocation that commits first wins.
 */
export async function copySharedRecipe(input: SharedCopyInput): Promise<CopyResult> {
  const { ownerId, token, uid, opId } = input;
  const shared = await findByToken(token);
  if (!shared) throw notFound();

  return copyRecipe({
    ownerId,
    sourceUid: shared.uid,
    uid,
    opId,
    viaLink: {
      loadSource: async () => {
        const again = await findByToken(token);
        return again ? loadSourceRecipe(again.uid) : null;
      },
    },
  });
}
