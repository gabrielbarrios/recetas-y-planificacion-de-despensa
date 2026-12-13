import type { LocalStore, MetaRow, TableName } from '../local-store';
import { META_KEYS } from '../local-store';
import type {
  ConflictRecord,
  ImageOperationPayload,
  LocalImage,
  LocalRecord,
  OutboxOperation,
  SyncChange,
  SyncChangesPage,
  SyncedResource,
} from './protocol';
import { SYNC_CHANGES_MAX_LIMIT } from './protocol';
import { reconcileDuplicateCustoms, replaceReference, type ReferencedEntity } from './resolution';
import {
  applyShoppingListItems,
  removeShoppingListItems,
  splitShoppingListRecord,
  waitsForParent,
} from './shopping-list';
import { ENTITY_TABLES, SYNC_TABLES } from './tables';

/** Why a cycle has to stop and be tried again later. */
export type SyncRetryReason = 'network' | 'server' | 'auth' | 'rate-limited';

/** What happened to one queued operation when it was sent. */
export type PushOutcome =
  /** 2xx. `record` is the stored resource, or null after a delete. */
  | { kind: 'applied'; record: SyncedResource | null }
  /**
   * 200 with `meta.resolvedTo: "global"`: the custom ingredient or unit already
   * exists in the global catalog. Nothing was created; `entry` is the global
   * one and every local reference has to move to `globalUid`.
   */
  | { kind: 'resolved'; globalUid: string; entry: unknown }
  /** 409 VERSION_CONFLICT. `current` is the server record (null if unknown). */
  | { kind: 'conflict'; current: unknown | null }
  /**
   * The record the change was for no longer exists on the server and the
   * change has no point any more (a mark for a product of a shopping list
   * that was generated again): drop the operation, tell nobody.
   */
  | { kind: 'discarded' }
  /** The server refused the change for good (validation, duplicate, not found…). */
  | { kind: 'rejected'; message: string; code?: string }
  /** Nothing is known about the outcome; send the same operation again later. */
  | { kind: 'retry'; reason: SyncRetryReason; retryAfterMs?: number };

export type PullOutcome =
  | { kind: 'page'; page: SyncChangesPage }
  /** 410 CURSOR_EXPIRED: the client has to download everything again. */
  | { kind: 'cursor-expired' }
  | { kind: 'retry'; reason: SyncRetryReason; retryAfterMs?: number };

/** Network side of the engine. The platform provides it (HTTP on web and Android). */
export interface SyncTransport {
  push(op: OutboxOperation): Promise<PushOutcome>;
  pull(cursor: number, limit: number): Promise<PullOutcome>;
  /**
   * Sends an `image` operation: uploads `image` (action `put`) or removes the
   * picture (action `delete`, `image` is null). Answers `applied` with the
   * record and its new version. A transport without it leaves image
   * operations in the queue.
   */
  pushImage?(op: OutboxOperation, image: LocalImage | null): Promise<PushOutcome>;
}

export interface SyncProgress {
  /** Changes applied so far in this pull. */
  applied: number;
  /** Cursor stored after the last applied page. */
  cursor: number;
}

export interface SyncCycleResult {
  outcome: 'completed' | 'retry';
  reason?: SyncRetryReason;
  retryAfterMs?: number;
  /** Operations confirmed by the server in this cycle. */
  pushed: number;
  /** Operations that ended as conflicts in this cycle. */
  conflicts: number;
  /** Operations the server rejected in this cycle. */
  failed: number;
  /** Changes downloaded and applied in this cycle. */
  pulled: number;
}

/**
 * Settles a version conflict without the user. Called outside any
 * transaction with the operation the server refused and the record it has
 * (null when it did not say). Returns true when it replaced the operation in
 * the outbox with one that can be sent again; false to let the conflict be
 * stored and shown as usual.
 */
export type ConflictResolver = (op: OutboxOperation, current: unknown | null) => Promise<boolean>;

export interface SyncEngineOptions {
  now?: () => string;
  pageSize?: number;
  /**
   * For records that are derived data (the shopping list of a plan): the
   * client computes them again on top of the server's version instead of
   * asking the user which one to keep (OFFLINE_STRATEGY §7).
   */
  resolveConflict?: ConflictResolver;
}

/** Times one record may be recomputed after a conflict within one cycle. */
const MAX_RESOLUTIONS_PER_CYCLE = 3;

type QueuedRecord = LocalRecord<Record<string, unknown>>;
type Retry = { kind: 'retry'; reason: SyncRetryReason; retryAfterMs?: number };

const recordKey = (entity: string, uid: string) => `${entity}:${uid}`;

function byCreation(a: OutboxOperation, b: OutboxOperation): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/**
 * Platform-independent sync cycle (docs/OFFLINE_STRATEGY.md §5-§7): sends the
 * outbox in creation order, then downloads the change feed. It never performs
 * network calls inside a local transaction and never overwrites a record that
 * still has a queued change. The caller guarantees that only one cycle runs
 * at a time for a given database.
 *
 * Image operations travel in the same queue with two differences: one is only
 * sent once no earlier change of its record is left in the queue (the record
 * has to exist on the server first), and when the upload alone fails (server
 * error, upload limit) the rest of the queue and the download still go on.
 *
 * Shopping lists (see `./shopping-list`): a list waits for the queued changes
 * of its plan and a mark for those of its list; the answer to a list brings
 * its products; and a version conflict of a list goes to `resolveConflict`
 * instead of to the user.
 */
export class SyncEngine {
  private readonly now: () => string;
  private readonly pageSize: number;
  private readonly resolveConflict: ConflictResolver | undefined;

  constructor(
    private readonly store: LocalStore,
    private readonly transport: SyncTransport,
    options: SyncEngineOptions = {},
  ) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.pageSize = options.pageSize ?? SYNC_CHANGES_MAX_LIMIT;
    this.resolveConflict = options.resolveConflict;
  }

  /** Push, then pull. Marks the time of the last complete cycle. */
  async runCycle(onProgress?: (progress: SyncProgress) => void): Promise<SyncCycleResult> {
    const result: SyncCycleResult = {
      outcome: 'completed',
      pushed: 0,
      conflicts: 0,
      failed: 0,
      pulled: 0,
    };

    const asRetry = (retry: Retry): SyncCycleResult => ({
      ...result,
      outcome: 'retry',
      reason: retry.reason,
      retryAfterMs: retry.retryAfterMs,
    });

    let pushed = await this.push(result);
    if (pushed.kind === 'retry') return asRetry(pushed);

    const pulled = await this.pull(result, onProgress);
    if (pulled.kind === 'retry') return asRetry(pulled);

    // Changes refused only because another device had created the same custom
    // ingredient or unit can go out now that it has been downloaded.
    const requeued = await this.store.transaction(SYNC_TABLES, (tx) =>
      reconcileDuplicateCustoms(tx),
    );
    if (requeued > 0) {
      result.failed = Math.max(0, result.failed - requeued);
      const again = await this.push(result);
      if (again.kind === 'retry') return asRetry(again);
      pushed = again.deferred ? again : pushed;
    }

    await this.store.transaction(['meta'], async (tx) => {
      await tx.put<MetaRow<string>>('meta', { key: META_KEYS.lastSyncedAt, value: this.now() });
      await tx.put<MetaRow<boolean>>('meta', { key: META_KEYS.initialSyncDone, value: true });
    });
    // Everything else was exchanged; only a picture is left for the next attempt.
    return pushed.deferred ? asRetry(pushed.deferred) : result;
  }

  /**
   * Asks for a complete download on the next cycle: the feed is read again
   * from the start and synced rows the server no longer has are removed. Rows
   * with queued changes are never touched.
   */
  async requestFullResync(): Promise<void> {
    await this.store.put<MetaRow<boolean>>('meta', { key: META_KEYS.fullResync, value: true });
  }

  // ---------------------------------------------------------------------------
  // Push
  // ---------------------------------------------------------------------------

  private async push(result: SyncCycleResult): Promise<{ kind: 'done'; deferred?: Retry } | Retry> {
    const handled = new Set<string>();
    const sendsImages = typeof this.transport.pushImage === 'function';
    const resolutions = new Map<string, number>();
    let deferred: Retry | undefined;

    // Operations queued while the cycle runs are picked up by another pass.
    for (;;) {
      const queue = (await this.store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' }))
        .filter((op) => op.status === 'pending' || op.status === 'sending')
        .filter((op) => sendsImages || op.type !== 'image')
        .filter((op) => !handled.has(op.opId))
        .sort(byCreation);
      if (queue.length === 0) return { kind: 'done', deferred };
      let attempted = 0;

      for (const queued of queue) {
        // Looked at again on the next pass, once what it waits for has been sent.
        if (await waitsForParent(this.store, queued)) continue;
        attempted += 1;
        handled.add(queued.opId);
        const isImage = queued.type === 'image';
        // A picture waits for the changes of its own record, never the other way round.
        if (isImage && (await this.hasEarlierChanges(queued))) continue;

        const op = await this.markSending(queued.opId);
        if (!op) continue; // compacted away since the queue was read

        let outcome: PushOutcome;
        try {
          outcome = isImage ? await this.sendImage(op) : await this.transport.push(op);
        } catch {
          outcome = { kind: 'retry', reason: 'network' };
        }

        if (outcome.kind === 'applied') {
          if (isImage) await this.applyImagePushed(op, outcome.record);
          else if (!(await this.adoptExistingList(op, outcome.record))) {
            await this.applyPushed(op, outcome.record);
          }
          result.pushed += 1;
        } else if (outcome.kind === 'resolved') {
          await this.applyResolved(op, outcome.globalUid, outcome.entry);
          result.pushed += 1;
        } else if (outcome.kind === 'discarded') {
          await this.dropOperation(op);
        } else if (outcome.kind === 'conflict' && !isImage) {
          const settled = await this.settleConflict(op, outcome.current, resolutions);
          if (settled === 'stored') result.conflicts += 1;
          else if (settled === 'later') deferred ??= { kind: 'retry', reason: 'server' };
        } else if (outcome.kind === 'rejected' || outcome.kind === 'conflict') {
          const message =
            outcome.kind === 'rejected' ? outcome.message : 'La receta cambió en otro dispositivo.';
          await this.markFailed(
            op,
            message,
            outcome.kind === 'rejected' ? outcome.code : undefined,
          );
          result.failed += 1;
        } else {
          await this.backToPending(op, outcome.reason);
          const onlyThisUpload =
            isImage && (outcome.reason === 'server' || outcome.reason === 'rate-limited');
          if (!onlyThisUpload) return outcome;
          deferred ??= outcome;
        }
      }
      // Everything left is waiting for something that cannot be sent now.
      if (attempted === 0) return { kind: 'done', deferred };
    }
  }

  /**
   * A version conflict: recomputed by `resolveConflict` when it applies
   * (`resolved`, the new operation goes out on the next pass), stored for the
   * user otherwise (`stored`). `later`: it could not be recomputed now and is
   * tried again on another cycle, still without bothering the user.
   */
  private async settleConflict(
    op: OutboxOperation,
    current: unknown | null,
    resolutions: Map<string, number>,
  ): Promise<'resolved' | 'stored' | 'later'> {
    if (!this.resolveConflict || op.entity !== 'shopping-list') {
      await this.storeConflict(op, current);
      return 'stored';
    }
    const key = recordKey(op.entity, op.uid);
    const count = resolutions.get(key) ?? 0;
    if (count < MAX_RESOLUTIONS_PER_CYCLE) {
      resolutions.set(key, count + 1);
      try {
        if (await this.resolveConflict(op, current)) return 'resolved';
        await this.storeConflict(op, current);
        return 'stored';
      } catch {
        // Falls through: nothing was lost, the same operation waits.
      }
    }
    await this.backToPending(op, 'server');
    return 'later';
  }

  /**
   * The plan already had a list on the server (made on another device) and
   * nothing was written: the answer is that list, under its own uid. The
   * resolver takes it as the list of the plan and, if this device's
   * generation says something else, queues it as a new version of that list.
   */
  private async adoptExistingList(
    op: OutboxOperation,
    record: SyncedResource | null,
  ): Promise<boolean> {
    if (op.entity !== 'shopping-list' || !record || record.uid === op.uid) return false;
    if (!this.resolveConflict) return false;
    try {
      return await this.resolveConflict(op, record);
    } catch {
      return false;
    }
  }

  /** Removes an operation that lost its purpose; the row it was for is left as it is. */
  private async dropOperation(op: OutboxOperation): Promise<void> {
    const table = ENTITY_TABLES[op.entity];
    await this.store.transaction([table, 'outbox'], async (tx) => {
      await tx.delete('outbox', op.opId);
      const others = await this.siblings(tx, op);
      const local = await tx.get<QueuedRecord>(table, op.uid);
      if (local && others.length === 0 && local.syncState === 'pending') {
        await tx.put(table, { ...local, syncState: 'synced' });
      }
    });
  }

  /** True while a change of the same record, queued before `op`, is still in the outbox. */
  private async hasEarlierChanges(op: OutboxOperation): Promise<boolean> {
    const sameRecord = await this.store.query<OutboxOperation>('outbox', {
      where: { uid: op.uid },
    });
    return sameRecord.some(
      (other) =>
        other.entity === op.entity && other.type !== 'image' && other.createdAt < op.createdAt,
    );
  }

  private async sendImage(op: OutboxOperation): Promise<PushOutcome> {
    const payload = op.payload as ImageOperationPayload;
    let image: LocalImage | null = null;
    if (payload.action === 'put') {
      image = (await this.store.get<LocalImage>('images', payload.imageUid)) ?? null;
      if (!image) {
        return { kind: 'rejected', message: 'La foto ya no está guardada en este dispositivo.' };
      }
    }
    // Checked by the caller: only reached with a transport that sends images.
    return this.transport.pushImage!(op, image);
  }

  private markSending(opId: string): Promise<OutboxOperation | undefined> {
    return this.store.transaction(['outbox'], async (tx) => {
      const current = await tx.get<OutboxOperation>('outbox', opId);
      if (!current || (current.status !== 'pending' && current.status !== 'sending'))
        return undefined;
      const sending: OutboxOperation = {
        ...current,
        status: 'sending',
        attempts: current.attempts + 1,
      };
      await tx.put('outbox', sending);
      return sending;
    });
  }

  private async backToPending(op: OutboxOperation, reason: SyncRetryReason): Promise<void> {
    await this.store.transaction(['outbox'], async (tx) => {
      const current = await tx.get<OutboxOperation>('outbox', op.opId);
      if (current) await tx.put('outbox', { ...current, status: 'pending', lastError: reason });
    });
  }

  /** Other changes queued for the same record (image operations aside), oldest first. */
  private async siblings(tx: LocalStore, op: OutboxOperation): Promise<OutboxOperation[]> {
    const sameRecord = await tx.query<OutboxOperation>('outbox', { where: { uid: op.uid } });
    return sameRecord
      .filter(
        (other) => other.opId !== op.opId && other.entity === op.entity && other.type !== 'image',
      )
      .sort(byCreation);
  }

  /** Image operations still queued for a record. */
  private async queuedImages(
    tx: LocalStore,
    entity: string,
    uid: string,
    exceptOpId?: string,
  ): Promise<OutboxOperation[]> {
    const sameRecord = await tx.query<OutboxOperation>('outbox', { where: { uid } });
    return sameRecord.filter(
      (other) => other.entity === entity && other.type === 'image' && other.opId !== exceptOpId,
    );
  }

  /** Stores the server's record; it stays `pending` while a picture of it waits to be sent. */
  private async putConfirmed(
    tx: LocalStore,
    table: TableName,
    entity: string,
    record: SyncedResource,
  ): Promise<void> {
    const images = await this.queuedImages(tx, entity, record.uid);
    await tx.put(table, { ...record, syncState: images.length > 0 ? 'pending' : 'synced' });
  }

  /**
   * The server confirmed the picture. The record comes back with a new version
   * exactly like after any other write: changes still queued are rebased on it.
   */
  private async applyImagePushed(
    op: OutboxOperation,
    record: SyncedResource | null,
  ): Promise<void> {
    const table = ENTITY_TABLES[op.entity];
    const payload = op.payload as ImageOperationPayload;
    await this.store.transaction([table, 'outbox', 'images'], async (tx) => {
      await tx.delete('outbox', op.opId);

      const remoteUrl = (record as { image?: { url?: unknown } | null } | null)?.image?.url;
      const keep = new Set<string>();
      for (const other of await this.queuedImages(tx, op.entity, op.uid)) {
        const queued = other.payload as ImageOperationPayload;
        if (queued.action === 'put') keep.add(queued.imageUid);
      }
      for (const image of await tx.query<LocalImage>('images', { where: { recipeUid: op.uid } })) {
        if (
          payload.action === 'put' &&
          image.uid === payload.imageUid &&
          image.status !== 'superseded'
        ) {
          // Kept as the offline copy of what the server now has.
          await tx.put<LocalImage>('images', {
            ...image,
            status: 'uploaded',
            remoteUrl: typeof remoteUrl === 'string' ? remoteUrl : null,
          });
        } else if (!keep.has(image.uid)) {
          await tx.delete('images', image.uid);
        }
      }

      if (!record) return;
      const newer = await this.siblings(tx, op);
      if (newer.length > 0) {
        for (const other of newer)
          await tx.put('outbox', { ...other, baseVersion: record.version });
        const local = await tx.get<QueuedRecord>(table, op.uid);
        if (local) {
          const image = (record as { image?: unknown }).image ?? null;
          await tx.put(table, { ...local, version: record.version, image });
        }
        return;
      }
      await this.putConfirmed(tx, table, op.entity, record);
    });
  }

  /** The custom entry turned out to be a global one: move every reference to it. */
  private async applyResolved(
    op: OutboxOperation,
    globalUid: string,
    entry: unknown,
  ): Promise<void> {
    const entity = op.entity as ReferencedEntity;
    const table = ENTITY_TABLES[op.entity];
    await this.store.transaction(SYNC_TABLES, async (tx) => {
      const local = await tx.get<QueuedRecord>(table, op.uid);
      const known = await tx.get<Record<string, unknown>>(table, globalUid);
      const global: Record<string, unknown> =
        known ??
        (typeof entry === 'object' && entry !== null
          ? {
              ...(entry as Record<string, unknown>),
              uid: globalUid,
              scope: 'global',
              deletedAt: null,
            }
          : { uid: globalUid, name: local?.name ?? '', scope: 'global', deletedAt: null });
      // This device's catalog may be older than the server's.
      if (!known) await tx.put(table, global);

      await replaceReference(tx, {
        entity,
        fromUid: op.uid,
        toUid: globalUid,
        target: {
          name: String(global.name ?? ''),
          namePlural: typeof global.namePlural === 'string' ? global.namePlural : null,
        },
      });
      await tx.delete('outbox', op.opId);
    });
  }

  private async applyPushed(op: OutboxOperation, record: SyncedResource | null): Promise<void> {
    const table = ENTITY_TABLES[op.entity];
    const isList = op.entity === 'shopping-list';
    const tables: TableName[] = isList ? [table, 'shoppingListItems', 'outbox'] : [table, 'outbox'];
    await this.store.transaction(tables, async (tx) => {
      await tx.delete('outbox', op.opId);
      const newer = await this.siblings(tx, op);
      // The server may answer a creation with a record it already had under
      // another uid (saving a recipe that was saved from another device,
      // API_SPECIFICATION §6): that one takes the place of the local row.
      const adopted = record !== null && record.uid !== op.uid;

      if (newer.length > 0) {
        // The user changed the record again while this operation was in flight:
        // keep the local content and rebase what is still queued on the new version.
        if (record) {
          for (const other of newer) {
            await tx.put('outbox', { ...other, uid: record.uid, baseVersion: record.version });
          }
          const local = await tx.get<QueuedRecord>(table, op.uid);
          if (local) {
            if (adopted) await tx.delete(table, op.uid);
            await tx.put(table, { ...local, uid: record.uid, version: record.version });
          }
        }
        return;
      }

      if (op.type === 'delete' || !record) {
        await tx.delete(table, op.uid);
        return;
      }
      if (adopted) await tx.delete(table, op.uid);
      if (isList) {
        // The answer is the header with its products; each goes to its table.
        const { header, items } = splitShoppingListRecord(record);
        if (adopted) await removeShoppingListItems(tx, op.uid);
        await this.putConfirmed(tx, table, op.entity, header);
        if (items) await applyShoppingListItems(tx, header.uid, items);
        return;
      }
      await this.putConfirmed(tx, table, op.entity, record);
    });
  }

  private async storeConflict(op: OutboxOperation, remote: unknown | null): Promise<void> {
    const table = ENTITY_TABLES[op.entity];
    await this.store.transaction([table, 'outbox', 'conflicts'], async (tx) => {
      const newer = await this.siblings(tx, op);
      // If the user kept editing, the conflict belongs to the newest change.
      const holder = newer.at(-1) ?? op;
      for (const other of [op, ...newer]) {
        if (other.opId !== holder.opId) await tx.delete('outbox', other.opId);
      }
      await tx.put<OutboxOperation>('outbox', {
        ...holder,
        status: 'conflict',
        lastError: 'VERSION_CONFLICT',
      });

      const local = await tx.get<QueuedRecord>(table, op.uid);
      const conflict: ConflictRecord = {
        opId: holder.opId,
        entity: op.entity,
        uid: op.uid,
        local: local ?? holder.payload,
        remote,
        detectedAt: this.now(),
      };
      await tx.put('conflicts', conflict);
      if (local) await tx.put(table, { ...local, syncState: 'conflict' });
    });
  }

  private async markFailed(op: OutboxOperation, message: string, code?: string): Promise<void> {
    await this.store.transaction(['outbox'], async (tx) => {
      const newer = op.type === 'image' ? [] : await this.siblings(tx, op);
      if (newer.length > 0) {
        // A newer change for the same record supersedes the rejected one.
        await tx.delete('outbox', op.opId);
        return;
      }
      await tx.put<OutboxOperation>('outbox', {
        ...op,
        status: 'failed',
        lastError: message,
        lastErrorCode: code,
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Pull
  // ---------------------------------------------------------------------------

  private async pull(
    result: SyncCycleResult,
    onProgress?: (progress: SyncProgress) => void,
  ): Promise<{ kind: 'done' } | Retry> {
    // While a complete download is under way: every record the server sent.
    const full: { downloaded: Set<string> | null } = { downloaded: null };
    const startFullDownload = async () => {
      full.downloaded = new Set();
      await this.store.transaction(['meta'], async (tx) => {
        await tx.put<MetaRow<boolean>>('meta', { key: META_KEYS.fullResync, value: true });
        await tx.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: 0 });
      });
    };
    // Requested, or interrupted last time: it starts over from the beginning.
    const flagged = await this.store.get<MetaRow<boolean>>('meta', META_KEYS.fullResync);
    if (flagged?.value === true) await startFullDownload();

    for (;;) {
      const cursor = (await this.store.get<MetaRow<number>>('meta', META_KEYS.cursor))?.value ?? 0;

      let outcome: PullOutcome;
      try {
        outcome = await this.transport.pull(cursor, this.pageSize);
      } catch {
        outcome = { kind: 'retry', reason: 'network' };
      }

      if (outcome.kind === 'retry') return outcome;
      if (outcome.kind === 'cursor-expired') {
        // 410: the cursor is of no use (API_SPECIFICATION §8). Download
        // everything again; what the server no longer has goes away at the end.
        if (cursor === 0) return { kind: 'retry', reason: 'server' };
        await startFullDownload();
        continue;
      }

      const { page } = outcome;
      await this.applyPage(page);
      const seen = full.downloaded;
      if (seen) for (const change of page.changes) seen.add(recordKey(change.entity, change.uid));
      result.pulled += page.changes.length;
      onProgress?.({ applied: result.pulled, cursor: page.nextCursor });

      // A page that neither advances nor carries changes would loop forever.
      const stalled = page.nextCursor <= cursor && page.changes.length === 0;
      if (!page.hasMore || stalled) {
        if (seen) await this.dropMissing(seen);
        return { kind: 'done' };
      }
    }
  }

  /**
   * End of a complete download: removes the synced rows the server did not
   * send. Rows with a queued operation stay (the change is the user's and has
   * not been sent), and so does anything that is not a synced record, such as
   * the global catalog.
   */
  private async dropMissing(downloaded: ReadonlySet<string>): Promise<void> {
    await this.store.transaction(SYNC_TABLES, async (tx) => {
      const queued = new Set(
        (await tx.query<OutboxOperation>('outbox')).map((op) => recordKey(op.entity, op.uid)),
      );
      for (const [entity, table] of Object.entries(ENTITY_TABLES)) {
        const rows = await tx.query<Partial<QueuedRecord>>(table, { includeDeleted: true });
        for (const row of rows) {
          if (row.syncState !== 'synced' || typeof row.uid !== 'string') continue;
          const key = recordKey(entity, row.uid);
          if (downloaded.has(key) || queued.has(key)) continue;
          await tx.delete(table, row.uid);
          if (entity === 'recipe') {
            const images = await tx.query<LocalImage>('images', { where: { recipeUid: row.uid } });
            for (const image of images) await tx.delete('images', image.uid);
          }
        }
      }
      await tx.delete('meta', META_KEYS.fullResync);
    });
  }

  /** Applies one page and stores its cursor atomically. */
  private async applyPage(page: SyncChangesPage): Promise<void> {
    await this.store.transaction(SYNC_TABLES, async (tx) => {
      const queued = await tx.query<OutboxOperation>('outbox');
      const queuedByRecord = new Map<string, OutboxOperation[]>();
      for (const op of queued) {
        const key = recordKey(op.entity, op.uid);
        queuedByRecord.set(key, [...(queuedByRecord.get(key) ?? []), op]);
      }

      for (const change of page.changes) {
        const table: TableName | undefined = ENTITY_TABLES[change.entity];
        if (!table) continue; // entity from a newer server version

        const queuedOps = queuedByRecord.get(recordKey(change.entity, change.uid)) ?? [];
        const pendingChanges = queuedOps.filter((op) => op.type !== 'image');
        if (pendingChanges.length > 0) {
          // Never overwrite a local change that has not been sent. If it is
          // already a known conflict, keep the newest server version next to it.
          await this.refreshConflicts(tx, pendingChanges, change);
          continue;
        }

        // A product of a list that was generated again here and not sent yet:
        // the local list is newer, and the answer to its PUT brings every product.
        if (change.entity === 'shopping-list-item') {
          const listUid =
            (change.record as { listUid?: unknown } | null)?.listUid ??
            (await tx.get<{ listUid?: unknown }>(table, change.uid))?.listUid;
          const ownList =
            typeof listUid === 'string'
              ? (queuedByRecord.get(recordKey('shopping-list', listUid)) ?? [])
              : [];
          if (ownList.some((op) => op.type === 'upsert')) continue;
        }

        // A queued picture does not protect the content: it has no base version.
        const queuedImages = queuedOps.filter((op) => op.type === 'image');
        if (change.deletedAt !== null || change.record === null) {
          await tx.delete(table, change.uid);
          if (change.entity === 'shopping-list') await removeShoppingListItems(tx, change.uid);
          // Nothing left to attach the picture to.
          for (const op of queuedImages) await tx.delete('outbox', op.opId);
          if (queuedImages.length > 0) {
            const images = await tx.query<LocalImage>('images', {
              where: { recipeUid: change.uid },
            });
            for (const image of images) await tx.delete('images', image.uid);
          }
        } else {
          // The feed carries the header of a list; its products are changes of their own.
          const record =
            change.entity === 'shopping-list'
              ? splitShoppingListRecord(change.record).header
              : change.record;
          await tx.put(table, {
            ...record,
            syncState: queuedImages.length > 0 ? 'pending' : 'synced',
          });
        }
      }

      await tx.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: page.nextCursor });
    });
  }

  private async refreshConflicts(
    tx: LocalStore,
    ops: OutboxOperation[],
    change: SyncChange,
  ): Promise<void> {
    for (const op of ops) {
      if (op.status !== 'conflict') continue;
      const conflict = await tx.get<ConflictRecord>('conflicts', op.opId);
      if (!conflict) continue;
      // A deletion keeps what was known of the record and adds the version and
      // the date of the deletion: the resolution needs both.
      const known =
        typeof conflict.remote === 'object' && conflict.remote !== null ? conflict.remote : {};
      const remote =
        change.deletedAt !== null || change.record === null
          ? { ...known, uid: change.uid, version: change.version, deletedAt: change.deletedAt }
          : change.record;
      await tx.put<ConflictRecord>('conflicts', { ...conflict, remote });
    }
  }
}
