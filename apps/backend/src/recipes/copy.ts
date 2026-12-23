import { randomUUID } from 'node:crypto';
import { normalizeName } from '@despensa/shared';
import type { Recipe, RecipeData } from '@despensa/types';
import { INGREDIENT_UID, RECIPE_UID, UNIT_UID, type CatalogKind } from '../catalog/models';
import { findGlobalIngredientByName, findGlobalUnitByName } from '../catalog/read';
import { recipeEntity } from '../sync/entities/recipe';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { findByUid, type SyncedRow } from '../sync/synced-resource';
import { notFound, validationError, versionConflict } from '../utils/api-error';
import { replaceRecipeComponents } from './components';
import { discardUpload, duplicateImage } from './image';
import type { RecipeReferences } from './references';
import { serializeOwnRecipe, type ImageFile, type RecipeRow } from './serialize';

/**
 * Copies of public recipes (docs/API_SPECIFICATION.md §6), and of any recipe
 * opened through its share link (./share.ts). "Saving" someone else's recipe
 * makes a recipe of one's own: private, editable,
 * without the places to buy, with the same video link, with its own image file and with a credit
 * (`copiedFrom`) copied at that moment. Nothing ties it to the original
 * afterwards: the author may edit, hide or delete theirs and the copy stays.
 */

/** Unique partial index (owner_id, copied_from_uid): one live copy of a recipe per user. */
export const RECIPE_COPY_INDEX = 'recipes_owner_copied_from_live_uq';

const OWN_RECIPE = 'No puedes guardar una receta tuya.';

interface CatalogEntry {
  id: number;
  uid: string;
  name: string;
  namePlural?: string | null;
  scope?: string | null;
  owner?: { id: number } | null;
  mergedInto?: { id: number; uid: string } | null;
}

interface SourceLine {
  quantityNum: number;
  quantityDen: number;
  quantityText: string;
  ingredient?: CatalogEntry | null;
  unit?: CatalogEntry | null;
}

/** The recipe being copied, with what the copy needs of its catalog entries. */
export interface SourceRecipe extends RecipeRow {
  mealTypes?: { id: number; key: RecipeData['mealTypes'][number]; sortOrder: number }[] | null;
  ingredients?: (SourceLine & NonNullable<RecipeRow['ingredients']>[number])[] | null;
}

const entryPopulate = (select: string[]) => ({
  select,
  populate: { owner: { select: ['id'] }, mergedInto: { select: ['id', 'uid'] } },
});

const SOURCE_POPULATE = {
  owner: { select: ['id', 'username'] },
  mealTypes: { select: ['id', 'key', 'sortOrder'] },
  ingredients: {
    populate: {
      ingredient: entryPopulate(['id', 'uid', 'name', 'scope']),
      unit: entryPopulate(['id', 'uid', 'name', 'namePlural', 'scope']),
    },
  },
  steps: true,
  image: true,
} as const;

export async function loadSourceRecipe(uid: string): Promise<SourceRecipe | null> {
  const row: SourceRecipe | null = await strapi.db.query(RECIPE_UID).findOne({
    where: { uid },
    populate: SOURCE_POPULATE,
  });
  return row;
}

/**
 * True for a recipe `ownerId` may copy right now: public (or reached through
 * its share link, `viaLink`), alive and of a user who still exists.
 */
export function isCopyableBy(source: SourceRecipe, ownerId: number, viaLink = false): boolean {
  return (
    (viaLink || source.visibility === 'public') &&
    !source.deletedAt &&
    typeof source.owner?.id === 'number' &&
    source.owner.id !== ownerId
  );
}

/** The user's live copy of a recipe, if any. */
export async function findLiveCopy(
  ownerId: number,
  sourceUid: string,
  exceptUid?: string,
): Promise<SyncedRow | null> {
  const row: SyncedRow | null = await strapi.db.query(RECIPE_UID).findOne({
    where: {
      owner: { id: ownerId },
      copiedFromUid: sourceUid,
      deletedAt: { $null: true },
      ...(exceptUid ? { uid: { $ne: exceptUid } } : {}),
    },
    populate: recipeEntity.populate,
  });
  return row;
}

const CATALOG = {
  ingredient: { contentType: INGREDIENT_UID, findGlobal: findGlobalIngredientByName },
  unit: { contentType: UNIT_UID, findGlobal: findGlobalUnitByName },
} as const;

interface CopyContext {
  trx: SqlExecutor;
  ownerId: number;
  opId: string;
}

/**
 * The entry of the caller's catalog a line of the copy points at. Global
 * entries are shared by everybody and kept as they are. A custom entry of the
 * author is private to them, so the copy gets, in this order: the global
 * entry it was merged into by moderation, the global entry with that name
 * (the same rule a custom write follows), the caller's own live custom entry
 * with that normalized name (the duplicate rule), or a new custom entry of
 * the caller with that name, written like any other (version 1, its own
 * changeSeq, an entry in the caller's change feed).
 */
async function resolveEntry(
  kind: CatalogKind,
  context: CopyContext,
  entry: CatalogEntry,
): Promise<{ id: number; uid: string }> {
  if (entry.scope !== 'custom' || entry.owner?.id === context.ownerId) return entry;
  if (entry.mergedInto) return entry.mergedInto;

  const { contentType, findGlobal } = CATALOG[kind];
  const global = await findGlobal(entry.name);
  if (global) return { id: global.id, uid: global.uid };

  const nameNormalized = normalizeName(entry.name);
  const own: { id: number; uid: string } | null = await strapi.db.query(contentType).findOne({
    select: ['id', 'uid'],
    where: {
      scope: 'custom',
      owner: { id: context.ownerId },
      nameNormalized,
      deletedAt: { $null: true },
    },
  });
  if (own) return own;

  const changeSeq = await nextChangeSeq(context.trx, context.ownerId);
  const created: { id: number; uid: string } = await strapi.db.query(contentType).create({
    data: {
      name: entry.name,
      nameNormalized,
      scope: 'custom',
      // Same attributes as unitEntity writes: a custom unit never converts.
      ...(kind === 'unit'
        ? {
            namePlural: entry.namePlural || null,
            abbreviation: null,
            dimension: 'other',
            baseFactorNum: null,
            baseFactorDen: null,
          }
        : {}),
      uid: randomUUID(),
      owner: context.ownerId,
      version: 1,
      changeSeq,
      lastOpId: context.opId,
      deletedAt: null,
      publishedAt: new Date(),
    },
  });
  return created;
}

export interface WriteCopyInput extends CopyContext {
  uid: string;
  source: SourceRecipe;
  /** Receives the image stored for the copy, so a rollback can discard it. */
  files: { uploaded: ImageFile | null };
}

/**
 * Writes the copy of `source` as a recipe of the caller, inside the caller's
 * transaction with their lock held. The caller has already checked that the
 * source may be copied and that `uid` is free. Returns the copy read back whole.
 */
export async function writeCopy(input: WriteCopyInput): Promise<RecipeRow> {
  const { trx, ownerId, opId, uid, source, files } = input;
  const context: CopyContext = { trx, ownerId, opId };

  // Lines whose ingredient or unit row is gone cannot be shown (see
  // serializeRecipe) and are left out of the copy as well.
  const lines = (source.ingredients ?? []).flatMap((line) =>
    line.ingredient && line.unit ? [{ ...line, ingredient: line.ingredient, unit: line.unit }] : [],
  );

  const references: RecipeReferences = {
    ingredientIds: new Map(),
    unitIds: new Map(),
    storeIds: new Map(),
    mealTypeIds: [...(source.mealTypes ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
      .map((mealType) => mealType.id),
  };
  const resolved = new Map<string, { id: number; uid: string }>();
  const resolve = async (kind: CatalogKind, entry: CatalogEntry) => {
    const key = `${kind}:${entry.id}`;
    let target = resolved.get(key);
    if (!target) {
      target = await resolveEntry(kind, context, entry);
      resolved.set(key, target);
    }
    (kind === 'ingredient' ? references.ingredientIds : references.unitIds).set(
      target.uid,
      target.id,
    );
    return target.uid;
  };

  const ingredients: RecipeData['ingredients'] = [];
  for (const line of lines) {
    ingredients.push({
      ingredientUid: await resolve('ingredient', line.ingredient),
      quantity: { num: line.quantityNum, den: line.quantityDen, text: line.quantityText },
      unitUid: await resolve('unit', line.unit),
      // Places to buy are private to the author: the copy starts without them.
      storeUid: null,
    });
  }

  const data: RecipeData = {
    name: source.name,
    visibility: 'private',
    servings: source.servings,
    mealTypes: (source.mealTypes ?? []).map((mealType) => mealType.key),
    durationMinutes: source.durationMinutes ?? null,
    difficulty: source.difficulty ?? null,
    cost: source.cost ?? null,
    ingredients,
    steps: (source.steps ?? []).map((step) => ({ text: step.text })),
    // The video is public like the rest of the recipe: the copy keeps it.
    videoUrl: source.videoUrl || null,
  };

  if (source.image) files.uploaded = await duplicateImage(source.image);

  const query = strapi.db.query(RECIPE_UID);
  const changeSeq = await nextChangeSeq(trx, ownerId);
  const created: SyncedRow = await query.create({
    data: {
      ...recipeEntity.toAttributes(data, references),
      image: files.uploaded?.id ?? null,
      copiedFromUid: source.uid,
      copiedFromAuthor: String(source.owner?.username ?? ''),
      uid,
      owner: ownerId,
      version: 1,
      changeSeq,
      lastOpId: opId,
      deletedAt: null,
      publishedAt: new Date(),
    },
  });
  await replaceRecipeComponents(trx, created.id, data, references);

  const whole: RecipeRow | null = await query.findOne({
    where: { id: created.id },
    populate: recipeEntity.populate,
  });
  if (!whole) throw new Error(`Recipe copy ${uid} disappeared inside its own write`);
  return whole;
}

export interface CopyInput {
  ownerId: number;
  sourceUid: string;
  uid: string;
  opId: string;
  /**
   * Set only by POST /shared-recipes/:token/copies: loads the recipe behind
   * the link again (null once revoked or deleted). A recipe reached this way
   * may be copied even if it is private; every other rule still applies.
   */
  viaLink?: { loadSource: () => Promise<SourceRecipe | null> };
}

export interface CopyResult {
  created: boolean;
  record: Recipe;
  meta?: { resolvedTo: 'existing'; existingUid: string };
}

/**
 * What a copy request answers when its `uid` already names a recipe: the
 * same copy (a retry, or a repeat from another device with the same uid) is
 * answered as it is now; anything else follows the rules of every synced
 * write (docs/API_SPECIFICATION.md §1).
 */
function answerExisting(existing: SyncedRow, input: CopyInput): CopyResult {
  if (existing.owner?.id !== input.ownerId) {
    throw recipeEntity.foreignError?.(existing) ?? notFound();
  }
  const row = existing as RecipeRow;
  const sameCopy = row.copiedFromUid === input.sourceUid && !row.deletedAt;
  if (sameCopy || row.lastOpId === input.opId) {
    return { created: false, record: serializeOwnRecipe(row) };
  }
  throw versionConflict(serializeOwnRecipe(row));
}

async function runCopy(input: CopyInput): Promise<CopyResult> {
  const { ownerId, sourceUid, uid, opId } = input;
  const files: { uploaded: ImageFile | null } = { uploaded: null };

  try {
    return await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
      await lockSyncState(trx, ownerId);

      const existing = await findByUid(recipeEntity, uid);
      if (existing) return answerExisting(existing, input);

      const { viaLink } = input;
      const source = viaLink ? await viaLink.loadSource() : await loadSourceRecipe(sourceUid);
      // A private, deleted or unknown recipe looks the same; so does a link
      // revoked (or pointed elsewhere) since the caller resolved it.
      if (!source || source.deletedAt || source.uid !== sourceUid) throw notFound();
      if (source.owner?.id === ownerId) {
        throw validationError([{ path: 'sourceUid', message: OWN_RECIPE }], OWN_RECIPE);
      }
      if (!isCopyableBy(source, ownerId, viaLink !== undefined)) throw notFound();

      // Saving the same recipe again (another device, or a new uid after a
      // lost answer) answers with the copy that exists instead of a second one.
      const other = await findLiveCopy(ownerId, source.uid);
      if (other) {
        return {
          created: false,
          record: serializeOwnRecipe(other),
          meta: { resolvedTo: 'existing' as const, existingUid: other.uid },
        };
      }

      const row = await writeCopy({ trx, ownerId, opId, uid, source, files });
      return { created: true, record: serializeOwnRecipe(row) };
    });
  } catch (error) {
    if (files.uploaded) await discardUpload(files.uploaded);
    throw error;
  }
}

const UNIQUE_VIOLATION = '23505';

export const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === UNIQUE_VIOLATION;

/**
 * POST /recipes/:sourceUid/copies and POST /shared-recipes/:token/copies
 * (with `viaLink`). One transaction under the caller's lock.
 * A unique violation means a concurrent write won the same uid or the same
 * copy (index RECIPE_COPY_INDEX); running again answers with what won.
 */
export async function copyRecipe(input: CopyInput): Promise<CopyResult> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runCopy(input);
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}
