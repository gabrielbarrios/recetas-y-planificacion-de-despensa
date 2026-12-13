export interface NetworkSnapshot {
  /** The device reports a network connection. */
  connected: boolean;
  /** The API answered the last time it was tried (or has not been tried yet). */
  serverReachable: boolean;
}

export type NetworkListener = (snapshot: NetworkSnapshot) => void;

/**
 * Connectivity as the app understands it. `connected` comes from the platform;
 * `serverReachable` is reported by the data layer, because having a network is
 * not the same as reaching the API (captive portals, server down).
 */
export interface NetworkStatus {
  getSnapshot(): NetworkSnapshot;
  /** Shorthand for `connected && serverReachable`. */
  isOnline(): boolean;
  subscribe(listener: NetworkListener): () => void;
  /** Called by the data layer after each request outcome. */
  reportReachability(reachable: boolean): void;
}

/** Browser implementation: `navigator.onLine` plus the online/offline events. */
export function createWebNetworkStatus(): NetworkStatus {
  const listeners = new Set<NetworkListener>();
  const hasWindow = typeof window !== 'undefined';
  let snapshot: NetworkSnapshot = {
    connected: hasWindow ? window.navigator.onLine : true,
    serverReachable: true,
  };
  let attached = false;

  const update = (next: Partial<NetworkSnapshot>) => {
    const merged = { ...snapshot, ...next };
    if (
      merged.connected === snapshot.connected &&
      merged.serverReachable === snapshot.serverReachable
    ) {
      return;
    }
    snapshot = merged;
    for (const listener of listeners) listener(snapshot);
  };

  // A recovered connection deserves a fresh attempt against the server.
  const handleOnline = () => update({ connected: true, serverReachable: true });
  const handleOffline = () => update({ connected: false });

  const attach = () => {
    if (attached || !hasWindow) return;
    attached = true;
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  };

  const detach = () => {
    if (!attached || !hasWindow) return;
    attached = false;
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };

  return {
    getSnapshot: () => {
      // Events can be missed while nobody listens; trust the current reading.
      if (!attached && hasWindow && window.navigator.onLine !== snapshot.connected) {
        snapshot = { ...snapshot, connected: window.navigator.onLine };
      }
      return snapshot;
    },
    isOnline() {
      const current = this.getSnapshot();
      return current.connected && current.serverReachable;
    },
    subscribe(listener) {
      listeners.add(listener);
      attach();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detach();
      };
    },
    reportReachability: (reachable) => update({ serverReachable: reachable }),
  };
}
