import {
  DAILY_RECIPES_COUNT,
  META_KEYS,
  planImageEnqueue,
  resolveDailySelection,
  type DailySelection,
  type ImageOperationPayload,
  type LocalStore,
  type MetaRow,
  type OutboxOperation,
  type Quantity,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { Recipe, RecipeData, RecipeIngredient, RecipeShare } from '@despensa/types';
import { recipeDataSchema } from '@despensa/validation';
import type { LocalImageRow, LocalIngredient, LocalRecipe, LocalUnit } from '../local/records';
import type { CatalogRef } from './catalog-repository';
import type { IngredientsRepository } from './ingredients-repository';
import type { LocalStoreRecord, StoresRepository } from './stores-repository';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';
import type { UnitsRepository } from './units-repository';

/** A picture already resized on the device, ready to be stored and uploaded. */
export interface ProcessedImage {
  blob: Blob;
  contentType: string;
  width: number;
  height: number;
}

export type ImageChange =
  { kind: 'keep' } | { kind: 'remove' } | { kind: 'replace'; image: ProcessedImage };

export interface RecipeDraftIngredient {
  ingredient: CatalogRef;
  quantity: Quantity;
  unit: CatalogRef;
  /** Where to buy it; null when not set. */
  store: CatalogRef | null;
}

/** A recipe as the form hands it over: references may be names of things to create. */
export interface RecipeDraft extends Omit<RecipeData, 'ingredients' | 'videoUrl'> {
  ingredients: RecipeDraftIngredient[];
  /** YouTube link in any accepted form (saved as the canonical one); missing or '' = none. */
  videoUrl?: string | null;
}

export interface SaveRecipeOptions {
  /** Recipe to replace; a new one is created without it. */
  uid?: string;
  image?: ImageChange;
}

type RecipeContent = Omit<LocalRecipe, 'uid' | 'version' | 'updatedAt' | 'deletedAt' | 'syncState'>;

export interface RecipesRepositoryOptions extends Omit<SyncedRepositoryOptions, 'entity'> {
  ingredients: IngredientsRepository;
  units: UnitsRepository;
  stores: StoresRepository;
  /** Shown as the owner of the recipes created on this device. */
  username: string;
}

export class RecipeNotFoundError extends Error {
  override readonly name = 'RecipeNotFoundError';

  constructor(readonly uid: string) {
    super(`Recipe "${uid}" does not exist on this device.`);
  }
}

/** The payload a stored recipe stands for, in a fixed shape that can be compared. */
function contentOf(recipe: Pick<LocalRecipe, keyof RecipeData> | RecipeData): RecipeData {
  return {
    name: recipe.name,
    visibility: recipe.visibility,
    servings: recipe.servings,
    mealTypes: [...recipe.mealTypes] as RecipeData['mealTypes'],
    durationMinutes: recipe.durationMinutes,
    difficulty: recipe.difficulty,
    cost: recipe.cost,
    ingredients: recipe.ingredients.map((item) => ({
      ingredientUid: item.ingredientUid,
      quantity: { num: item.quantity.num, den: item.quantity.den, text: item.quantity.text },
      unitUid: item.unitUid,
      storeUid: item.storeUid ?? null,
    })),
    steps: recipe.steps.map((step) => ({ text: step.text })),
    videoUrl: recipe.videoUrl ?? null,
  };
}

/**
 * The picture to show for a recipe out of the ones kept on the device: the
 * one waiting to be uploaded, or a copy of what the server has now (the
 * upload made from this device, or the thumbnail downloaded for offline use).
 */
export function pickLocalImage(
  recipe: Pick<LocalRecipe, 'uid' | 'image'>,
  images: readonly LocalImageRow[],
): LocalImageRow | null {
  const own = images.filter((image) => image.recipeUid === recipe.uid);
  const pending = own
    .filter((image) => image.status === 'pending')
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  if (pending) return pending;
  const url = recipe.image?.url;
  if (url === undefined) return null;
  const current = own.filter((image) => image.remoteUrl === url);
  return (
    // The full picture uploaded from this device before the reduced copy downloaded for offline use.
    current.find((image) => image.status === 'uploaded') ??
    current.find((image) => image.status === 'cached') ??
    null
  );
}

/**
 * The user's recipes. A recipe is saved together with whatever it introduces
 * (a new ingredient, unit or store) and with its picture, in one local
 * transaction; the queue keeps them in the order the server needs.
 */
export class RecipesRepository extends SyncedRepository<RecipeData, RecipeContent> {
  private readonly ingredients: IngredientsRepository;
  private readonly units: UnitsRepository;
  private readonly stores: StoresRepository;
  private readonly username: string;

  constructor(options: RecipesRepositoryOptions) {
    super({ ...options, entity: 'recipe' });
    this.ingredients = options.ingredients;
    this.units = options.units;
    this.stores = options.stores;
    this.username = options.username;
  }

  override get tables(): TableName[] {
    return ['recipes', 'ingredients', 'units', 'stores', 'images', 'outbox', 'conflicts'];
  }

  /** Live recipes, newest change first. */
  observeAll(onChange: (recipes: LocalRecipe[]) => void): Unsubscribe {
    return this.observe({ orderBy: 'updatedAt', direction: 'desc' }, onChange);
  }

  observeImages(onChange: (images: LocalImageRow[]) => void): Unsubscribe {
    return this.store.observe<LocalImageRow>('images', {}, onChange);
  }

  /**
   * Creates or replaces a recipe. Validates with the shared schema (throws
   * ZodError). New ingredients, units and stores are created first, so their
   * operations are queued before the recipe that uses them.
   */
  async save(draft: RecipeDraft, options: SaveRecipeOptions = {}): Promise<LocalRecipe> {
    const { uid, image = { kind: 'keep' } } = options;
    const saved = await this.store.transaction(this.tables, async (tx) => {
      const existing = uid ? await tx.get<LocalRecipe>('recipes', uid) : undefined;
      if (uid && (!existing || existing.deletedAt !== null)) throw new RecipeNotFoundError(uid);

      const ingredients: RecipeData['ingredients'] = [];
      for (const item of draft.ingredients) {
        const ingredient = await this.ingredients.resolveWithin(tx, item.ingredient);
        const unit = await this.units.resolveWithin(tx, item.unit);
        const store = item.store ? await this.stores.resolveWithin(tx, item.store) : null;
        ingredients.push({
          ingredientUid: ingredient.uid,
          quantity: item.quantity,
          unitUid: unit.uid,
          storeUid: store?.uid ?? null,
        });
      }
      const data = recipeDataSchema.parse({ ...draft, ingredients });

      let record = existing;
      if (!record || (await this.needsWrite(tx, record, data))) {
        record = uid ? await this.updateWithin(tx, uid, data) : await this.createWithin(tx, data);
      }
      if (image.kind === 'replace') return this.setImageWithin(tx, record, image.image);
      if (image.kind === 'remove') return this.removeImageWithin(tx, record);
      return record;
    });
    this.notifyChange();
    return saved;
  }

  /** Deletes the recipe, its picture on this device and whatever was queued for the picture. */
  override async remove(uid: string): Promise<void> {
    const changed = await this.store.transaction(this.tables, async (tx) => {
      if (!(await this.removeWithin(tx, uid))) return false;
      for (const op of await this.queuedImages(tx, uid)) await tx.delete('outbox', op.opId);
      for (const image of await this.localImages(tx, uid)) await tx.delete('images', image.uid);
      return true;
    });
    if (changed) this.notifyChange();
  }

  /**
   * Stores the copy the server just made of somebody else's public recipe
   * (POST /recipes/:uid/copies, or through a shared link). It is already on the server, so it is kept
   * as synced and nothing is queued. If the feed brought it first, the newer
   * version stays.
   */
  async adoptCopy(recipe: Recipe): Promise<LocalRecipe> {
    const stored = await this.store.transaction(['recipes'], async (tx) => {
      const existing = await tx.get<LocalRecipe>('recipes', recipe.uid);
      if (existing && existing.version >= recipe.version) return existing;
      const row: LocalRecipe = { ...recipe, isOwner: true, isSaved: false, syncState: 'synced' };
      await tx.put('recipes', row);
      return row;
    });
    this.notifyChange();
    return stored;
  }

  /**
   * Writes on the device how the recipe is shared, as the share endpoints
   * just answered. Not a content change: nothing is queued, and the feed
   * brings the same value later.
   */
  async applyShare(recipeUid: string, share: RecipeShare | null): Promise<void> {
    await this.store.transaction(['recipes'], async (tx) => {
      const recipe = await tx.get<LocalRecipe>('recipes', recipeUid);
      if (!recipe || recipe.deletedAt !== null) return;
      await tx.put<LocalRecipe>('recipes', { ...recipe, share });
    });
  }

  /** The user's live copy of the recipe `sourceUid` of somebody else, if any. */
  observeCopies(onChange: (copies: ReadonlyMap<string, LocalRecipe>) => void): Unsubscribe {
    return this.observe({ orderBy: 'updatedAt' }, (rows) => {
      const copies = new Map<string, LocalRecipe>();
      // Oldest first, so the first copy made is the one that stays.
      for (const row of rows) {
        const source = row.copiedFrom?.recipeUid;
        if (source && !copies.has(source)) copies.set(source, row);
      }
      onChange(copies);
    });
  }

  /**
   * The six recipes of the day (OFFLINE_STRATEGY §10), out of the user's own
   * (copies of other people's recipes included): picked at random the first
   * time they are asked for each local day and stored, so they survive
   * reloads and work offline. null while there are not more than six recipes:
   * then all of them are shown.
   */
  async dailySelection(
    now: Date = new Date(),
    random: () => number = Math.random,
  ): Promise<string[] | null> {
    const tables: TableName[] = ['recipes', 'meta'];
    return this.store.transaction(tables, async (tx) => {
      const uids = (await tx.query<LocalRecipe>('recipes')).map((recipe) => recipe.uid);
      if (uids.length <= DAILY_RECIPES_COUNT) return null;
      const stored = await tx.get<MetaRow<DailySelection>>('meta', META_KEYS.dailyRecipes);
      const { selection, changed } = resolveDailySelection(stored?.value, uids, now, random);
      if (changed) {
        await tx.put<MetaRow<DailySelection>>('meta', {
          key: META_KEYS.dailyRecipes,
          value: selection,
        });
      }
      return selection.uids;
    });
  }

  // ---------------------------------------------------------------------------

  protected override async toLocal(
    data: RecipeData,
    existing: LocalRecipe | undefined,
    tx: LocalStore,
  ): Promise<RecipeContent> {
    const ingredients: RecipeIngredient[] = [];
    for (const item of data.ingredients) {
      const ingredient = await tx.get<LocalIngredient>('ingredients', item.ingredientUid);
      const unit = await tx.get<LocalUnit>('units', item.unitUid);
      const store = item.storeUid
        ? await tx.get<LocalStoreRecord>('stores', item.storeUid)
        : undefined;
      ingredients.push({
        ingredientUid: item.ingredientUid,
        ingredientName: ingredient?.name ?? '',
        quantity: item.quantity,
        unitUid: item.unitUid,
        unitName: unit?.name ?? '',
        unitNamePlural: unit?.namePlural ?? null,
        storeUid: item.storeUid,
        storeName: store?.name ?? null,
      });
    }
    return {
      ...data,
      ingredients,
      // The picture has its own operation; the content never changes it.
      image: existing?.image ?? null,
      owner: existing?.owner ?? { username: this.username },
      isOwner: true,
      isSaved: false,
      // Who the recipe was copied from never changes with an edit.
      copiedFrom: existing?.copiedFrom ?? null,
      // The link is not part of the content: only the share endpoints change it.
      share: existing?.share ?? null,
    };
  }

  /** False when saving would queue a change identical to what is already stored and sent. */
  private async needsWrite(
    tx: LocalStore,
    existing: LocalRecipe,
    data: RecipeData,
  ): Promise<boolean> {
    if (JSON.stringify(contentOf(existing)) !== JSON.stringify(contentOf(data))) return true;
    // Saving again is how a change the server refused gets another chance.
    const queued = await tx.query<OutboxOperation>('outbox', { where: { uid: existing.uid } });
    return queued.some(
      (op) => op.entity === 'recipe' && (op.status === 'failed' || op.status === 'conflict'),
    );
  }

  private async queuedImages(tx: LocalStore, uid: string): Promise<OutboxOperation[]> {
    const queued = await tx.query<OutboxOperation>('outbox', { where: { uid } });
    return queued.filter((op) => op.entity === 'recipe' && op.type === 'image');
  }

  private localImages(tx: LocalStore, uid: string): Promise<LocalImageRow[]> {
    return tx.query<LocalImageRow>('images', { where: { recipeUid: uid } });
  }

  /**
   * Puts `incoming` in the queue in place of the image operations that were
   * never sent, and clears the pictures nothing needs any more. The ones a
   * repeated upload still needs stay, marked as superseded.
   */
  private async replaceQueuedImages(
    tx: LocalStore,
    uid: string,
    incoming: OutboxOperation | null,
  ): Promise<{ stillQueued: OutboxOperation[] }> {
    const queued = await this.queuedImages(tx, uid);
    const remove = new Set(
      incoming
        ? planImageEnqueue(queued, incoming).remove
        : queued.filter((op) => op.status !== 'sending' && op.attempts === 0).map((op) => op.opId),
    );
    for (const opId of remove) await tx.delete('outbox', opId);

    const stillQueued = queued.filter((op) => !remove.has(op.opId));
    const needed = new Set<string>();
    for (const op of stillQueued) {
      const payload = op.payload as ImageOperationPayload;
      if (payload.action === 'put') needed.add(payload.imageUid);
    }
    for (const image of await this.localImages(tx, uid)) {
      if (needed.has(image.uid)) await tx.put('images', { ...image, status: 'superseded' });
      else await tx.delete('images', image.uid);
    }
    if (incoming) await tx.put('outbox', incoming);
    return { stillQueued };
  }

  private imageOperation(uid: string, payload: ImageOperationPayload, createdAt: string) {
    const operation: OutboxOperation = {
      opId: this.newId(),
      entity: 'recipe',
      uid,
      type: 'image',
      // Image writes carry no base version (API_SPECIFICATION §5).
      baseVersion: 0,
      payload,
      createdAt,
      attempts: 0,
      status: 'pending',
    };
    return operation;
  }

  private async setImageWithin(
    tx: LocalStore,
    recipe: LocalRecipe,
    image: ProcessedImage,
  ): Promise<LocalRecipe> {
    const createdAt = this.now();
    const imageUid = this.newId();
    await this.replaceQueuedImages(
      tx,
      recipe.uid,
      this.imageOperation(recipe.uid, { action: 'put', imageUid }, createdAt),
    );
    await tx.put<LocalImageRow>('images', {
      uid: imageUid,
      recipeUid: recipe.uid,
      status: 'pending',
      blob: image.blob,
      contentType: image.contentType,
      width: image.width,
      height: image.height,
      createdAt,
      remoteUrl: null,
    });
    const next: LocalRecipe = {
      ...recipe,
      syncState: recipe.syncState === 'conflict' ? 'conflict' : 'pending',
    };
    await tx.put('recipes', next);
    return next;
  }

  private async removeImageWithin(tx: LocalStore, recipe: LocalRecipe): Promise<LocalRecipe> {
    const inFlight = (await this.queuedImages(tx, recipe.uid)).some(
      (op) => op.status === 'sending' || op.attempts > 0,
    );
    // Nothing to remove on the server when it never got a picture.
    const serverMayHaveOne = recipe.image !== null || inFlight;
    await this.replaceQueuedImages(
      tx,
      recipe.uid,
      serverMayHaveOne ? this.imageOperation(recipe.uid, { action: 'delete' }, this.now()) : null,
    );

    const queued = await tx.query<OutboxOperation>('outbox', { where: { uid: recipe.uid } });
    const stillPending = queued.some((op) => op.entity === 'recipe');
    const next: LocalRecipe = {
      ...recipe,
      image: null,
      syncState: recipe.syncState === 'conflict' ? 'conflict' : stillPending ? 'pending' : 'synced',
    };
    await tx.put('recipes', next);
    return next;
  }
}
