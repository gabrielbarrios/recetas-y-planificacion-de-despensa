/**
 * Storage contract every platform adapter implements (Dexie on web, in-memory
 * in tests, SQLite on Android if Phase 7 calls for it). docs/OFFLINE_STRATEGY.md §3.
 */

export const LOCAL_TABLES = [
  'recipes',
  'savedRecipes',
  'savedRecipeCopies',
  'ingredients',
  'units',
  'mealTypes',
  'stores',
  'plans',
  'planDrafts',
  'shoppingLists',
  'shoppingListItems',
  'images',
  'outbox',
  'conflicts',
  'meta',
] as const;

export type TableName = (typeof LOCAL_TABLES)[number];

/** Primary key field of each table. Everything is keyed by `uid` except these. */
export const TABLE_PRIMARY_KEYS: Partial<Record<TableName, string>> = {
  outbox: 'opId',
  conflicts: 'opId',
  meta: 'key',
};

export function primaryKeyOf(table: TableName): string {
  return TABLE_PRIMARY_KEYS[table] ?? 'uid';
}

/**
 * Fields adapters must index per table (besides the primary key) so that
 * `where` and `orderBy` in a QuerySpec can use them.
 */
export const TABLE_INDEXES: Record<TableName, readonly string[]> = {
  recipes: ['name', 'updatedAt', 'syncState', 'deletedAt'],
  savedRecipes: ['recipeUid', 'syncState', 'deletedAt'],
  savedRecipeCopies: ['name'],
  ingredients: ['name', 'scope', 'syncState', 'deletedAt'],
  units: ['name', 'scope', 'syncState', 'deletedAt'],
  mealTypes: ['sortOrder'],
  stores: ['name', 'syncState', 'deletedAt'],
  plans: ['startDate', 'endDate', 'syncState', 'deletedAt'],
  planDrafts: [],
  shoppingLists: ['planUid', 'syncState', 'deletedAt'],
  shoppingListItems: ['listUid', 'sortOrder', 'syncState', 'deletedAt'],
  images: ['recipeUid', 'status'],
  outbox: ['createdAt', 'status', 'uid', 'entity'],
  conflicts: ['uid', 'detectedAt'],
  meta: [],
};

export type IndexableValue = string | number;

export interface QuerySpec {
  /** Equality filters on indexed fields. All must match. */
  where?: Record<string, IndexableValue>;
  /** Indexed field to sort by. Defaults to the primary key. */
  orderBy?: string;
  direction?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  /** Soft-deleted rows (deletedAt != null) are skipped unless this is true. */
  includeDeleted?: boolean;
}

export type Unsubscribe = () => void;

/**
 * Contract of a local database. Every adapter passes the same suites
 * (`runLocalStoreContract` here, the extended one under `tests/contract`).
 *
 * Transactions:
 * - `transaction(tables, work)` is all-or-nothing: if `work` rejects (or
 *   throws before its first await) none of its writes exist afterwards;
 *   otherwise all of them are committed at once and observers see only the
 *   committed result.
 * - `work` may await anything, not only store calls (a timer, a computation):
 *   the transaction stays open until the promise it returned settles. Never
 *   await the network inside one.
 * - Inside `work`, use the `tx` it receives. Only the declared tables can be
 *   read or written; anything else rejects.
 * - `tx.transaction(...)` is a savepoint, not a new transaction. Its tables
 *   must be a subset of the outer ones. If the nested work rejects, exactly
 *   the writes made inside it are undone and the error reaches the caller,
 *   who may catch it and go on: the outer transaction is still usable.
 *   Nested transactions run one at a time (await each before the next).
 * - Calls made on the root store from inside `work` join the running
 *   transaction (they behave as calls on `tx`). Adapters need an async
 *   context for this (Dexie zones; AsyncLocalStorage for the memory adapter,
 *   so only under Node): it is a safety net, not the way to write code.
 * - Transactions on the same store never interleave; calls from outside wait
 *   for the open transaction and see only committed data.
 *
 * Values are stored by structured clone: rows read back are copies, and
 * binary values (Blob, ArrayBuffer) are kept as they are.
 */
export interface LocalStore {
  get<T>(table: TableName, key: string): Promise<T | undefined>;
  query<T>(table: TableName, spec?: QuerySpec): Promise<T[]>;
  count(table: TableName, spec?: QuerySpec): Promise<number>;
  /** Inserts or replaces by primary key. */
  put<T>(table: TableName, record: T): Promise<void>;
  /** Removes the row physically. Soft deletes are a `put` with deletedAt set. */
  delete(table: TableName, key: string): Promise<void>;
  /**
   * Runs `work` atomically over the given tables: either every write inside
   * is committed or none is.
   */
  transaction<R>(tables: TableName[], work: (tx: LocalStore) => Promise<R>): Promise<R>;
  /**
   * Calls `onChange` with the current result and again after every committed
   * change that may affect it.
   */
  observe<T>(table: TableName, spec: QuerySpec, onChange: (rows: T[]) => void): Unsubscribe;
  /** Closes the store. */
  close(): Promise<void>;
  /** Deletes the whole database of this account. */
  destroy(): Promise<void>;
}

/** Row shape of the `meta` table. */
export interface MetaRow<T = unknown> {
  key: string;
  value: T;
}

export const META_KEYS = {
  cursor: 'sync.cursor',
  lastSyncedAt: 'sync.lastSyncedAt',
  initialSyncDone: 'sync.initialDone',
  catalogVersion: 'catalog.version',
  catalogFetchedAt: 'catalog.fetchedAt',
  /** `{ date: 'YYYY-MM-DD', uids: string[] }`: the six recipes of the day (OFFLINE_STRATEGY §10). */
  dailyRecipes: 'recipes.dailySelection',
  /** `{ date, page }`: first page of today's initial selection of Buscar (OFFLINE_STRATEGY §10). */
  dailySearch: 'search.dailySelection',
  /** `[{ recipeUid, name }]`: saved recipes that stopped being available, not yet told to the user. */
  savedUnavailable: 'savedRecipes.unavailable',
  /**
   * Set while a download from cursor 0 is replacing the synced data (after
   * 410 CURSOR_EXPIRED or on request). Survives a restart: the download
   * starts over until it completes.
   */
  fullResync: 'sync.fullResync',
} as const;

/** Local database name for an account (one database per user). */
export function localDatabaseName(userId: number | string): string {
  return `despensa-${userId}`;
}
