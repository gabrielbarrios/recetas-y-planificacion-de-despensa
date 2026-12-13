/** Runs `task` while holding a named lock; tasks with the same name never overlap. */
export type RunExclusive = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/** Fallback when Web Locks are unavailable: exclusive within this tab only. */
export function createInMemoryLocks(): RunExclusive {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(name: string, task: () => Promise<T>): Promise<T> => {
    const previous = tails.get(name) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(name, tail);
    void tail.then(() => {
      if (tails.get(name) === tail) tails.delete(name);
    });
    return run;
  };
}

/**
 * Web Locks coordinate every tab of the same origin, so only one of them syncs
 * or rotates the refresh token at a time (OFFLINE_STRATEGY §5). Browsers
 * without the API fall back to a per-tab lock.
 */
export function createWebLocks(): RunExclusive {
  const fallback = createInMemoryLocks();
  return <T>(name: string, task: () => Promise<T>): Promise<T> => {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) return fallback(name, task);
    return locks.request(name, async () => task()) as Promise<T>;
  };
}
