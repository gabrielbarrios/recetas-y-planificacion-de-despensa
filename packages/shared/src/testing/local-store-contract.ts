import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalStore } from '../local-store';

// The package compiles without DOM or Node typings; timers exist in every runtime.
declare function setTimeout(handler: (...args: never[]) => void, timeoutMs: number): unknown;

interface StoreRow {
  uid: string;
  name: string;
  syncState: string;
  deletedAt: string | null;
}

function row(uid: string, name: string, extra: Partial<StoreRow> = {}): StoreRow {
  return { uid, name, syncState: 'synced', deletedAt: null, ...extra };
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(() => resolve(), ms);
  });
}

/** Waits until `read()` satisfies `check`, or fails after `timeoutMs`. */
async function waitFor<T>(
  read: () => T,
  check: (value: T) => boolean,
  timeoutMs = 2000,
): Promise<T> {
  const startedAt = Date.now();
  for (;;) {
    const value = read();
    if (check(value)) return value;
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(
        `Condition not met within ${timeoutMs} ms. Last value: ${JSON.stringify(value)}`,
      );
    }
    await sleep(5);
  }
}

/**
 * Behavior every LocalStore adapter must have. Each adapter's test file calls
 * this with a factory that returns a fresh, empty store.
 */
export function runLocalStoreContract(
  adapterName: string,
  createStore: () => LocalStore | Promise<LocalStore>,
): void {
  describe(`LocalStore contract · ${adapterName}`, () => {
    let store: LocalStore;

    beforeEach(async () => {
      store = await createStore();
    });

    afterEach(async () => {
      await store.destroy();
    });

    describe('get / put / delete', () => {
      it('returns undefined for a missing key', async () => {
        expect(await store.get('stores', 'missing')).toBeUndefined();
      });

      it('stores and reads back a record by its primary key', async () => {
        await store.put('stores', row('a', 'Mercado'));
        expect(await store.get('stores', 'a')).toEqual(row('a', 'Mercado'));
      });

      it('replaces the record with the same primary key', async () => {
        await store.put('stores', row('a', 'Mercado'));
        await store.put('stores', row('a', 'Súper'));
        expect(await store.get<StoreRow>('stores', 'a')).toMatchObject({ name: 'Súper' });
        expect(await store.count('stores')).toBe(1);
      });

      it('uses the table-specific primary key (outbox: opId, meta: key)', async () => {
        await store.put('outbox', {
          opId: 'op-1',
          uid: 'a',
          createdAt: '2026-01-01T00:00:00.000Z',
        });
        await store.put('meta', { key: 'sync.cursor', value: 42 });
        expect(await store.get('outbox', 'op-1')).toMatchObject({ uid: 'a' });
        expect(await store.get('meta', 'sync.cursor')).toEqual({ key: 'sync.cursor', value: 42 });
      });

      it('removes a record physically', async () => {
        await store.put('stores', row('a', 'Mercado'));
        await store.delete('stores', 'a');
        expect(await store.get('stores', 'a')).toBeUndefined();
        expect(await store.count('stores', { includeDeleted: true })).toBe(0);
      });

      it('does not fail when deleting a missing key', async () => {
        await expect(store.delete('stores', 'missing')).resolves.toBeUndefined();
      });

      it('does not share object identity with the caller', async () => {
        const original = row('a', 'Mercado');
        await store.put('stores', original);
        original.name = 'Changed after put';
        const read = await store.get<StoreRow>('stores', 'a');
        expect(read?.name).toBe('Mercado');
        if (read) read.name = 'Changed after get';
        expect(await store.get<StoreRow>('stores', 'a')).toMatchObject({ name: 'Mercado' });
      });

      it('keeps tables isolated from each other', async () => {
        await store.put('stores', row('a', 'Mercado'));
        expect(await store.get('recipes', 'a')).toBeUndefined();
        expect(await store.count('recipes')).toBe(0);
      });
    });

    describe('query / count', () => {
      beforeEach(async () => {
        await store.put('stores', row('1', 'Carnicería', { syncState: 'pending' }));
        await store.put('stores', row('2', 'Aurrera'));
        await store.put('stores', row('3', 'Mercado', { syncState: 'pending' }));
        await store.put('stores', row('4', 'Borrada', { deletedAt: '2026-12-07T18:00:00.000Z' }));
      });

      it('orders by primary key by default and skips soft-deleted rows', async () => {
        const rows = await store.query<StoreRow>('stores');
        expect(rows.map((item) => item.uid)).toEqual(['1', '2', '3']);
      });

      it('includes soft-deleted rows only when asked', async () => {
        const rows = await store.query<StoreRow>('stores', { includeDeleted: true });
        expect(rows.map((item) => item.uid)).toEqual(['1', '2', '3', '4']);
        expect(await store.count('stores')).toBe(3);
        expect(await store.count('stores', { includeDeleted: true })).toBe(4);
      });

      it('orders by an indexed field in both directions', async () => {
        const ascending = await store.query<StoreRow>('stores', { orderBy: 'name' });
        expect(ascending.map((item) => item.name)).toEqual(['Aurrera', 'Carnicería', 'Mercado']);
        const descending = await store.query<StoreRow>('stores', {
          orderBy: 'name',
          direction: 'desc',
        });
        expect(descending.map((item) => item.name)).toEqual(['Mercado', 'Carnicería', 'Aurrera']);
      });

      it('filters by equality on indexed fields', async () => {
        const pending = await store.query<StoreRow>('stores', { where: { syncState: 'pending' } });
        expect(pending.map((item) => item.uid)).toEqual(['1', '3']);
        expect(await store.count('stores', { where: { syncState: 'pending' } })).toBe(2);
      });

      it('requires every equality filter to match', async () => {
        const rows = await store.query<StoreRow>('stores', {
          where: { syncState: 'pending', name: 'Mercado' },
        });
        expect(rows.map((item) => item.uid)).toEqual(['3']);
      });

      it('applies offset and limit after filtering and ordering', async () => {
        const page = await store.query<StoreRow>('stores', {
          orderBy: 'name',
          offset: 1,
          limit: 1,
        });
        expect(page.map((item) => item.name)).toEqual(['Carnicería']);
      });

      it('returns an empty list when nothing matches', async () => {
        expect(await store.query('stores', { where: { name: 'Nope' } })).toEqual([]);
      });
    });

    describe('transaction', () => {
      it('commits every write and returns the result of the work', async () => {
        const result = await store.transaction(['stores', 'outbox'], async (tx) => {
          await tx.put('stores', row('a', 'Mercado'));
          await tx.put('outbox', { opId: 'op-1', uid: 'a', createdAt: '2026-01-01T00:00:00.000Z' });
          return 'done';
        });
        expect(result).toBe('done');
        expect(await store.get('stores', 'a')).toBeDefined();
        expect(await store.get('outbox', 'op-1')).toBeDefined();
      });

      it('rolls back every write when the work throws', async () => {
        await store.put('stores', row('kept', 'Aurrera'));
        await expect(
          store.transaction(['stores', 'outbox'], async (tx) => {
            await tx.put('stores', row('a', 'Mercado'));
            await tx.put('outbox', {
              opId: 'op-1',
              uid: 'a',
              createdAt: '2026-01-01T00:00:00.000Z',
            });
            await tx.delete('stores', 'kept');
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        expect(await store.get('stores', 'a')).toBeUndefined();
        expect(await store.get('outbox', 'op-1')).toBeUndefined();
        expect(await store.get('stores', 'kept')).toBeDefined();
      });

      it('reads its own writes inside the transaction', async () => {
        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('a', 'Mercado'));
          expect(await tx.get('stores', 'a')).toMatchObject({ name: 'Mercado' });
          expect(await tx.count('stores')).toBe(1);
          expect(await tx.query('stores', { where: { name: 'Mercado' } })).toHaveLength(1);
        });
      });

      it('remains usable after a failed transaction', async () => {
        await expect(
          store.transaction(['stores'], async () => {
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        await store.put('stores', row('a', 'Mercado'));
        expect(await store.count('stores')).toBe(1);
      });

      it('does not interleave two read-modify-write transactions', async () => {
        await store.put('meta', { key: 'counter', value: 0 });
        const increment = () =>
          store.transaction(['meta'], async (tx) => {
            const current = await tx.get<{ key: string; value: number }>('meta', 'counter');
            await tx.put('meta', { key: 'counter', value: (current?.value ?? 0) + 1 });
          });
        await Promise.all([increment(), increment(), increment(), increment(), increment()]);
        expect(await store.get('meta', 'counter')).toEqual({ key: 'counter', value: 5 });
      });
    });

    describe('transaction: savepoints, waits and the root store', () => {
      it('undoes only the writes of a nested transaction that fails, and the outer one goes on', async () => {
        await store.put('stores', row('kept', 'Antes'));
        await store.transaction(['stores', 'outbox'], async (tx) => {
          await tx.put('stores', row('outer', 'Externa'));
          await expect(
            tx.transaction(['stores'], async (inner) => {
              await inner.put('stores', row('inner', 'Interna'));
              await inner.put('stores', row('kept', 'Cambiada'));
              await inner.delete('stores', 'outer');
              throw new Error('boom');
            }),
          ).rejects.toThrow('boom');
          // Still usable after the failed savepoint.
          expect(await tx.get('stores', 'outer')).toMatchObject({ name: 'Externa' });
          await tx.put('outbox', {
            opId: 'op-1',
            uid: 'outer',
            createdAt: '2026-01-01T00:00:00.000Z',
          });
        });
        expect(await store.get('stores', 'inner')).toBeUndefined();
        expect(await store.get('stores', 'kept')).toMatchObject({ name: 'Antes' });
        expect(await store.get('stores', 'outer')).toMatchObject({ name: 'Externa' });
        expect(await store.get('outbox', 'op-1')).toBeDefined();
      });

      it('rejects a nested transaction over a table the outer one did not declare', async () => {
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.transaction(['outbox'], async () => undefined);
          }),
        ).rejects.toThrow();
      });

      it('stays open, and all-or-nothing, while the work awaits something that is not the store', async () => {
        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('before', 'Antes'));
          await sleep(20);
          await tx.put('stores', row('after', 'Después'));
        });
        expect((await store.query<StoreRow>('stores')).map((item) => item.uid)).toEqual([
          'after',
          'before',
        ]);

        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('lost', 'Se pierde'));
            await sleep(20);
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        expect(await store.get('stores', 'lost')).toBeUndefined();
      });

      it('calls on the root store from inside the work join the transaction', async () => {
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('in', 'Dentro'));
            // Sees the uncommitted write: it runs in the same transaction…
            expect(await store.get('stores', 'in')).toMatchObject({ name: 'Dentro' });
            await store.put('stores', row('root', 'Por la raíz'));
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        // …and its own write is rolled back with it.
        expect(await store.count('stores')).toBe(0);
      });

      it('keeps binary values as they are', async () => {
        const bytes = new Uint8Array([1, 2, 3, 250]);
        await store.put('images', { uid: 'img', recipeUid: 'r', status: 'pending', blob: bytes });
        const stored = await store.get<{ blob: Uint8Array }>('images', 'img');
        expect(Array.from(stored?.blob ?? [])).toEqual([1, 2, 3, 250]);
      });
    });

    describe('observe', () => {
      it('emits the current result and then every committed change', async () => {
        await store.put('stores', row('a', 'Mercado'));
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>('stores', { orderBy: 'name' }, (rows) => {
          emissions.push(rows.map((item) => item.name));
        });

        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 1,
        );
        expect(emissions.at(-1)).toEqual(['Mercado']);

        await store.put('stores', row('b', 'Aurrera'));
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 2,
        );
        expect(emissions.at(-1)).toEqual(['Aurrera', 'Mercado']);

        await store.delete('stores', 'a');
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 1 && last[0] === 'Aurrera',
        );
        unsubscribe();
      });

      it('applies the query spec (filters and soft deletes) to what it emits', async () => {
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>(
          'stores',
          { where: { syncState: 'pending' } },
          (rows) => emissions.push(rows.map((item) => item.uid)),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );

        await store.put('stores', row('a', 'Mercado', { syncState: 'pending' }));
        await store.put('stores', row('b', 'Aurrera', { syncState: 'synced' }));
        await store.put(
          'stores',
          row('c', 'Borrada', { syncState: 'pending', deletedAt: '2026-12-07T18:00:00.000Z' }),
        );
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 1 && last[0] === 'a',
        );
        // Give late emissions a chance: the filtered-out rows must never show up.
        await sleep(30);
        expect(emissions.at(-1)).toEqual(['a']);
        unsubscribe();
      });

      it('emits once a transaction commits, never its rolled-back writes', async () => {
        const emissions: number[] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(rows.length),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );

        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('a', 'Mercado'));
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('b', 'Aurrera'));
          await tx.put('stores', row('c', 'Carnicería'));
        });

        await waitFor(
          () => emissions.at(-1),
          (last) => last === 2,
        );
        expect(emissions).not.toContain(1);
        unsubscribe();
      });

      it('stops emitting after unsubscribe', async () => {
        const emissions: number[] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(rows.length),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );
        unsubscribe();
        const seen = emissions.length;
        await store.put('stores', row('a', 'Mercado'));
        await sleep(30);
        expect(emissions.length).toBe(seen);
      });
    });

    describe('destroy', () => {
      it('removes all data of the account', async () => {
        await store.put('stores', row('a', 'Mercado'));
        await store.put('meta', { key: 'sync.cursor', value: 7 });
        await store.destroy();

        const reopened = await createStore();
        expect(await reopened.count('stores', { includeDeleted: true })).toBe(0);
        expect(await reopened.get('meta', 'sync.cursor')).toBeUndefined();
        await reopened.destroy();
      });
    });
  });
}
