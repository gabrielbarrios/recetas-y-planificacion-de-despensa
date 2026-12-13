'use client';

import type { Recipe } from '@despensa/types';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { isApiError } from '../api/errors';
import type { LocalRecipe, SavedLocalRecipe, UnavailableSavedNotice } from '../local/records';
import {
  toRemoteError,
  type PublicRecipeSearch,
  type PublicSearchState,
  type RemoteError,
} from '../search/public-recipe-search';
import { useSyncStatus, useWorkspace } from './index';
import { useLiveValue } from './live';
import { useRecipes } from './recipes';

/** Recipes of other people saved on this device, most recently saved first. */
export function useSavedRecipes(): SavedLocalRecipe[] | undefined {
  const { savedRecipes } = useWorkspace();
  return useLiveValue<SavedLocalRecipe[]>(
    (onChange) => savedRecipes.observeSaved(onChange),
    [savedRecipes],
  );
}

/** Uids of the saved recipes, sent or not: what the cards of Buscar mark. */
export function useSavedRecipeUids(): ReadonlySet<string> | undefined {
  const { savedRecipes } = useWorkspace();
  return useLiveValue<ReadonlySet<string>>(
    (onChange) => savedRecipes.observeSavedUids(onChange),
    [savedRecipes],
  );
}

/** A recipe of the Recetas section: one of the user's own, or one saved (`savedUid` set). */
export type LibraryRecipe = LocalRecipe & { savedUid?: string; unavailable?: boolean };

/**
 * Everything the Recetas section lists (decision Q-08): the user's recipes and
 * the ones saved from other people, newest first. `undefined` while loading.
 */
export function useLibraryRecipes(): LibraryRecipe[] | undefined {
  const own = useRecipes();
  const saved = useSavedRecipes();
  return useMemo(() => {
    if (!own || !saved) return undefined;
    const all: LibraryRecipe[] = [...own, ...saved];
    return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }, [own, saved]);
}

/** Saved recipes that stopped being available and the user has not been told about. */
export function useUnavailableSavedNotices(): UnavailableSavedNotice[] | undefined {
  const { savedRecipes } = useWorkspace();
  return useLiveValue<UnavailableSavedNotice[]>(
    (onChange) => savedRecipes.observeUnavailable(onChange),
    [savedRecipes],
  );
}

/**
 * The Buscar section (TASKS 3.6). `active` is false while there is no
 * connection: nothing is asked then, and whatever is pending is asked when it
 * comes back.
 */
export function usePublicRecipeSearch(active: boolean): {
  state: PublicSearchState;
  search: PublicRecipeSearch;
} {
  const { publicSearch } = useWorkspace();
  const state = useSyncExternalStore(
    publicSearch.subscribe,
    publicSearch.getState,
    publicSearch.getState,
  );
  useEffect(() => {
    if (!active) return;
    publicSearch.start();
    return () => publicSearch.pause();
  }, [active, publicSearch]);
  return { state, search: publicSearch };
}

export type PublicRecipeLookup =
  | { status: 'loading' }
  /** `fromDevice`: shown from the saved copy (offline, or the server has not answered). */
  | { status: 'found'; recipe: Recipe; isSaved: boolean; isPending: boolean; fromDevice: boolean }
  /** The server says it does not exist or is not public any more. */
  | { status: 'unavailable'; isSaved: boolean; name: string | null }
  /** Not saved and there is no connection to ask for it. */
  | { status: 'offline' }
  | { status: 'error'; error: RemoteError; retry: () => void };

type Remote =
  | { uid: string; attempt: number; status: 'ok'; recipe: Recipe }
  | { uid: string; attempt: number; status: 'missing' }
  | { uid: string; attempt: number; status: 'error'; error: RemoteError };

/**
 * A recipe of somebody else (TASKS 3.7): asked to the API while there is a
 * connection, read from the saved copy otherwise. A saved one is painted from
 * the device at once and replaced by the server's answer, which also refreshes
 * the copy.
 */
export function usePublicRecipe(uid: string | null): PublicRecipeLookup {
  const { publicRecipes, savedRecipes } = useWorkspace();
  const { online } = useSyncStatus();
  const saved = useSavedRecipes();
  const [attempt, setAttempt] = useState(0);
  const [remote, setRemote] = useState<Remote | null>(null);

  useEffect(() => {
    if (!uid || !online) return;
    const abort = new AbortController();
    publicRecipes
      .get(uid, abort.signal)
      .then((recipe) => {
        if (abort.signal.aborted) return;
        setRemote({ uid, attempt, status: 'ok', recipe });
        void savedRecipes.refreshCopy(recipe).catch(() => undefined);
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        if (isApiError(error) && error.status === 404) {
          setRemote({ uid, attempt, status: 'missing' });
          // A saved one: its content leaves the device now, not at the next sync.
          void savedRecipes.markUnavailable(uid).catch(() => undefined);
        } else {
          setRemote({ uid, attempt, status: 'error', error: toRemoteError(error) });
        }
      });
    return () => abort.abort();
  }, [uid, online, attempt, publicRecipes, savedRecipes]);

  return useMemo<PublicRecipeLookup>(() => {
    if (!uid) return { status: 'unavailable', isSaved: false, name: null };
    if (!saved) return { status: 'loading' };
    const copy = saved.find((item) => item.uid === uid);
    // An answer for another recipe, or from before a retry, says nothing about this one.
    const answer = remote && remote.uid === uid && remote.attempt === attempt ? remote : null;

    if (online && answer?.status === 'missing') {
      return { status: 'unavailable', isSaved: copy !== undefined, name: copy?.name ?? null };
    }
    if (online && answer?.status === 'ok') {
      return {
        status: 'found',
        recipe: answer.recipe,
        isSaved: copy !== undefined,
        isPending: copy?.syncState === 'pending',
        fromDevice: false,
      };
    }
    if (copy?.unavailable) return { status: 'unavailable', isSaved: true, name: copy.name };
    if (copy) {
      return {
        status: 'found',
        recipe: copy,
        isSaved: true,
        isPending: copy.syncState === 'pending',
        fromDevice: true,
      };
    }
    if (!online) return { status: 'offline' };
    if (answer?.status === 'error') {
      return {
        status: 'error',
        error: answer.error,
        retry: () => setAttempt((current) => current + 1),
      };
    }
    return { status: 'loading' };
  }, [uid, saved, remote, attempt, online]);
}
