import type { LocalRecipe } from '../local/records';
import type { PublicRecipesApi } from '../api/public-recipes-api';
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
    let attempt = this.attempts.get(source.uid);
    if (!attempt) {
      attempt = { uid: this.newId(), key: this.newId() };
      this.attempts.set(source.uid, attempt);
    }
    const copy = await this.options.api.copy(source.uid, attempt.uid, attempt.key);
    this.attempts.delete(source.uid);
    const stored = await this.options.recipes.adoptCopy(copy);
    this.options.requestSync?.();
    return stored;
  }
}
