import {
  ENTITY_TABLES,
  createMonotonicClock,
  planEnqueue,
  type EntityName,
  type LocalRecord,
  type LocalStore,
  type OutboxOperation,
  type QuerySpec,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';

export interface SyncedRepositoryOptions {
  store: LocalStore;
  entity: EntityName;
  /** Called after each committed local change; the sync engine listens to it. */
  onLocalChange?: () => void;
  newId?: () => string;
  /** Must never return the same value twice (queue order depends on it). */
  now?: () => string;
}

/** Clock of every local write of this runtime: queue order depends on it never repeating. */
export const localClock = createMonotonicClock();

/**
 * Single write path for synced entities (ARCHITECTURE D-04, OFFLINE_STRATEGY §4):
 * every change is saved locally as `pending` and queued in the outbox within
 * one local transaction. The network is the sync engine's business.
 *
 * `TData` is the editable content of the entity: exactly what travels in
 * `WriteEnvelope.data`. `TLocal` is what the device keeps for it, when that is
 * more than the payload (names copied next to references, local-only fields).
 *
 * The `…Within` methods take part in a transaction opened by the caller, so
 * several entities can change together (a recipe and the ingredient it
 * introduces). The caller declares `tables` and calls `notifyChange()` once
 * the transaction has committed.
 */
export class SyncedRepository<TData extends object, TLocal extends object = TData> {
  protected readonly store: LocalStore;
  protected readonly table: TableName;
  readonly entity: EntityName;
  private readonly onLocalChange: () => void;
  protected readonly newId: () => string;
  protected readonly now: () => string;

  constructor(options: SyncedRepositoryOptions) {
    this.store = options.store;
    this.entity = options.entity;
    this.table = ENTITY_TABLES[options.entity];
    this.onLocalChange = options.onLocalChange ?? (() => undefined);
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? localClock;
  }

  /** Tables a write of this entity touches. */
  get tables(): TableName[] {
    return [this.table, 'outbox', 'conflicts'];
  }

  /** Tells the sync engine that something was committed. */
  notifyChange(): void {
    this.onLocalChange();
  }

  get(uid: string): Promise<LocalRecord<TLocal> | undefined> {
    return this.store.get<LocalRecord<TLocal>>(this.table, uid);
  }

  /** Live rows; soft-deleted ones are skipped unless the spec asks for them. */
  list(spec?: QuerySpec): Promise<LocalRecord<TLocal>[]> {
    return this.store.query<LocalRecord<TLocal>>(this.table, spec);
  }

  observe(spec: QuerySpec, onChange: (rows: LocalRecord<TLocal>[]) => void): Unsubscribe {
    return this.store.observe<LocalRecord<TLocal>>(this.table, spec, onChange);
  }

  /** Creates the record. Returns it as stored on the device. */
  async create(data: TData): Promise<LocalRecord<TLocal>> {
    const record = await this.store.transaction(this.tables, (tx) => this.createWithin(tx, data));
    this.onLocalChange();
    return record;
  }

  /** Replaces the content of an existing record. */
  async update(uid: string, data: TData): Promise<LocalRecord<TLocal>> {
    const record = await this.store.transaction(this.tables, (tx) =>
      this.updateWithin(tx, uid, data),
    );
    this.onLocalChange();
    return record;
  }

  /**
   * Soft-deletes the record and queues the deletion. A record that never
   * reached the server simply disappears, together with its queued creation.
   */
  async remove(uid: string): Promise<void> {
    const changed = await this.store.transaction(this.tables, (tx) => this.removeWithin(tx, uid));
    if (changed) this.onLocalChange();
  }

  createWithin(
    tx: LocalStore,
    data: TData,
    uid: string = this.newId(),
  ): Promise<LocalRecord<TLocal>> {
    return this.write(tx, uid, data, false);
  }

  updateWithin(tx: LocalStore, uid: string, data: TData): Promise<LocalRecord<TLocal>> {
    return this.write(tx, uid, data, true);
  }

  /** Returns false when there was nothing to delete. */
  async removeWithin(tx: LocalStore, uid: string): Promise<boolean> {
    const existing = await tx.get<LocalRecord<TLocal>>(this.table, uid);
    if (!existing || existing.deletedAt !== null) return false;

    const timestamp = this.now();
    const queued = await this.enqueue(tx, {
      opId: this.newId(),
      entity: this.entity,
      uid,
      type: 'delete',
      baseVersion: existing.version,
      payload: null,
      createdAt: timestamp,
      attempts: 0,
      status: 'pending',
    });

    if (queued) {
      await tx.put(this.table, { ...existing, deletedAt: timestamp, syncState: 'pending' });
    } else {
      await tx.delete(this.table, uid);
    }
    return true;
  }

  /**
   * What the device keeps for `data`. By default the payload itself;
   * repositories whose local row carries more override it.
   */
  protected async toLocal(
    data: TData,
    _existing: LocalRecord<TLocal> | undefined,
    _tx: LocalStore,
  ): Promise<TLocal> {
    return data as unknown as TLocal;
  }

  private async write(
    tx: LocalStore,
    uid: string,
    data: TData,
    mustExist: boolean,
  ): Promise<LocalRecord<TLocal>> {
    const existing = await tx.get<LocalRecord<TLocal>>(this.table, uid);
    if (mustExist && (!existing || existing.deletedAt !== null)) {
      throw new Error(`Cannot update ${this.entity} "${uid}": it does not exist on this device.`);
    }

    const timestamp = this.now();
    const next = {
      ...(await this.toLocal(data, existing, tx)),
      uid,
      // 0 until the server assigns the first version.
      version: existing?.version ?? 0,
      updatedAt: timestamp,
      deletedAt: null,
      syncState: 'pending',
    } as LocalRecord<TLocal>;

    await tx.put(this.table, next);
    await this.enqueue(tx, {
      opId: this.newId(),
      entity: this.entity,
      uid,
      type: 'upsert',
      baseVersion: next.version,
      payload: data,
      createdAt: timestamp,
      attempts: 0,
      status: 'pending',
    });
    return next;
  }

  /** Adds the operation to the outbox, compacting it with what is already queued. */
  protected async enqueue(
    tx: LocalStore,
    incoming: OutboxOperation,
  ): Promise<OutboxOperation | undefined> {
    const queued = (
      await tx.query<OutboxOperation>('outbox', { where: { uid: incoming.uid } })
    ).filter((op) => op.entity === incoming.entity);
    const plan = planEnqueue(queued, incoming);
    for (const opId of plan.remove) {
      await tx.delete('outbox', opId);
      await tx.delete('conflicts', opId); // a replaced operation takes its conflict with it
    }
    if (plan.put) await tx.put('outbox', plan.put);
    return plan.put;
  }
}
