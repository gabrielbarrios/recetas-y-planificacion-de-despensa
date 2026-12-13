import type { LocalStore, TableName } from '@despensa/shared';

export type WriteFilter = (table: TableName, record: unknown) => boolean;

/**
 * A view of `tx` whose `put` throws for the writes `shouldFail` picks, as a
 * full disk would. Transactions opened inside it fail the same way.
 */
export function withFailingWrites(
  tx: LocalStore,
  shouldFail: WriteFilter,
  message: string,
): LocalStore {
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'put') {
        return async (table: TableName, record: unknown) => {
          if (shouldFail(table, record)) throw new Error(message);
          return target.put(table, record);
        };
      }
      if (property === 'transaction') {
        return <R>(tables: TableName[], work: (inner: LocalStore) => Promise<R>) =>
          target.transaction(tables, (inner) =>
            work(withFailingWrites(inner, shouldFail, message)),
          );
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}
