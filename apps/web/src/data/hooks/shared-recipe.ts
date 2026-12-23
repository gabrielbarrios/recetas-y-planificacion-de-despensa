'use client';

import { isShareToken } from '@despensa/shared';
import type { SharedRecipe } from '@despensa/types';
import { useEffect, useMemo, useState } from 'react';
import { isApiError, isNetworkError } from '../api/errors';
import { toRemoteError, type RemoteError } from '../search/public-recipe-search';
import { getServices } from '../services';
import { useNetwork } from './index';

export type SharedRecipeLookup =
  | { status: 'loading' }
  | { status: 'found'; shared: SharedRecipe }
  /** The token is malformed, revoked or never existed. */
  | { status: 'unavailable' }
  /** There is no connection to ask for it. */
  | { status: 'offline'; retry: () => void }
  | { status: 'error'; error: RemoteError; retry: () => void };

type Answer =
  | { key: string; status: 'ok'; shared: SharedRecipe }
  | { key: string; status: 'missing' }
  | { key: string; status: 'offline' }
  | { key: string; status: 'error'; error: RemoteError };

/**
 * The recipe behind a shared link (`/receta-compartida/?t=`), read from the
 * server: without a session for visitors, with it for signed-in users (then
 * the answer says whether it is theirs and which copy of it they have).
 * Nothing of it is stored on the device. `signedIn` null: the session is not
 * decided yet, nothing is asked.
 */
export function useSharedRecipe(token: string, signedIn: boolean | null): SharedRecipeLookup {
  const network = useNetwork();
  const connected = network.connected;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const valid = isShareToken(token);
  // An answer for another token, session or attempt says nothing about this one.
  const key = `${token}|${signedIn}|${attempt}`;

  useEffect(() => {
    if (!valid || !connected || signedIn === null) return;
    const abort = new AbortController();
    getServices()
      .sharedRecipes.get(token, { signedIn, signal: abort.signal })
      .then((shared) => {
        if (!abort.signal.aborted) setAnswer({ key, status: 'ok', shared });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        if (isApiError(error) && error.status === 404) setAnswer({ key, status: 'missing' });
        else if (isNetworkError(error)) setAnswer({ key, status: 'offline' });
        else setAnswer({ key, status: 'error', error: toRemoteError(error) });
      });
    return () => abort.abort();
  }, [token, signedIn, valid, connected, key]);

  return useMemo<SharedRecipeLookup>(() => {
    const retry = () => setAttempt((current) => current + 1);
    if (!valid) return { status: 'unavailable' };
    if (signedIn === null) return { status: 'loading' };
    const current = answer?.key === key ? answer : null;
    if (current?.status === 'ok') return { status: 'found', shared: current.shared };
    if (current?.status === 'missing') return { status: 'unavailable' };
    if (!connected || current?.status === 'offline') return { status: 'offline', retry };
    if (current?.status === 'error') return { status: 'error', error: current.error, retry };
    return { status: 'loading' };
  }, [valid, signedIn, answer, key, connected]);
}
