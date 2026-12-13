import type { SyncIndicatorState } from './protocol';

export interface SyncIndicatorInput {
  /** Device has a network and the server answered the last time it was tried. */
  online: boolean;
  /** A sync cycle is running right now. */
  syncing: boolean;
  /** Operations waiting to be sent (pending or being sent). */
  pending: number;
  /** Operations the server rejected and that need the user's attention. */
  failed: number;
  /** Unresolved version conflicts. */
  conflicts: number;
  lastSyncedAt: string | null;
}

/**
 * Single state shown by the sync indicator (docs/OFFLINE_STRATEGY.md §8).
 * Priority: conflicts > error > offline > syncing > pending > synced.
 */
export function deriveSyncIndicator(input: SyncIndicatorInput): SyncIndicatorState {
  if (input.conflicts > 0) return { kind: 'conflict', count: input.conflicts };
  if (input.failed > 0) return { kind: 'error', failed: input.failed };
  if (!input.online) return { kind: 'offline', pending: input.pending };
  if (input.syncing) return { kind: 'syncing' };
  if (input.pending > 0) return { kind: 'pending', count: input.pending };
  return { kind: 'synced', lastSyncedAt: input.lastSyncedAt };
}
