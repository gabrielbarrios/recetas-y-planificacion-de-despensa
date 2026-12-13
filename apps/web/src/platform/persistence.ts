/**
 * Asks the browser not to evict the local database under storage pressure
 * (OFFLINE_STRATEGY §12). Best effort: the answer does not change app behavior.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
