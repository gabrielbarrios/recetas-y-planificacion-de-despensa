'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { NetworkSnapshot } from '@/platform';
import { getPlatform } from '@/platform';
import { getServices } from '../services';
import type { SessionManager, SessionState, Workspace } from '../session/session-manager';
import type { SyncStatus } from '../sync/sync-controller';

const LOADING: SessionState = { status: 'loading' };
const ONLINE: NetworkSnapshot = { connected: true, serverReachable: true };

/** The session manager. Client only: services are created on first use in the browser. */
export function useSessionManager(): SessionManager {
  return getServices().session;
}

/** Current session state; `loading` during prerender and until bootstrap decides. */
export function useSessionState(): SessionState {
  const subscribe = useCallback(
    (listener: () => void) => getServices().session.subscribe(listener),
    [],
  );
  return useSyncExternalStore(
    subscribe,
    () => getServices().session.getState(),
    () => LOADING,
  );
}

/** The open account. Only for screens rendered behind the session guard. */
export function useWorkspace(): Workspace {
  const state = useSessionState();
  if (state.status !== 'ready') {
    throw new Error('useWorkspace() needs an open session; render it inside the app area.');
  }
  return state.workspace;
}

/** Live sync state of the open account. */
export function useSyncStatus(): SyncStatus {
  const { sync } = useWorkspace();
  return useSyncExternalStore(sync.subscribe, sync.getStatus, sync.getStatus);
}

/** Device connectivity and server reachability. */
export function useNetwork(): NetworkSnapshot {
  const subscribe = useCallback(
    (listener: () => void) => getPlatform().network.subscribe(listener),
    [],
  );
  return useSyncExternalStore(
    subscribe,
    () => getPlatform().network.getSnapshot(),
    () => ONLINE,
  );
}
