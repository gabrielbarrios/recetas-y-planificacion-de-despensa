'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SharedListSummary } from '@despensa/types';
import { isNetworkError } from '../api/errors';
import {
  SharedListController,
  type SharedListState,
  type ToggleOutcome,
} from '../shared-list/shared-list-controller';
import { useSyncStatus, useWorkspace } from './index';

export type { SharedListState, ToggleOutcome };

const LOADING: SharedListState = { status: 'loading', list: null, stale: false };

/**
 * The shared list of `token` (`/compartida/?t=`): read from the server with
 * the user's session, kept fresh while the page is open. Nothing of it is
 * stored on the device.
 */
export function useSharedList(token: string): {
  state: SharedListState;
  toggle: (itemUid: string, checked: boolean) => Promise<ToggleOutcome>;
  retry: () => void;
} {
  const { sharedLists } = useWorkspace();
  const [controller] = useState(
    () =>
      new SharedListController({
        token,
        api: sharedLists,
        document: typeof document === 'undefined' ? undefined : document,
        window: typeof window === 'undefined' ? undefined : window,
      }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState, () => LOADING);

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  return {
    state,
    toggle: (itemUid, checked) => controller.toggle(itemUid, checked),
    retry: () => {
      void controller.refresh();
    },
  };
}

export type SharedListsIndexState =
  | { status: 'loading' }
  | { status: 'offline' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; lists: SharedListSummary[] };

/** "Compartidas contigo" in Despensa: asked to the server while there is a connection. */
export function useSharedListsIndex(): SharedListsIndexState {
  const { sharedLists } = useWorkspace();
  const { online } = useSyncStatus();
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<
    | { attempt: number; lists: SharedListSummary[] }
    | { attempt: number; error: 'network' | 'server' }
    | null
  >(null);

  useEffect(() => {
    if (!online) return;
    const abort = new AbortController();
    sharedLists
      .index(abort.signal)
      .then((lists) => {
        if (!abort.signal.aborted) setAnswer({ attempt, lists });
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) {
          setAnswer({ attempt, error: isNetworkError(error) ? 'network' : 'server' });
        }
      });
    return () => abort.abort();
  }, [online, attempt, sharedLists]);

  if (!online) return { status: 'offline' };
  if (!answer || answer.attempt !== attempt) return { status: 'loading' };
  if ('error' in answer) {
    if (answer.error === 'network') return { status: 'offline' };
    return { status: 'error', retry: () => setAttempt((value) => value + 1) };
  }
  return { status: 'ready', lists: answer.lists };
}
