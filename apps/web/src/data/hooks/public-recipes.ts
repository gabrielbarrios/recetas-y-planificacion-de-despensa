'use client';

import type { Recipe } from '@despensa/types';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { isApiError } from '../api/errors';
import type { LocalRecipe } from '../local/records';
import {
  toRemoteError,
  type PublicRecipeSearch,
  type PublicSearchState,
  type RemoteError,
} from '../search/public-recipe-search';
import { useSyncStatus, useWorkspace } from './index';
import { useLiveValue } from './live';

/**
 * The user's copies of other people's recipes, by the uid of the original:
 * what marks a public recipe as already saved. `undefined` while loading.
 */
export function useRecipeCopies(): ReadonlyMap<string, LocalRecipe> | undefined {
  const { recipes } = useWorkspace();
  return useLiveValue<ReadonlyMap<string, LocalRecipe>>(
    (onChange) => recipes.observeCopies(onChange),
    [recipes],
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
  | { status: 'found'; recipe: Recipe }
  /** The server says it does not exist or is not public any more. */
  | { status: 'unavailable' }
  /** There is no connection to ask for it. */
  | { status: 'offline' }
  | { status: 'error'; error: RemoteError; retry: () => void };

type Remote =
  | { uid: string; attempt: number; status: 'ok'; recipe: Recipe }
  | { uid: string; attempt: number; status: 'missing' }
  | { uid: string; attempt: number; status: 'error'; error: RemoteError };

/**
 * A recipe of somebody else (TASKS 3.7), asked to the API. Nothing of it is
 * kept on the device: saving it makes a copy of one's own instead.
 */
export function usePublicRecipe(uid: string | null): PublicRecipeLookup {
  const { publicRecipes } = useWorkspace();
  const { online } = useSyncStatus();
  const [attempt, setAttempt] = useState(0);
  const [remote, setRemote] = useState<Remote | null>(null);

  useEffect(() => {
    if (!uid || !online) return;
    const abort = new AbortController();
    publicRecipes
      .get(uid, abort.signal)
      .then((recipe) => {
        if (!abort.signal.aborted) setRemote({ uid, attempt, status: 'ok', recipe });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        if (isApiError(error) && error.status === 404) {
          setRemote({ uid, attempt, status: 'missing' });
        } else {
          setRemote({ uid, attempt, status: 'error', error: toRemoteError(error) });
        }
      });
    return () => abort.abort();
  }, [uid, online, attempt, publicRecipes]);

  return useMemo<PublicRecipeLookup>(() => {
    if (!uid) return { status: 'unavailable' };
    if (!online) return { status: 'offline' };
    // An answer for another recipe, or from before a retry, says nothing about this one.
    const answer = remote && remote.uid === uid && remote.attempt === attempt ? remote : null;
    if (answer?.status === 'missing') return { status: 'unavailable' };
    if (answer?.status === 'ok') return { status: 'found', recipe: answer.recipe };
    if (answer?.status === 'error') {
      return {
        status: 'error',
        error: answer.error,
        retry: () => setAttempt((current) => current + 1),
      };
    }
    return { status: 'loading' };
  }, [uid, remote, attempt, online]);
}
