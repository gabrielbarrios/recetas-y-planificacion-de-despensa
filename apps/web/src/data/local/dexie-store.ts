import Dexie, { liveQuery, type Table } from 'dexie';
import {
  LOCAL_TABLES,
  TABLE_INDEXES,
  applyQuerySpec,
  localDatabaseName,
  primaryKeyOf,
  type IndexableValue,
  type LocalStore,
  type QuerySpec,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';

/** Bump together with a new `version(n).stores(...)` block when the schema changes. */
const SCHEMA_VERSION = 1;

/** Dexie schema derived from the shared table definitions: "<primaryKey>, <index>, …". */
export function buildDexieSchema(): Record<TableName, string> {
  const schema = {} as Record<TableName, string>;
  for (const table of LOCAL_TABLES) {
    schema[table] = [primaryKeyOf(table), ...TABLE_INDEXES[table]].join(', ');
  }
  return schema;
}

/** Longest a transaction may wait for work that is not a database request. */
const TRANSACTION_WAIT_MS = 10 * 60 * 1000;

type DexieTransaction = NonNullable<typeof Dexie.currentTransaction>;

interface UndoEntry {
  table: TableName;
  key: string;
  /** Row before the write; undefined when there was none. */
  previous: unknown;
}

/**
 * LocalStore on IndexedDB through Dexie (ARCHITECTURE D-05). One database per
 * account. Reads fetch candidate rows through an index when the query has an
 * equality filter and then go through the shared `applyQuerySpec`, so results
 * match every other adapter exactly.
 *
 * Transactions follow the contract documented in `LocalStore`:
 * - `work` receives a view bound to the IndexedDB transaction, so its calls
 *   reach that transaction whatever the code in between awaited.
 * - IndexedDB commits a transaction as soon as it has nothing to do, which
 *   would split in two any work that awaits a timer or a computation. The
 *   transaction is kept alive (`Dexie.waitFor`) until the work settles.
 * - A nested transaction is a savepoint with its own undo log, not a Dexie
 *   sub-transaction (whose failure would abort the outer one for good).
 * - Calls on the store itself made inside the work are routed to the view of
 *   the running transaction (Dexie tracks it across awaits).
 */
export class DexieLocalStore implements LocalStore {
  private readonly db: Dexie;
  /** Innermost open scope (transaction or savepoint) of each running transaction. */
  private readonly scopes = new WeakMap<DexieTransaction, TransactionScope>();

  constructor(readonly databaseName: string) {
    this.db = new Dexie(databaseName);
    this.db.version(SCHEMA_VERSION).stores(buildDexieSchema());
  }

  static forUser(userId: number | string): DexieLocalStore {
    return new DexieLocalStore(localDatabaseName(userId));
  }

  async get<T>(table: TableName, key: string): Promise<T | undefined> {
    const scope = this.currentScope();
    if (scope) return scope.get<T>(table, key);
    return (await this.db.table<T, string>(table).get(key)) ?? undefined;
  }

  async query<T>(table: TableName, spec: QuerySpec = {}): Promise<T[]> {
    const scope = this.currentScope();
    if (scope) return scope.query<T>(table, spec);
    return applyQuerySpec(table, await candidates<T>(this.db.table<T, string>(table), spec), spec);
  }

  async count(table: TableName, spec: QuerySpec = {}): Promise<number> {
    return (await this.query(table, spec)).length;
  }

  async put<T>(table: TableName, record: T): Promise<void> {
    const scope = this.currentScope();
    if (scope) return scope.put(table, record);
    await this.db.table<T, string>(table).put(record);
  }

  async delete(table: TableName, key: string): Promise<void> {
    const scope = this.currentScope();
    if (scope) return scope.delete(table, key);
    await this.db.table<unknown, string>(table).delete(key);
  }

  transaction<R>(tables: TableName[], work: (tx: LocalStore) => Promise<R>): Promise<R> {
    const scope = this.currentScope();
    if (scope) return scope.transaction(tables, work);

    // The callback must be a native async function: that is how Dexie knows it
    // has to keep its zone across `await`.
    return this.db.transaction('rw', tables, async (transaction) => {
      const root = new TransactionScope(transaction, new Set(tables), null, this.scopes);
      this.scopes.set(transaction, root);
      const running = (async () => work(root))();
      return Dexie.waitFor(running, TRANSACTION_WAIT_MS);
    });
  }

  observe<T>(table: TableName, spec: QuerySpec, onChange: (rows: T[]) => void): Unsubscribe {
    const subscription = liveQuery(() => this.query<T>(table, spec)).subscribe({
      next: onChange,
      error: () => {
        // The database was closed or deleted (sign-out); nothing left to observe.
      },
    });
    return () => subscription.unsubscribe();
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async destroy(): Promise<void> {
    this.db.close();
    await Dexie.delete(this.databaseName);
  }

  /** Scope of the transaction this call is being made in, when it is one of ours. */
  private currentScope(): TransactionScope | null {
    const transaction = Dexie.currentTransaction;
    return transaction ? (this.scopes.get(transaction) ?? null) : null;
  }
}

function candidates<T>(source: Table<T, string>, spec: QuerySpec): Promise<T[]> {
  const indexed = new Set<string>([
    primaryKeyOf(source.name as TableName),
    ...TABLE_INDEXES[source.name as TableName],
  ]);
  const filter = Object.entries(spec.where ?? {}).find(([field]) => indexed.has(field)) as
    [string, IndexableValue] | undefined;
  return filter ? source.where(filter[0]).equals(filter[1]).toArray() : source.toArray();
}

/**
 * What `work` receives: the store as seen from inside one transaction. The
 * root scope relies on IndexedDB to roll back; a savepoint (nested scope)
 * records what each of its writes replaced so it can undo exactly those.
 */
class TransactionScope implements LocalStore {
  private readonly undo: UndoEntry[] | null;

  constructor(
    private readonly idb: DexieTransaction,
    private readonly tables: ReadonlySet<TableName>,
    private readonly parent: TransactionScope | null,
    private readonly scopes: WeakMap<DexieTransaction, TransactionScope>,
  ) {
    this.undo = parent ? [] : null;
  }

  async get<T>(table: TableName, key: string): Promise<T | undefined> {
    return (await this.table<T>(table).get(key)) ?? undefined;
  }

  async query<T>(table: TableName, spec: QuerySpec = {}): Promise<T[]> {
    return applyQuerySpec(table, await candidates<T>(this.table<T>(table), spec), spec);
  }

  async count(table: TableName, spec: QuerySpec = {}): Promise<number> {
    return (await this.query(table, spec)).length;
  }

  async put<T>(table: TableName, record: T): Promise<void> {
    const source = this.table<T>(table);
    const key = (record as Record<string, unknown>)[primaryKeyOf(table)];
    if (this.undo && typeof key === 'string') {
      this.undo.push({ table, key, previous: await source.get(key) });
    }
    await source.put(record);
  }

  async delete(table: TableName, key: string): Promise<void> {
    const source = this.table<unknown>(table);
    if (this.undo) this.undo.push({ table, key, previous: await source.get(key) });
    await source.delete(key);
  }

  async transaction<R>(tables: TableName[], work: (tx: LocalStore) => Promise<R>): Promise<R> {
    for (const table of tables) this.assertInScope(table);
    const savepoint = new TransactionScope(this.idb, new Set(tables), this, this.scopes);
    this.scopes.set(this.idb, savepoint);
    try {
      const result = await work(savepoint);
      // Committed into this scope: if it is rolled back later, so are they.
      if (this.undo && savepoint.undo) this.undo.push(...savepoint.undo);
      return result;
    } catch (error) {
      await savepoint.rollback();
      throw error;
    } finally {
      this.scopes.set(this.idb, this);
    }
  }

  observe(): Unsubscribe {
    throw new Error('observe() is not available inside a transaction.');
  }

  async close(): Promise<void> {
    throw new Error('close() is not available inside a transaction.');
  }

  async destroy(): Promise<void> {
    throw new Error('destroy() is not available inside a transaction.');
  }

  private async rollback(): Promise<void> {
    for (const entry of (this.undo ?? []).slice().reverse()) {
      const source = this.idb.table<unknown, string>(entry.table);
      if (entry.previous === undefined) await source.delete(entry.key);
      else await source.put(entry.previous);
    }
  }

  private assertInScope(table: TableName): void {
    if (!this.tables.has(table)) {
      throw new Error(`Table "${table}" is not part of this transaction.`);
    }
  }

  private table<T>(table: TableName): Table<T, string> {
    this.assertInScope(table);
    return this.idb.table<T, string>(table);
  }
}

/** Deletes the local database of an account without opening it. */
export async function deleteLocalDatabase(userId: number | string): Promise<void> {
  await Dexie.delete(localDatabaseName(userId));
}
