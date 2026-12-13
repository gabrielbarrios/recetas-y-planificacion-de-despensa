import {
  META_KEYS,
  type LocalStore,
  type MetaRow,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { Recipe, SavedRecipeData } from '@despensa/types';
import { savedRecipeDataSchema } from '@despensa/validation';
import type {
  LocalSavedLink,
  SavedLocalRecipe,
  SavedRecipeCopy,
  UnavailableSavedNotice,
} from '../local/records';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';

/** Saving one's own recipe is not a thing (API_SPECIFICATION §6 answers 422). */
export class OwnRecipeError extends Error {
  override readonly name = 'OwnRecipeError';

  constructor(readonly uid: string) {
    super(`Recipe "${uid}" belongs to this account and cannot be saved.`);
  }
}

/** What the device keeps of a recipe of somebody else. */
export function toSavedCopy(recipe: Recipe): SavedRecipeCopy {
  return {
    ...recipe,
    unavailable: false,
    // Stores are private to their owner (API_SPECIFICATION §5).
    ingredients: recipe.ingredients.map((item) => ({ ...item, storeUid: null, storeName: null })),
    isOwner: false,
    isSaved: true,
  };
}

/** The saved recipes to list: one per recipe that has both a live link and its copy. */
export function joinSavedRecipes(
  links: readonly LocalSavedLink[],
  copies: readonly SavedRecipeCopy[],
): SavedLocalRecipe[] {
  const byUid = new Map(copies.map((copy) => [copy.uid, copy]));
  const seen = new Set<string>();
  const saved: SavedLocalRecipe[] = [];
  // Oldest link first: two links to the same recipe (saved on two devices
  // before either synced) show as one.
  const ordered = links
    .filter((link) => link.deletedAt === null)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0));
  for (const link of ordered) {
    const copy = byUid.get(link.recipeUid);
    if (!copy || seen.has(link.recipeUid)) continue;
    seen.add(link.recipeUid);
    saved.push({
      ...copy,
      unavailable: copy.unavailable === true,
      isOwner: false,
      isSaved: true,
      deletedAt: null,
      // Listed by when it was saved, not by when its author last changed it.
      updatedAt: link.updatedAt,
      syncState: link.syncState,
      savedUid: link.uid,
    });
  }
  return saved.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/**
 * Recipes of other people the user saved (USER_FLOWS §7, OFFLINE_STRATEGY §2).
 * The link is a synced record that travels through the outbox like any other;
 * next to it the device keeps a full copy of the recipe so it can be read
 * offline. Copies are refreshed by `refreshSavedRecipes`, which is also how
 * the device learns that a recipe stopped being available.
 */
export class SavedRecipesRepository extends SyncedRepository<SavedRecipeData> {
  constructor(options: Omit<SyncedRepositoryOptions, 'entity'>) {
    super({ ...options, entity: 'saved-recipe' });
  }

  override get tables(): TableName[] {
    return ['savedRecipes', 'savedRecipeCopies', 'outbox', 'conflicts', 'meta'];
  }

  /** Live links to a recipe (normally one). */
  async linksTo(recipeUid: string, source: LocalStore = this.store): Promise<LocalSavedLink[]> {
    return source.query<LocalSavedLink>('savedRecipes', { where: { recipeUid } });
  }

  /**
   * Saves a recipe of somebody else: the link is queued and the recipe is
   * copied to the device in the same transaction. Saving it again only
   * refreshes the copy.
   */
  async save(recipe: Recipe): Promise<void> {
    if (recipe.isOwner) throw new OwnRecipeError(recipe.uid);
    const data = savedRecipeDataSchema.parse({ recipeUid: recipe.uid });
    const created = await this.store.transaction(this.tables, async (tx) => {
      await tx.put<SavedRecipeCopy>('savedRecipeCopies', toSavedCopy(recipe));
      if ((await this.linksTo(recipe.uid, tx)).length > 0) return false;
      await this.createWithin(tx, data);
      return true;
    });
    if (created) this.notifyChange();
  }

  /**
   * Takes a recipe out of the saved ones: its link(s) are deleted through the
   * queue and the copy leaves the device. The original is not touched.
   * Returns false when it was not saved.
   */
  async unsave(recipeUid: string): Promise<boolean> {
    const changed = await this.store.transaction(this.tables, (tx) =>
      this.unsaveWithin(tx, recipeUid),
    );
    if (changed) this.notifyChange();
    return changed;
  }

  async unsaveWithin(tx: LocalStore, recipeUid: string): Promise<boolean> {
    let changed = false;
    for (const link of await this.linksTo(recipeUid, tx)) {
      changed = (await this.removeWithin(tx, link.uid)) || changed;
    }
    await tx.delete('savedRecipeCopies', recipeUid);
    return changed;
  }

  /**
   * The recipe stopped being readable: what it contained leaves the device
   * and the copy is marked. Returns the copy as it was when this call changed
   * something (it was saved, with its content, and not marked yet).
   */
  async markUnavailableWithin(tx: LocalStore, recipeUid: string): Promise<SavedRecipeCopy | null> {
    const copy = await tx.get<SavedRecipeCopy>('savedRecipeCopies', recipeUid);
    if (!copy || copy.unavailable === true) return null;
    await tx.put<SavedRecipeCopy>('savedRecipeCopies', {
      ...copy,
      ingredients: [],
      steps: [],
      image: null,
      unavailable: true,
    });
    return copy;
  }

  /** Same, for a screen that just learnt it from the server (GET /recipes/:uid answered 404). */
  async markUnavailable(recipeUid: string): Promise<void> {
    await this.store.transaction(['savedRecipeCopies'], (tx) =>
      this.markUnavailableWithin(tx, recipeUid),
    );
  }

  /** Replaces the copy of a recipe that is still saved; does nothing otherwise. */
  async refreshCopy(recipe: Recipe): Promise<void> {
    await this.store.transaction(['savedRecipes', 'savedRecipeCopies'], async (tx) => {
      if ((await this.linksTo(recipe.uid, tx)).length === 0) return;
      await tx.put<SavedRecipeCopy>('savedRecipeCopies', toSavedCopy(recipe));
    });
  }

  /** Saved recipes with their copy, most recently saved first. */
  async listSaved(source: LocalStore = this.store): Promise<SavedLocalRecipe[]> {
    return joinSavedRecipes(
      await source.query<LocalSavedLink>('savedRecipes'),
      await source.query<SavedRecipeCopy>('savedRecipeCopies'),
    );
  }

  observeSaved(onChange: (recipes: SavedLocalRecipe[]) => void): Unsubscribe {
    let links: LocalSavedLink[] | null = null;
    let copies: SavedRecipeCopy[] | null = null;
    const emit = () => {
      if (links && copies) onChange(joinSavedRecipes(links, copies));
    };
    const stopLinks = this.store.observe<LocalSavedLink>('savedRecipes', {}, (rows) => {
      links = rows;
      emit();
    });
    const stopCopies = this.store.observe<SavedRecipeCopy>('savedRecipeCopies', {}, (rows) => {
      copies = rows;
      emit();
    });
    return () => {
      stopLinks();
      stopCopies();
    };
  }

  /** Uids of the recipes saved on this device, sent or not. Drives the marks in Buscar. */
  observeSavedUids(onChange: (uids: ReadonlySet<string>) => void): Unsubscribe {
    return this.store.observe<LocalSavedLink>('savedRecipes', {}, (rows) => {
      onChange(new Set(rows.map((row) => row.recipeUid)));
    });
  }

  // --- Recipes that stopped being available ----------------------------------

  observeUnavailable(onChange: (notices: UnavailableSavedNotice[]) => void): Unsubscribe {
    return this.store.observe<MetaRow>('meta', {}, (rows) => {
      const row = rows.find((item) => item.key === META_KEYS.savedUnavailable);
      onChange(Array.isArray(row?.value) ? (row.value as UnavailableSavedNotice[]) : []);
    });
  }

  /** The user was told about these recipes: forget the notices. */
  async acknowledgeUnavailable(recipeUids: readonly string[]): Promise<void> {
    const told = new Set(recipeUids);
    await this.store.transaction(['meta'], async (tx) => {
      const row = await tx.get<MetaRow<UnavailableSavedNotice[]>>(
        'meta',
        META_KEYS.savedUnavailable,
      );
      if (!row || !Array.isArray(row.value)) return;
      const rest = row.value.filter((notice) => !told.has(notice.recipeUid));
      if (rest.length === 0) await tx.delete('meta', META_KEYS.savedUnavailable);
      else await tx.put('meta', { key: META_KEYS.savedUnavailable, value: rest });
    });
  }
}
