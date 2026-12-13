'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { LocalImageRow, LocalMealType, LocalRecipe } from '../local/records';
import { resolveMediaUrl } from '../media';
import type { IngredientOption } from '../repositories/ingredients-repository';
import { pickLocalImage } from '../repositories/recipes-repository';
import type { LocalStoreRecord } from '../repositories/stores-repository';
import type { UnitOption } from '../repositories/units-repository';
import type { SyncConflict } from '../sync/conflicts';
import { observeSyncProblems, type SyncProblem } from '../sync/sync-problems';
import { useNetwork, useWorkspace } from './index';
import { useLiveValue } from './live';

/** The user's recipes, newest change first. `undefined` while the first read is pending. */
export function useRecipes(): LocalRecipe[] | undefined {
  const { recipes } = useWorkspace();
  return useLiveValue<LocalRecipe[]>((onChange) => recipes.observeAll(onChange), [recipes]);
}

export type RecipeLookup =
  { status: 'loading' } | { status: 'missing' } | { status: 'found'; recipe: LocalRecipe };

/** One recipe by uid, live. `missing` covers both "never existed" and "deleted". */
export function useRecipe(uid: string | null): RecipeLookup {
  const all = useRecipes();
  return useMemo(() => {
    if (!uid) return { status: 'missing' };
    if (!all) return { status: 'loading' };
    const recipe = all.find((item) => item.uid === uid);
    return recipe ? { status: 'found', recipe } : { status: 'missing' };
  }, [all, uid]);
}

export function useMealTypes(): LocalMealType[] | undefined {
  const { catalog } = useWorkspace();
  return useLiveValue<LocalMealType[]>((onChange) => catalog.observeMealTypes(onChange), [catalog]);
}

export function useIngredientOptions(): IngredientOption[] | undefined {
  const { ingredients } = useWorkspace();
  return useLiveValue<IngredientOption[]>(
    (onChange) => ingredients.observeEntries(onChange),
    [ingredients],
  );
}

export function useUnitOptions(): UnitOption[] | undefined {
  const { units } = useWorkspace();
  return useLiveValue<UnitOption[]>((onChange) => units.observeEntries(onChange), [units]);
}

/** The user's stores ordered by name. */
export function useStores(): LocalStoreRecord[] | undefined {
  const { stores } = useWorkspace();
  return useLiveValue<LocalStoreRecord[]>(
    (onChange) => stores.observe({ orderBy: 'name' }, onChange),
    [stores],
  );
}

/** Changes the server refused or that collided, for the account screen. */
export function useSyncProblems(): SyncProblem[] | undefined {
  const { store } = useWorkspace();
  return useLiveValue<SyncProblem[]>((onChange) => observeSyncProblems(store, onChange), [store]);
}

/** Conflicts with other devices waiting for the user, oldest first. */
export function useConflicts(): SyncConflict[] | undefined {
  const { conflicts } = useWorkspace();
  return useLiveValue<SyncConflict[]>((onChange) => conflicts.observe(onChange), [conflicts]);
}

/**
 * The recipes of the day (uids), or null when every recipe should be shown.
 * `undefined` while it is being decided. Asked again when the number of
 * recipes changes, never on each render.
 */
export function useDailySelection(recipeCount: number | undefined): string[] | null | undefined {
  const { recipes } = useWorkspace();
  const [state, setState] = useState<{ count: number; uids: string[] | null } | null>(null);

  useEffect(() => {
    if (recipeCount === undefined) return;
    let active = true;
    void recipes
      .dailySelection()
      .then((uids) => {
        if (active) setState({ count: recipeCount, uids });
      })
      // The local store can close under a pending read (sign-out): nothing to show then.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [recipes, recipeCount]);

  return state && state.count === recipeCount ? state.uids : undefined;
}

/**
 * Where to load the picture of each given recipe from: the copy kept on this
 * device when there is one (new picture not uploaded yet, or offline), the
 * server otherwise. Recipes without a picture are absent from the map.
 *
 * `size: 'full'` is for the screens that show the picture large: when the
 * only copy on the device is the reduced one and there is a connection, the
 * full picture is asked to the server (OFFLINE_STRATEGY §2).
 */
export function useRecipeImageSources(
  recipes: ReadonlyArray<Pick<LocalRecipe, 'uid' | 'image'>>,
  options: { size?: 'card' | 'full' } = {},
): Map<string, string> {
  const { recipes: repository } = useWorkspace();
  const network = useNetwork();
  const preferRemote = options.size === 'full' && network.connected && network.serverReachable;
  const images = useLiveValue<LocalImageRow[]>(
    (onChange) => repository.observeImages(onChange),
    [repository],
  );
  // Object URLs by image uid; each is revoked when its image stops being shown.
  const urls = useRef(new Map<string, string>());
  const [sources, setSources] = useState<Map<string, string>>(() => new Map());

  useEffect(() => {
    const cache = urls.current;
    const next = new Map<string, string>();
    const used = new Set<string>();
    for (const recipe of recipes) {
      const found = images ? pickLocalImage(recipe, images) : null;
      const local = found?.status === 'cached' && preferRemote && recipe.image ? null : found;
      if (local && typeof URL.createObjectURL === 'function') {
        let url = cache.get(local.uid);
        if (!url) {
          url = URL.createObjectURL(local.blob);
          cache.set(local.uid, url);
        }
        used.add(local.uid);
        next.set(recipe.uid, url);
      } else if (recipe.image) {
        next.set(recipe.uid, resolveMediaUrl(recipe.image.url));
      }
    }
    for (const [uid, url] of cache) {
      if (!used.has(uid)) {
        URL.revokeObjectURL(url);
        cache.delete(uid);
      }
    }
    setSources((previous) => {
      if (
        previous.size === next.size &&
        [...next].every(([key, url]) => previous.get(key) === url)
      ) {
        return previous;
      }
      return next;
    });
  }, [recipes, images, preferRemote]);

  useEffect(() => {
    const cache = urls.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, []);

  return sources;
}
