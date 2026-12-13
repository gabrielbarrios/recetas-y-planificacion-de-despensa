import { META_KEYS, type LocalStore, type MetaRow, type OutboxOperation } from '@despensa/shared';
import type { PublicRecipesApi, SavedRecipeCheckItem } from '../api/public-recipes-api';
import type { LocalSavedLink, SavedRecipeCopy, UnavailableSavedNotice } from '../local/records';
import { toSavedCopy, type SavedRecipesRepository } from '../repositories/saved-recipes-repository';

export interface SavedRefreshResult {
  /** Copies replaced, downloaded for the first time or available again. */
  updated: number;
  /** Recipes that stopped being available in this refresh. */
  unavailable: string[];
}

export interface SavedRefreshOptions {
  store: LocalStore;
  api: Pick<PublicRecipesApi, 'checkSaved'>;
  repository: SavedRecipesRepository;
}

/** Answers to a save that mean "this recipe cannot be saved", as opposed to "try again". */
const REFUSED_FOR_GOOD = new Set(['NOT_FOUND', 'REFERENCE_NOT_FOUND', 'VALIDATION_ERROR']);

/**
 * Brings the copies of saved recipes up to date (OFFLINE_STRATEGY §5,
 * API_SPECIFICATION §6). Recipes of other people do not travel in the user's
 * change feed, and the feed says nothing when one of them stops being public,
 * so the device asks about every saved recipe with the version it holds
 * (`POST /saved-recipes/check`):
 *
 * - `updated`: the copy is replaced. That includes a recipe that is public
 *   again: its mark goes away.
 * - `unavailable` (its author deleted it or made it private, decision Q-05):
 *   the link stays, the content leaves the device, the copy is marked and a
 *   notice is stored for the user. Only the user takes it out of the saved ones.
 * - In neither list: current.
 *
 * Besides the answer:
 * - A copy whose link is gone (taken out on another device, delivered by the
 *   feed) is deleted.
 * - A save the server refused because the recipe was no longer visible never
 *   existed there: link, operation and copy go, with the same notice.
 *
 * Links with a change still in the queue are left alone until it is sent.
 * Network errors reject; the caller decides whether that matters.
 */
export async function refreshSavedRecipes({
  store,
  api,
  repository,
}: SavedRefreshOptions): Promise<SavedRefreshResult> {
  const links = await store.query<LocalSavedLink>('savedRecipes');
  const copies = await store.query<SavedRecipeCopy>('savedRecipeCopies');
  const queued = (await store.query<OutboxOperation>('outbox')).filter(
    (op) => op.entity === 'saved-recipe',
  );

  const busy = new Set(queued.map((op) => op.uid));
  const held = new Map(copies.map((copy) => [copy.uid, copy]));

  const asked = new Map<string, SavedRecipeCheckItem>();
  for (const link of links) {
    if (busy.has(link.uid)) continue;
    const copy = held.get(link.recipeUid);
    asked.set(link.recipeUid, {
      recipeUid: link.recipeUid,
      // 0 asks for the recipe whatever its version: no copy yet, or one whose
      // content was dropped when it stopped being available.
      version: copy && copy.unavailable !== true ? copy.version : 0,
    });
  }

  const refused = queued.filter(
    (op) =>
      op.type === 'upsert' &&
      op.status === 'failed' &&
      op.lastErrorCode !== undefined &&
      REFUSED_FOR_GOOD.has(op.lastErrorCode),
  );

  // Never inside a local transaction (LocalStore contract).
  const answer =
    asked.size > 0 ? await api.checkSaved([...asked.values()]) : { updated: [], unavailable: [] };

  const result: SavedRefreshResult = { updated: 0, unavailable: [] };
  await store.transaction(repository.tables, async (tx) => {
    const notices: UnavailableSavedNotice[] = [];
    const tell = (copy: SavedRecipeCopy) => {
      notices.push({ recipeUid: copy.uid, name: copy.name });
      result.unavailable.push(copy.uid);
    };

    for (const op of refused) {
      const current = await tx.get<OutboxOperation>('outbox', op.opId);
      const link = await tx.get<LocalSavedLink>('savedRecipes', op.uid);
      if (!current || current.status !== 'failed' || !link) continue;
      const copy = await tx.get<SavedRecipeCopy>('savedRecipeCopies', link.recipeUid);
      await repository.unsaveWithin(tx, link.recipeUid);
      if (copy && copy.unavailable !== true) tell(copy);
    }

    for (const recipeUid of new Set(answer.unavailable)) {
      if (!asked.has(recipeUid)) continue;
      const before = await repository.markUnavailableWithin(tx, recipeUid);
      if (before) tell(before);
    }

    for (const recipe of answer.updated) {
      if (!asked.has(recipe.uid)) continue;
      // Saved state may have changed while the request was in flight.
      if ((await repository.linksTo(recipe.uid, tx)).length === 0) continue;
      await tx.put<SavedRecipeCopy>('savedRecipeCopies', toSavedCopy(recipe));
      result.updated += 1;
    }

    // Copies nobody links to any more: taken out of the saved ones elsewhere.
    const linked = new Set(
      (await tx.query<LocalSavedLink>('savedRecipes', { includeDeleted: true })).map(
        (link) => link.recipeUid,
      ),
    );
    for (const copy of await tx.query<SavedRecipeCopy>('savedRecipeCopies')) {
      if (!linked.has(copy.uid)) await tx.delete('savedRecipeCopies', copy.uid);
    }

    if (notices.length > 0) {
      const row = await tx.get<MetaRow<UnavailableSavedNotice[]>>(
        'meta',
        META_KEYS.savedUnavailable,
      );
      const pending = Array.isArray(row?.value) ? row.value : [];
      const known = new Set(pending.map((notice) => notice.recipeUid));
      await tx.put<MetaRow<UnavailableSavedNotice[]>>('meta', {
        key: META_KEYS.savedUnavailable,
        value: [...pending, ...notices.filter((notice) => !known.has(notice.recipeUid))],
      });
    }
  });
  return result;
}

/**
 * Runs the refresh after every completed sync cycle (app opened, connection
 * back, manual sync, periodic), one at a time; a request that arrives
 * meanwhile runs right after.
 */
export class SavedRecipesRefresher {
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly options: SavedRefreshOptions) {}

  /** Never rejects: a failed refresh is simply tried again after the next cycle. */
  refresh(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          await refreshSavedRecipes(this.options);
        } catch {
          // Offline, rate limited or the database was closed.
        }
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Resolves once no refresh is running. */
  async idle(): Promise<void> {
    await this.running;
  }
}
