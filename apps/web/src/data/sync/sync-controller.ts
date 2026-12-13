import {
  ENTITY_TABLES,
  META_KEYS,
  SYNC_TABLES,
  deriveSyncIndicator,
  nextRetryDelayMs,
  type ImageOperationPayload,
  type LocalImage,
  type LocalStore,
  type LocalSyncState,
  type MetaRow,
  type OutboxOperation,
  type SyncCycleResult,
  type SyncEngine,
  type SyncIndicatorState,
  type SyncProgress,
} from '@despensa/shared';
import type { AppLifecycle, NetworkStatus, RunExclusive } from '@/platform';
import { removeShoppingListOfPlan } from '../repositories/shopping-lists-repository';

export interface SyncStatus {
  indicator: SyncIndicatorState;
  /** Changes waiting to be sent. */
  pending: number;
  /** Changes the server rejected. */
  failed: number;
  /** Changes that collided with another device. */
  conflicts: number;
  lastSyncedAt: string | null;
  syncing: boolean;
  online: boolean;
}

export interface SyncControllerOptions {
  store: LocalStore;
  engine: SyncEngine;
  network: NetworkStatus;
  lifecycle: AppLifecycle;
  runExclusive: RunExclusive;
  /** Lock shared by every tab that has this account open. */
  lockName: string;
  /** Wait after a local change before syncing, so a burst of edits travels together. */
  debounceMs?: number;
  /** Period of the foreground sync. */
  intervalMs?: number;
  /**
   * Coming back to the app syncs unless a cycle ended less than this ago, so
   * flipping between tabs does not hammer the server.
   */
  foregroundGapMs?: number;
  /** Runs after each completed cycle (the catalog and saved-recipes refreshes hang from it). */
  afterCycle?: () => void;
}

interface QueuedRow {
  uid: string;
  version: number;
  deletedAt: string | null;
  syncState: LocalSyncState;
}

const FIVE_MINUTES = 5 * 60 * 1000;
const FOREGROUND_GAP = 30 * 1000;

const INITIAL_STATUS: SyncStatus = {
  indicator: { kind: 'synced', lastSyncedAt: null },
  pending: 0,
  failed: 0,
  conflicts: 0,
  lastSyncedAt: null,
  syncing: false,
  online: true,
};

/**
 * Decides when the sync cycle runs and publishes its state
 * (OFFLINE_STRATEGY §5 and §8). Triggers: start, connection recovered, local
 * change (debounced), every five minutes in the foreground, coming back to
 * the foreground and on demand. One cycle at a time, also across tabs: every
 * tab of the account asks for the same lock, and what the cycle of one tab
 * writes reaches the others through the live queries of the local database.
 *
 * A cycle that could not finish (no network, server error) is tried again
 * after 2 s, 4 s, 8 s… up to 5 min; recovering the connection forgets the
 * wait and syncs at once.
 */
export class SyncController {
  private status: SyncStatus = INITIAL_STATUS;
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: Array<() => void> = [];
  private started = false;
  private stopped = false;

  private running: Promise<SyncCycleResult> | null = null;
  private rerunRequested = false;
  private failedAttempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCycleAt = 0;

  private counts = { pending: 0, failed: 0, conflicts: 0 };
  private lastSyncedAt: string | null = null;
  private syncing = false;

  constructor(private readonly options: SyncControllerOptions) {}

  // --- Observable state ------------------------------------------------------

  getStatus = (): SyncStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // --- Lifecycle -------------------------------------------------------------

  /** Starts observing the local queue and the triggers, and runs a first cycle. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    const { store, network, lifecycle } = this.options;

    this.cleanups.push(
      store.observe<OutboxOperation>('outbox', {}, (ops) => {
        this.counts = {
          ...this.counts,
          pending: ops.filter((op) => op.status === 'pending' || op.status === 'sending').length,
          failed: ops.filter((op) => op.status === 'failed').length,
        };
        this.publish();
      }),
      store.observe('conflicts', {}, (rows) => {
        this.counts = { ...this.counts, conflicts: rows.length };
        this.publish();
      }),
      store.observe<MetaRow>('meta', {}, (rows) => {
        const row = rows.find((item) => item.key === META_KEYS.lastSyncedAt);
        this.lastSyncedAt = typeof row?.value === 'string' ? row.value : null;
        this.publish();
      }),
    );

    let wasOnline = network.isOnline();
    this.cleanups.push(
      network.subscribe(() => {
        const online = network.isOnline();
        this.publish();
        if (online && !wasOnline) {
          // Back online: forget the backoff and sync right away.
          this.clearRetry();
          this.failedAttempts = 0;
          void this.requestSync();
        }
        wasOnline = online;
      }),
    );

    const interval = this.options.intervalMs ?? FIVE_MINUTES;
    const timer = setInterval(() => {
      if (lifecycle.isForeground()) void this.requestSync();
    }, interval);
    this.cleanups.push(() => clearInterval(timer));
    const gap = Math.min(interval, this.options.foregroundGapMs ?? FOREGROUND_GAP);
    this.cleanups.push(
      lifecycle.subscribe((foreground) => {
        // Back in front of the user: another device may have changed things
        // meanwhile, and a retry that was waiting has no reason to keep waiting.
        if (foreground && Date.now() - this.lastCycleAt >= gap) void this.requestSync();
      }),
    );

    this.publish();
    void this.requestSync();
  }

  stop(): void {
    this.started = false;
    this.stopped = true;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.clearRetry();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
  }

  /** Resolves once no cycle is running (used before closing the database). */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  // --- Triggers --------------------------------------------------------------

  /** A repository committed a local change. */
  notifyLocalChange = (): void => {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.requestSync();
    }, this.options.debounceMs ?? 1000);
  };

  /**
   * Runs a cycle now (or joins the one in progress and asks for another pass).
   * Never rejects: the outcome says whether everything was exchanged.
   */
  requestSync(onProgress?: (progress: SyncProgress) => void): Promise<SyncCycleResult> {
    if (this.running) {
      this.rerunRequested = true;
      return this.running;
    }
    this.clearRetry();
    this.running = this.runCycles(onProgress).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Puts the rejected changes back in the queue and syncs. */
  async retryFailed(): Promise<SyncCycleResult> {
    const { store } = this.options;
    await store.transaction(['outbox'], async (tx) => {
      const failed = await tx.query<OutboxOperation>('outbox', { where: { status: 'failed' } });
      for (const op of failed) {
        // attempts back to 0: the server answered, so the outcome is known and
        // a later edit may replace this operation.
        await tx.put<OutboxOperation>('outbox', {
          ...op,
          status: 'pending',
          attempts: 0,
          lastError: undefined,
          lastErrorCode: undefined,
        });
      }
    });
    return this.requestSync();
  }

  /** Puts one rejected change back in the queue and syncs. The others stay as they are. */
  async retry(opId: string): Promise<SyncCycleResult> {
    const { store } = this.options;
    await store.transaction(['outbox'], async (tx) => {
      const op = await tx.get<OutboxOperation>('outbox', opId);
      if (!op || op.status !== 'failed') return;
      await tx.put<OutboxOperation>('outbox', {
        ...op,
        status: 'pending',
        attempts: 0,
        lastError: undefined,
        lastErrorCode: undefined,
      });
    });
    return this.requestSync();
  }

  /**
   * Gives up on a change the server refused (or that collided): the operation
   * leaves the queue and the device goes back to what the server has. A record
   * that never reached the server disappears; any other is downloaded again.
   */
  async discard(opId: string): Promise<void> {
    const { store, engine } = this.options;
    const needsDownload = await store.transaction(SYNC_TABLES, async (tx) => {
      const op = await tx.get<OutboxOperation>('outbox', opId);
      if (!op || (op.status !== 'failed' && op.status !== 'conflict')) return false;
      await tx.delete('outbox', opId);
      await tx.delete('conflicts', opId);

      const table = ENTITY_TABLES[op.entity];
      const row = await tx.get<QueuedRow>(table, op.uid);
      const others = (await tx.query<OutboxOperation>('outbox', { where: { uid: op.uid } })).filter(
        (other) => other.entity === op.entity,
      );

      if (op.type === 'image') {
        const payload = op.payload as ImageOperationPayload;
        if (payload.action === 'put') await tx.delete('images', payload.imageUid);
      }
      if (!row) return false;
      if (row.version === 0 && op.type !== 'image') {
        // Never existed on the server: nothing to go back to.
        await tx.delete(table, op.uid);
        // A plan takes its shopping list with it.
        if (op.entity === 'pantry-plan') await removeShoppingListOfPlan(tx, op.uid);
        for (const other of others) await tx.delete('outbox', other.opId);
        const images = await tx.query<LocalImage>('images', { where: { recipeUid: op.uid } });
        for (const image of images) await tx.delete('images', image.uid);
        return false;
      }
      if (others.length === 0) await tx.put(table, { ...row, syncState: 'synced' });
      return row.version > 0;
    });
    if (needsDownload) await engine.requestFullResync();
    void this.requestSync();
  }

  // --- Internals -------------------------------------------------------------

  private async runCycles(onProgress?: (progress: SyncProgress) => void): Promise<SyncCycleResult> {
    const { engine, network, runExclusive, lockName } = this.options;
    let result: SyncCycleResult;

    do {
      this.rerunRequested = false;
      if (!network.getSnapshot().connected) {
        result = {
          outcome: 'retry',
          reason: 'network',
          pushed: 0,
          conflicts: 0,
          failed: 0,
          pulled: 0,
        };
        break;
      }

      this.setSyncing(true);
      try {
        result = await runExclusive(lockName, () => engine.runCycle(onProgress));
      } catch {
        // Local database error (closed mid-cycle, quota). Treat it as a failed attempt.
        result = {
          outcome: 'retry',
          reason: 'server',
          pushed: 0,
          conflicts: 0,
          failed: 0,
          pulled: 0,
        };
      } finally {
        this.lastCycleAt = Date.now();
        this.setSyncing(false);
      }
    } while (this.rerunRequested && result.outcome === 'completed' && !this.stopped);

    if (result.outcome === 'completed') {
      this.failedAttempts = 0;
      if (!this.stopped) this.options.afterCycle?.();
    } else if (this.started && result.reason !== 'auth') {
      // Without a valid session there is nothing to retry: the session layer takes over.
      this.failedAttempts += 1;
      this.scheduleRetry(result.retryAfterMs ?? nextRetryDelayMs(this.failedAttempts));
    }
    return result;
  }

  private scheduleRetry(delayMs: number): void {
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.requestSync();
    }, delayMs);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private setSyncing(value: boolean): void {
    this.syncing = value;
    this.publish();
  }

  private publish(): void {
    const online = this.options.network.isOnline();
    const next: SyncStatus = {
      indicator: deriveSyncIndicator({
        online,
        syncing: this.syncing,
        pending: this.counts.pending,
        failed: this.counts.failed,
        conflicts: this.counts.conflicts,
        lastSyncedAt: this.lastSyncedAt,
      }),
      ...this.counts,
      lastSyncedAt: this.lastSyncedAt,
      syncing: this.syncing,
      online,
    };
    if (JSON.stringify(next) === JSON.stringify(this.status)) return;
    this.status = next;
    for (const listener of this.listeners) listener();
  }
}
