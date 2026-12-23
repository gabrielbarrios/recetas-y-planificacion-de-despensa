import type { Recipe } from '@despensa/types';
import type { LocalRecipe } from '../local/records';
import type { PublicRecipesApi } from '../api/public-recipes-api';
import type { SharedRecipesApi } from '../api/shared-recipes-api';
import type { RecipesRepository } from '../repositories/recipes-repository';

/** Saving one's own recipe is not a thing: it is already in Recetas. */
export class OwnRecipeError extends Error {
  override readonly name = 'OwnRecipeError';

  constructor(readonly uid: string) {
    super(`Recipe "${uid}" belongs to this account and cannot be copied.`);
  }
}

export interface RecipeCopiesOptions {
  api: Pick<PublicRecipesApi, 'copy'>;
  /** Copies of a recipe shared by link (POST /shared-recipes/:token/copies). */
  shared?: Pick<SharedRecipesApi, 'copy'>;
  recipes: Pick<RecipesRepository, 'adoptCopy'>;
  /**
   * Asks for a sync cycle: the copy may bring custom ingredients and units of
   * the user that only the feed delivers.
   */
  requestSync?: () => void;
  newId?: () => string;
}

/** One attempt to copy a recipe: the same uid and key until it succeeds. */
interface Attempt {
  uid: string;
  key: string;
}

/**
 * "Guardar receta" on somebody else's public recipe (USER_FLOWS §7): the
 * server makes a copy that belongs to the user (private, without the places
 * to buy, with a reference to its author) and the device stores it as one of
 * the user's recipes. Needs a connection: the original lives on the server.
 *
 * A press that failed without an answer is repeated with the same uid and
 * idempotency key, so a copy the server made but never confirmed is not made
 * twice.
 */
export class RecipeCopies {
  private readonly attempts = new Map<string, Attempt>();
  private readonly newId: () => string;

  constructor(private readonly options: RecipeCopiesOptions) {
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  async save(source: { uid: string; isOwner: boolean }): Promise<LocalRecipe> {
    if (source.isOwner) throw new OwnRecipeError(source.uid);
    return this.copyOnce(`recipe:${source.uid}`, (uid, key) =>
      this.options.api.copy(source.uid, uid, key),
    );
  }

  /**
   * "Guardar en mis recetas" on a recipe shared by link (TASKS P.2): the same
   * as `save`, through the link. When the user already has a copy the server
   * answers it, and that is the one stored.
   */
  async saveShared(token: string): Promise<LocalRecipe> {
    const shared = this.options.shared;
    if (!shared) throw new Error('RecipeCopies was created without the shared recipes API.');
    return this.copyOnce(`shared:${token}`, (uid, key) => shared.copy(token, uid, key));
  }

  private async copyOnce(
    source: string,
    request: (uid: string, idempotencyKey: string) => Promise<Recipe>,
  ): Promise<LocalRecipe> {
    let attempt = this.attempts.get(source);
    if (!attempt) {
      attempt = { uid: this.newId(), key: this.newId() };
      this.attempts.set(source, attempt);
    }
    const copy = await request(attempt.uid, attempt.key);
    this.attempts.delete(source);
    const stored = await this.options.recipes.adoptCopy(copy);
    this.options.requestSync?.();
    return stored;
  }
}
