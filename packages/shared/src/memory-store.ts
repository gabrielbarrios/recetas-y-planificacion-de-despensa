import type { LocalStore, QuerySpec, TableName, Unsubscribe } from './local-store';
import { LOCAL_TABLES, primaryKeyOf } from './local-store';
import { applyQuerySpec } from './query';

type Tables = Map<TableName, Map<string, unknown>>;

interface Observer {
  table: TableName;
  notify: () => void;
}

/** Deep copy of the JSON-like data a store holds (no DOM or Node typings needed). */
function clone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  // Blobs, buffers and other non-plain objects are immutable for our purposes:
  // IndexedDB stores them as they are, and so does this adapter.
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) copy[key] = clone(item);
  return copy as T;
}

/** Where a call comes from: the transaction (and savepoint) it was issued in. */
interface TransactionContext {
  owner: object;
  view: LocalStore;
  closed: boolean;
}

interface AsyncContext<T> {
  run<R>(value: T, work: () => R): R;
  getStore(): T | undefined;
}

/**
 * Node's AsyncLocalStorage, when the runtime has it (tests, tooling). It lets
 * calls on the root store made from inside a transaction callback join that
 * transaction, as Dexie's zones do. Looked up at run time so that no bundler
 * ever sees a Node import; without it those calls wait for the transaction to
 * end (see the contract in local-store.ts).
 */
function createAsyncContext(): AsyncContext<TransactionContext> | null {
  try {
    const runtime = globalThis as {
      process?: { getBuiltinModule?: (id: string) => unknown };
    };
    const hooks = runtime.process?.getBuiltinModule?.('node:async_hooks') as
      { AsyncLocalStorage?: new () => AsyncContext<TransactionContext> } | undefined;
    return hooks?.AsyncLocalStorage ? new hooks.AsyncLocalStorage() : null;
  } catch {
    return null;
  }
}

const asyncContext = createAsyncContext();

function emptyTables(): Tables {
  const tables: Tables = new Map();
  for (const name of LOCAL_TABLES) tables.set(name, new Map());
  return tables;
}

function copyTables(source: Tables): Tables {
  const copy: Tables = new Map();
  for (const [name, rows] of source) copy.set(name, new Map(rows));
  return copy;
}

/**
 * In-memory LocalStore. Same contract as the Dexie adapter (see
 * `runLocalStoreContract`); used by unit tests and as a reference
 * implementation. Rows are cloned on the way in and out, like IndexedDB does.
 */
export class MemoryLocalStore implements LocalStore {
  private tables: Tables = emptyTables();
  private observers = new Set<Observer>();
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;

  get<T>(table: TableName, key: string): Promise<T | undefined> {
    const joined = this.joinedTransaction();
    if (joined) return joined.get<T>(table, key);
    return this.enqueue(async () => this.readRow<T>(this.tables, table, key));
  }

  query<T>(table: TableName, spec?: QuerySpec): Promise<T[]> {
    const joined = this.joinedTransaction();
    if (joined) return joined.query<T>(table, spec);
    return this.enqueue(async () => this.readRows<T>(this.tables, table, spec));
  }

  count(table: TableName, spec?: QuerySpec): Promise<number> {
    const joined = this.joinedTransaction();
    if (joined) return joined.count(table, spec);
    return this.enqueue(async () => this.readRows(this.tables, table, spec).length);
  }

  put<T>(table: TableName, record: T): Promise<void> {
    const joined = this.joinedTransaction();
    if (joined) return joined.put(table, record);
    return this.enqueue(async () => {
      this.writeRow(this.tables, table, record);
      this.notify(new Set([table]));
    });
  }

  delete(table: TableName, key: string): Promise<void> {
    const joined = this.joinedTransaction();
    if (joined) return joined.delete(table, key);
    return this.enqueue(async () => {
      this.rowsOf(this.tables, table).delete(key);
      this.notify(new Set([table]));
    });
  }

  transaction<R>(tables: TableName[], work: (tx: LocalStore) => Promise<R>): Promise<R> {
    const joined = this.joinedTransaction();
    if (joined) return joined.transaction(tables, work);
    return this.enqueue(async () => {
      // Work on a copy; swap it in only if `work` resolves.
      const draft = copyTables(this.tables);
      const touched = new Set<TableName>();
      const view = this.createTransactionView(draft, new Set(tables), touched);
      const result = await this.runInContext(view, work);
      this.tables = draft;
      this.notify(touched);
      return result;
    });
  }

  observe<T>(table: TableName, spec: QuerySpec, onChange: (rows: T[]) => void): Unsubscribe {
    let active = true;
    const observer: Observer = {
      table,
      notify: () => {
        if (active) onChange(this.readRows<T>(this.tables, table, spec));
      },
    };
    this.observers.add(observer);
    // First emission is asynchronous, like a live query.
    void this.enqueue(async () => observer.notify());
    return () => {
      active = false;
      this.observers.delete(observer);
    };
  }

  async close(): Promise<void> {
    await this.enqueue(async () => {
      this.closed = true;
      this.observers.clear();
    }, true);
  }

  async destroy(): Promise<void> {
    await this.enqueue(async () => {
      this.tables = emptyTables();
      this.closed = true;
      this.observers.clear();
    }, true);
  }

  // -------------------------------------------------------------------------

  /** The transaction the current call was issued in, if it is one of this store's. */
  private joinedTransaction(): LocalStore | null {
    const context = asyncContext?.getStore();
    return context && context.owner === this && !context.closed ? context.view : null;
  }

  /** Runs `work` so that root-store calls made inside it reach `view`. */
  private async runInContext<R>(
    view: LocalStore,
    work: (tx: LocalStore) => Promise<R>,
  ): Promise<R> {
    if (!asyncContext) return work(view);
    const context: TransactionContext = { owner: this, view, closed: false };
    try {
      return await asyncContext.run(context, () => work(view));
    } finally {
      // Work left running after the transaction ended no longer belongs to it.
      context.closed = true;
    }
  }

  /** Serializes top-level operations so a transaction never interleaves with others. */
  private enqueue<R>(task: () => Promise<R>, allowWhenClosed = false): Promise<R> {
    const run = this.queue.then(() => {
      if (this.closed && !allowWhenClosed) throw new Error('The local store is closed.');
      return task();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private createTransactionView(
    draft: Tables,
    scope: Set<TableName>,
    touched: Set<TableName>,
  ): LocalStore {
    const assertInScope = (table: TableName) => {
      if (!scope.has(table)) {
        throw new Error(`Table "${table}" is not part of this transaction.`);
      }
    };
    const view: LocalStore = {
      get: async <T>(table: TableName, key: string) => {
        assertInScope(table);
        return this.readRow<T>(draft, table, key);
      },
      query: async <T>(table: TableName, spec?: QuerySpec) => {
        assertInScope(table);
        return this.readRows<T>(draft, table, spec);
      },
      count: async (table, spec) => {
        assertInScope(table);
        return this.readRows(draft, table, spec).length;
      },
      put: async (table, record) => {
        assertInScope(table);
        this.writeRow(draft, table, record);
        touched.add(table);
      },
      delete: async (table, key) => {
        assertInScope(table);
        this.rowsOf(draft, table).delete(key);
        touched.add(table);
      },
      transaction: async (tables, work) => {
        for (const table of tables) assertInScope(table);
        // Savepoint: the nested work writes on its own copy of the tables it
        // declared; the copy replaces the outer draft only if the work resolves.
        const nestedScope = new Set(tables);
        const nestedTouched = new Set<TableName>();
        const snapshot = new Map<TableName, Map<string, unknown>>();
        for (const table of nestedScope) snapshot.set(table, new Map(this.rowsOf(draft, table)));
        const nested = this.createTransactionView(draft, nestedScope, nestedTouched);
        try {
          const result = await this.runInContext(nested, work);
          for (const table of nestedTouched) touched.add(table);
          return result;
        } catch (error) {
          for (const [table, rows] of snapshot) draft.set(table, rows);
          throw error;
        }
      },
      observe: () => {
        throw new Error('observe() is not available inside a transaction.');
      },
      close: async () => {
        throw new Error('close() is not available inside a transaction.');
      },
      destroy: async () => {
        throw new Error('destroy() is not available inside a transaction.');
      },
    };
    return view;
  }

  private rowsOf(tables: Tables, table: TableName): Map<string, unknown> {
    const rows = tables.get(table);
    if (!rows) throw new Error(`Unknown table "${table}".`);
    return rows;
  }

  private readRow<T>(tables: Tables, table: TableName, key: string): T | undefined {
    const row = this.rowsOf(tables, table).get(key);
    return row === undefined ? undefined : (clone(row) as T);
  }

  private readRows<T>(tables: Tables, table: TableName, spec?: QuerySpec): T[] {
    const rows = [...this.rowsOf(tables, table).values()] as T[];
    return applyQuerySpec(table, rows, spec).map((row) => clone(row));
  }

  private writeRow(tables: Tables, table: TableName, record: unknown): void {
    const keyField = primaryKeyOf(table);
    const key = (record as Record<string, unknown>)[keyField];
    if (typeof key !== 'string' || key === '') {
      throw new Error(`Records of "${table}" need a non-empty string "${keyField}".`);
    }
    this.rowsOf(tables, table).set(key, clone(record));
  }

  private notify(tables: Set<TableName>): void {
    for (const observer of this.observers) {
      if (tables.has(observer.table)) observer.notify();
    }
  }
}
