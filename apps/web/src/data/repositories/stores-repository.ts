import { normalizeName, type LocalRecord, type LocalStore } from '@despensa/shared';
import type { StoreData, StoreInput } from '@despensa/types';
import { storeDataSchema } from '@despensa/validation';
import { SyncedRepository, type SyncedRepositoryOptions } from './synced-repository';

export type LocalStoreRecord = LocalRecord<StoreData>;

/** The user already has a store with that name (same rule as the server's 409 DUPLICATE). */
export class DuplicateStoreNameError extends Error {
  override readonly name = 'DuplicateStoreNameError';

  constructor(readonly storeName: string) {
    super(`A store named "${storeName}" already exists.`);
  }
}

/** Stores ("tiendas") of the signed-in user. Reference implementation of a synced entity. */
export class StoresRepository extends SyncedRepository<StoreData> {
  constructor(options: Omit<SyncedRepositoryOptions, 'entity'>) {
    super({ ...options, entity: 'store' });
  }

  /** Stores ordered by name, as the UI lists them. */
  async listByName(): Promise<LocalStoreRecord[]> {
    // Same order as GET /stores: by name ignoring case and accents, then by name.
    const stores = await this.list({ orderBy: 'name' });
    const keyed = stores.map((store) => ({ store, key: normalizeName(store.name) }));
    keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return keyed.map((entry) => entry.store);
  }

  /** Validates with the shared schema (throws ZodError) and creates the store. */
  async add(input: StoreInput): Promise<LocalStoreRecord> {
    const data = storeDataSchema.parse(input);
    await this.assertNameIsFree(data.name);
    return this.create(data);
  }

  async rename(uid: string, input: StoreInput): Promise<LocalStoreRecord> {
    const data = storeDataSchema.parse(input);
    await this.assertNameIsFree(data.name, uid);
    return this.update(uid, data);
  }

  /** Looks a store up ignoring case, accents and extra spaces. */
  async findByName(
    name: string,
    source: LocalStore = this.store,
  ): Promise<LocalStoreRecord | undefined> {
    const wanted = normalizeName(name);
    const stores = await source.query<LocalStoreRecord>(this.table);
    return stores.find((store) => normalizeName(store.name) === wanted);
  }

  /**
   * Inside the caller's transaction: the store `ref` points at, creating it
   * when it is a new name. A name the user already has resolves to that
   * store. null when `ref` points at a store that was deleted: the line is
   * left without a store, which is also how the server reads it.
   */
  async resolveWithin(
    tx: LocalStore,
    ref: { uid: string; name?: string } | { name: string },
  ): Promise<LocalStoreRecord | null> {
    if ('uid' in ref) {
      const store = await tx.get<LocalStoreRecord>(this.table, ref.uid);
      return store && store.deletedAt === null ? store : null;
    }
    const existing = await this.findByName(ref.name, tx);
    if (existing) return existing;
    return this.createWithin(tx, storeDataSchema.parse({ name: ref.name }));
  }

  private async assertNameIsFree(name: string, exceptUid?: string): Promise<void> {
    const existing = await this.findByName(name);
    if (existing && existing.uid !== exceptUid) throw new DuplicateStoreNameError(existing.name);
  }
}
