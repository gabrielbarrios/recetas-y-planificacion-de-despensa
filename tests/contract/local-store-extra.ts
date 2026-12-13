import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalStore } from '@despensa/shared';

interface StoreRow {
  uid: string;
  name: string;
  syncState: string;
  deletedAt: string | null;
  description?: string | null;
}

interface ItemRow {
  uid: string;
  listUid: string;
  sortOrder?: number;
  deletedAt: string | null;
}

const row = (uid: string, name: string, extra: Partial<StoreRow> = {}): StoreRow => ({
  uid,
  name,
  syncState: 'synced',
  deletedAt: null,
  ...extra,
});

const item = (
  uid: string,
  sortOrder: number | undefined,
  extra: Partial<ItemRow> = {},
): ItemRow => ({
  uid,
  listUid: 'list-1',
  ...(sortOrder === undefined ? {} : { sortOrder }),
  deletedAt: null,
  ...extra,
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

const uids = (rows: Array<{ uid: string }>) => rows.map((value) => value.uid);

/**
 * Cases the base suite (`runLocalStoreContract` in @despensa/shared/testing)
 * does not cover: rollback of overwrites and deletes, nested and concurrent
 * transactions, what observers may see, and the corners of ordering, paging
 * and filtering. Every adapter must pass the same list.
 */
export function runLocalStoreExtraContract(
  adapterName: string,
  createStore: () => LocalStore | Promise<LocalStore>,
): void {
  describe(`LocalStore contract, extended · ${adapterName}`, () => {
    let store: LocalStore;

    beforeEach(async () => {
      store = await createStore();
    });

    afterEach(async () => {
      await store.destroy();
    });

    describe('transaction rollback', () => {
      it('restores overwritten and deleted rows to their previous content', async () => {
        await store.put('stores', row('a', 'Antes'));
        await store.put('stores', row('b', 'Se queda'));
        await store.put('meta', { key: 'sync.cursor', value: 7 });

        await expect(
          store.transaction(['stores', 'meta'], async (tx) => {
            await tx.put('stores', row('a', 'Después'));
            await tx.delete('stores', 'b');
            await tx.put('stores', row('c', 'Nueva'));
            await tx.put('meta', { key: 'sync.cursor', value: 8 });
            // The transaction saw its own changes…
            expect(await tx.get('stores', 'a')).toMatchObject({ name: 'Después' });
            expect(await tx.count('stores')).toBe(2);
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');

        // …and none of them survived.
        expect(await store.get('stores', 'a')).toEqual(row('a', 'Antes'));
        expect(await store.get('stores', 'b')).toEqual(row('b', 'Se queda'));
        expect(await store.get('stores', 'c')).toBeUndefined();
        expect(await store.get('meta', 'sync.cursor')).toEqual({ key: 'sync.cursor', value: 7 });
      });

      it('rolls back when the work throws before its first await', async () => {
        await expect(
          store.transaction(['stores'], () => {
            throw new Error('sync boom');
          }),
        ).rejects.toThrow('sync boom');
        expect(await store.count('stores')).toBe(0);
      });

      it('rolls back when a write inside is invalid (record without primary key)', async () => {
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('a', 'Válida'));
            await tx.put('stores', { name: 'Sin uid' });
          }),
        ).rejects.toThrow();
        expect(await store.get('stores', 'a')).toBeUndefined();
      });

      it('rolls back the writes of a nested transaction when the outer one fails later', async () => {
        await expect(
          store.transaction(['stores', 'outbox'], async (tx) => {
            await tx.transaction(['stores'], async (inner) => {
              await inner.put('stores', row('a', 'Interna'));
            });
            await tx.put('outbox', {
              opId: 'op-1',
              uid: 'a',
              createdAt: '2026-01-01T00:00:00.000Z',
            });
            throw new Error('outer boom');
          }),
        ).rejects.toThrow('outer boom');
        expect(await store.get('stores', 'a')).toBeUndefined();
        expect(await store.get('outbox', 'op-1')).toBeUndefined();
      });

      it('commits the writes of a nested transaction together with the outer one', async () => {
        await store.transaction(['stores', 'outbox'], async (tx) => {
          const inner = await tx.transaction(['stores'], async (nested) => {
            await nested.put('stores', row('a', 'Interna'));
            return nested.count('stores');
          });
          expect(inner).toBe(1);
          await tx.put('outbox', { opId: 'op-1', uid: 'a', createdAt: '2026-01-01T00:00:00.000Z' });
        });
        expect(await store.get('stores', 'a')).toBeDefined();
        expect(await store.get('outbox', 'op-1')).toBeDefined();
      });

      it('rejects reads and writes on a table that is not part of the transaction, and commits nothing', async () => {
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('a', 'Mercado'));
            await tx.put('outbox', {
              opId: 'op-1',
              uid: 'a',
              createdAt: '2026-01-01T00:00:00.000Z',
            });
          }),
        ).rejects.toThrow();
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('b', 'Otra'));
            await tx.get('meta', 'sync.cursor');
          }),
        ).rejects.toThrow();
        expect(await store.count('stores')).toBe(0);
        expect(await store.count('outbox')).toBe(0);
      });

      it('a failed transaction does not undo earlier committed work nor block later work', async () => {
        await store.transaction(['stores'], async (tx) => tx.put('stores', row('a', 'Primera')));
        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('a', 'Pisada'));
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        await store.transaction(['stores'], async (tx) => tx.put('stores', row('b', 'Tercera')));
        expect(uids(await store.query<StoreRow>('stores'))).toEqual(['a', 'b']);
        expect(await store.get('stores', 'a')).toMatchObject({ name: 'Primera' });
      });
    });

    describe('concurrent transactions', () => {
      it('serializes many read-modify-write transactions on the same row', async () => {
        await store.put('meta', { key: 'counter', value: 0 });
        const increment = () =>
          store.transaction(['meta'], async (tx) => {
            const current = await tx.get<{ key: string; value: number }>('meta', 'counter');
            await tx.put('meta', { key: 'counter', value: (current?.value ?? 0) + 1 });
          });
        await Promise.all(Array.from({ length: 40 }, increment));
        expect(await store.get('meta', 'counter')).toEqual({ key: 'counter', value: 40 });
      });

      it('a failing transaction among concurrent ones only loses its own writes', async () => {
        const results = await Promise.allSettled(
          Array.from({ length: 10 }, (_, index) =>
            store.transaction(['stores'], async (tx) => {
              await tx.put('stores', row(`s${index}`, `Tienda ${index}`));
              if (index % 3 === 0) throw new Error(`boom ${index}`);
            }),
          ),
        );
        expect(results.filter((result) => result.status === 'rejected')).toHaveLength(4);
        expect(uids(await store.query<StoreRow>('stores'))).toEqual([
          's1',
          's2',
          's4',
          's5',
          's7',
          's8',
        ]);
      });

      it('transactions over different tables and plain writes issued at the same time all land', async () => {
        await Promise.all([
          store.transaction(['stores'], async (tx) => {
            for (let index = 0; index < 20; index += 1)
              await tx.put('stores', row(`s${index}`, `T${index}`));
          }),
          store.transaction(['outbox'], async (tx) => {
            for (let index = 0; index < 20; index += 1) {
              await tx.put('outbox', {
                opId: `op-${index}`,
                uid: `s${index}`,
                createdAt: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z`,
              });
            }
          }),
          store.put('meta', { key: 'sync.cursor', value: 3 }),
          store.put('stores', row('plain', 'Suelta')),
        ]);
        expect(await store.count('stores')).toBe(21);
        expect(await store.count('outbox')).toBe(20);
        expect(await store.get('meta', 'sync.cursor')).toEqual({ key: 'sync.cursor', value: 3 });
      });

      it('a reader outside never sees half of a transaction', async () => {
        await store.put('stores', row('a', 'Uno'));
        await store.put('stores', row('b', 'Uno'));
        const seen = new Set<string>();
        let writing = true;
        const writer = (async () => {
          for (let round = 0; round < 25; round += 1) {
            await store.transaction(['stores'], async (tx) => {
              await tx.put('stores', row('a', `Ronda ${round}`));
              await tx.put('stores', row('b', `Ronda ${round}`));
            });
          }
          writing = false;
        })();
        while (writing) {
          const rows = await store.query<StoreRow>('stores');
          seen.add(rows.map((value) => value.name).join('|'));
        }
        await writer;
        for (const snapshot of seen) {
          const [first, second] = snapshot.split('|');
          expect(first).toBe(second);
        }
      });
    });

    describe('observe and transactions', () => {
      it('never emits the intermediate states of a transaction, only the committed result', async () => {
        await store.put('stores', row('keep', 'Fija'));
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(uids(rows)),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );

        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('temp', 'Temporal'));
          await tx.put('stores', row('a', 'Uno'));
          await sleepInside(tx);
          await tx.delete('stores', 'temp');
          await tx.put('stores', row('b', 'Dos'));
        });

        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 3,
        );
        await sleep(30);
        expect(emissions.at(-1)).toEqual(['a', 'b', 'keep']);
        // "temp" only existed inside the transaction.
        expect(emissions.flat()).not.toContain('temp');
        // No emission with just one of the two new rows.
        expect(emissions.filter((snapshot) => snapshot.length === 2)).toEqual([]);
        unsubscribe();
      });

      it('does not emit while the transaction is still open', async () => {
        const emissions: number[] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(rows.length),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );
        const before = emissions.length;

        let seenInside = -1;
        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('a', 'Uno'));
          await sleepInside(tx);
          seenInside = emissions.length;
        });
        expect(seenInside).toBe(before);
        await waitFor(
          () => emissions.at(-1),
          (last) => last === 1,
        );
        unsubscribe();
      });

      it('emits nothing new for a rolled-back transaction', async () => {
        await store.put('stores', row('a', 'Uno'));
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(rows.map((value) => value.name)),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );

        await expect(
          store.transaction(['stores'], async (tx) => {
            await tx.put('stores', row('a', 'Cambiada'));
            await tx.put('stores', row('b', 'Nueva'));
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        await sleep(40);
        for (const snapshot of emissions) expect(snapshot).toEqual(['Uno']);
        unsubscribe();
      });

      it('emits for a change committed by a nested transaction, once the outer one commits', async () => {
        const emissions: number[] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(rows.length),
        );
        await waitFor(
          () => emissions.length,
          (length) => length >= 1,
        );
        await store.transaction(['stores', 'outbox'], async (tx) => {
          await tx.transaction(['stores'], async (inner) =>
            inner.put('stores', row('a', 'Interna')),
          );
        });
        await waitFor(
          () => emissions.at(-1),
          (last) => last === 1,
        );
        unsubscribe();
      });

      it('keeps ordering, limit and soft-delete rules in what it emits', async () => {
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>(
          'stores',
          { orderBy: 'name', direction: 'desc', limit: 2 },
          (rows) => emissions.push(rows.map((value) => value.name)),
        );
        await store.transaction(['stores'], async (tx) => {
          await tx.put('stores', row('1', 'Aurrera'));
          await tx.put('stores', row('2', 'Mercado'));
          await tx.put('stores', row('3', 'Zapatería', { deletedAt: '2026-12-07T18:00:00.000Z' }));
          await tx.put('stores', row('4', 'Carnicería'));
        });
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 2,
        );
        expect(emissions.at(-1)).toEqual(['Mercado', 'Carnicería']);
        unsubscribe();
      });

      it('two observers of different tables only hear about their own table', async () => {
        const storeEmissions: number[] = [];
        const outboxEmissions: number[] = [];
        const stopStores = store.observe('stores', {}, (rows) => storeEmissions.push(rows.length));
        const stopOutbox = store.observe('outbox', {}, (rows) => outboxEmissions.push(rows.length));
        await waitFor(
          () => storeEmissions.length + outboxEmissions.length,
          (total) => total >= 2,
        );
        await sleep(20);
        const outboxBefore = outboxEmissions.length;

        await store.put('stores', row('a', 'Uno'));
        await waitFor(
          () => storeEmissions.at(-1),
          (last) => last === 1,
        );
        await sleep(30);
        expect(outboxEmissions.length).toBe(outboxBefore);
        stopStores();
        stopOutbox();
      });

      it('hands observers their own copy of the rows', async () => {
        await store.put('stores', row('a', 'Original'));
        const received: StoreRow[][] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) => {
          received.push(rows);
          for (const value of rows) value.name = 'Mutada por el observador';
        });
        await waitFor(
          () => received.length,
          (length) => length >= 1,
        );
        unsubscribe();
        expect(await store.get('stores', 'a')).toMatchObject({ name: 'Original' });
        const [queried] = await store.query<StoreRow>('stores');
        if (queried) queried.name = 'Mutada tras query';
        expect(await store.get('stores', 'a')).toMatchObject({ name: 'Original' });
      });
    });

    describe('ordering', () => {
      it('sorts numbers numerically, not as text', async () => {
        for (const [uid, order] of [
          ['a', 10],
          ['b', 9],
          ['c', 100],
          ['d', 1],
          ['e', 0],
          ['f', -2],
        ] as const) {
          await store.put('shoppingListItems', item(uid, order));
        }
        const ascending = await store.query<ItemRow>('shoppingListItems', { orderBy: 'sortOrder' });
        expect(ascending.map((value) => value.sortOrder)).toEqual([-2, 0, 1, 9, 10, 100]);
        const descending = await store.query<ItemRow>('shoppingListItems', {
          orderBy: 'sortOrder',
          direction: 'desc',
        });
        expect(descending.map((value) => value.sortOrder)).toEqual([100, 10, 9, 1, 0, -2]);
      });

      it('breaks ties by primary key, ascending, in both directions', async () => {
        for (const uid of ['c', 'a', 'd', 'b'])
          await store.put('shoppingListItems', item(uid, uid < 'c' ? 1 : 2));
        expect(
          uids(await store.query<ItemRow>('shoppingListItems', { orderBy: 'sortOrder' })),
        ).toEqual(['a', 'b', 'c', 'd']);
        expect(
          uids(
            await store.query<ItemRow>('shoppingListItems', {
              orderBy: 'sortOrder',
              direction: 'desc',
            }),
          ),
        ).toEqual(['c', 'd', 'a', 'b']);
      });

      it('includes rows that lack the field being sorted, before the others', async () => {
        await store.put('shoppingListItems', item('with-2', 2));
        await store.put('shoppingListItems', item('without', undefined));
        await store.put('shoppingListItems', item('with-1', 1));
        expect(
          uids(await store.query<ItemRow>('shoppingListItems', { orderBy: 'sortOrder' })),
        ).toEqual(['without', 'with-1', 'with-2']);
        expect(await store.count('shoppingListItems', { orderBy: 'sortOrder' })).toBe(3);
      });

      it('orders text by code unit: upper case before lower case, accents last', async () => {
        for (const [uid, name] of [
          ['1', 'bodega'],
          ['2', 'Zapatería'],
          ['3', 'Ábaco'],
          ['4', 'Aurrera'],
        ] as const) {
          await store.put('stores', row(uid, name));
        }
        const names = (await store.query<StoreRow>('stores', { orderBy: 'name' })).map(
          (value) => value.name,
        );
        expect(names).toEqual(['Aurrera', 'Zapatería', 'bodega', 'Ábaco']);
      });

      it('orders ISO timestamps chronologically (outbox by createdAt)', async () => {
        const stamps = [
          '2026-12-07T10:00:00.010Z',
          '2026-12-07T10:00:00.002Z',
          '2026-12-06T23:59:59.999Z',
          '2026-12-07T10:00:00.001Z',
        ];
        for (const [index, createdAt] of stamps.entries()) {
          await store.put('outbox', {
            opId: `op-${index}`,
            uid: 'a',
            createdAt,
            status: 'pending',
            entity: 'store',
          });
        }
        const queued = await store.query<{ opId: string }>('outbox', { orderBy: 'createdAt' });
        expect(queued.map((op) => op.opId)).toEqual(['op-2', 'op-3', 'op-1', 'op-0']);
      });
    });

    describe('limit and offset', () => {
      beforeEach(async () => {
        for (let index = 1; index <= 7; index += 1) {
          await store.put(
            'stores',
            row(
              `s${index}`,
              `Tienda ${index}`,
              index === 4 ? { deletedAt: '2026-12-07T18:00:00.000Z' } : {},
            ),
          );
        }
      });

      it('pages through every live row without gaps or repeats', async () => {
        const seen: string[] = [];
        for (let offset = 0; ; offset += 2) {
          const page = await store.query<StoreRow>('stores', { orderBy: 'name', limit: 2, offset });
          seen.push(...uids(page));
          if (page.length < 2) break;
        }
        expect(seen).toEqual(['s1', 's2', 's3', 's5', 's6', 's7']);
      });

      it('limit 0 returns nothing; a limit above the total returns everything', async () => {
        expect(await store.query('stores', { limit: 0 })).toEqual([]);
        expect(await store.query('stores', { limit: 1000 })).toHaveLength(6);
      });

      it('an offset at or beyond the end returns nothing; offset without limit returns the rest', async () => {
        expect(await store.query('stores', { offset: 6 })).toEqual([]);
        expect(await store.query('stores', { offset: 60 })).toEqual([]);
        expect(uids(await store.query<StoreRow>('stores', { offset: 4 }))).toEqual(['s6', 's7']);
      });

      it('negative limit and offset behave like 0', async () => {
        expect(await store.query('stores', { limit: -1 })).toEqual([]);
        expect(uids(await store.query<StoreRow>('stores', { offset: -3, limit: 2 }))).toEqual([
          's1',
          's2',
        ]);
      });

      it('limit and offset apply after filtering, descending order included', async () => {
        await store.put('stores', row('s2', 'Tienda 2', { syncState: 'pending' }));
        await store.put('stores', row('s6', 'Tienda 6', { syncState: 'pending' }));
        await store.put('stores', row('s7', 'Tienda 7', { syncState: 'pending' }));
        const page = await store.query<StoreRow>('stores', {
          where: { syncState: 'pending' },
          orderBy: 'name',
          direction: 'desc',
          offset: 1,
          limit: 5,
        });
        expect(uids(page)).toEqual(['s6', 's2']);
      });

      it('count ignores limit and offset? No: it counts what query would return', async () => {
        expect(await store.count('stores', { limit: 2 })).toBe(2);
        expect(await store.count('stores', { offset: 5 })).toBe(1);
        expect(await store.count('stores')).toBe(6);
      });
    });

    describe('includeDeleted', () => {
      beforeEach(async () => {
        await store.put('stores', row('live', 'Viva', { syncState: 'pending' }));
        await store.put(
          'stores',
          row('gone', 'Borrada', { syncState: 'pending', deletedAt: '2026-12-07T18:00:00.000Z' }),
        );
        await store.put(
          'stores',
          row('gone-synced', 'Borrada 2', { deletedAt: '2026-12-06T18:00:00.000Z' }),
        );
      });

      it('get returns a soft-deleted row: only lists skip it', async () => {
        expect(await store.get<StoreRow>('stores', 'gone')).toMatchObject({
          deletedAt: '2026-12-07T18:00:00.000Z',
        });
      });

      it('combines with where, ordering and paging', async () => {
        expect(
          uids(await store.query<StoreRow>('stores', { where: { syncState: 'pending' } })),
        ).toEqual(['live']);
        expect(
          uids(
            await store.query<StoreRow>('stores', {
              where: { syncState: 'pending' },
              includeDeleted: true,
            }),
          ),
        ).toEqual(['gone', 'live']);
        expect(
          uids(
            await store.query<StoreRow>('stores', {
              includeDeleted: true,
              orderBy: 'name',
              direction: 'desc',
              limit: 2,
            }),
          ),
        ).toEqual(['live', 'gone-synced']);
        expect(
          await store.count('stores', { includeDeleted: true, where: { syncState: 'synced' } }),
        ).toBe(1);
      });

      it('includeDeleted: false is the same as leaving it out', async () => {
        expect(uids(await store.query<StoreRow>('stores', { includeDeleted: false }))).toEqual([
          'live',
        ]);
      });

      it('a row with deletedAt undefined or missing is live', async () => {
        await store.put('stores', { uid: 'no-field', name: 'Sin campo', syncState: 'synced' });
        await store.put('stores', {
          uid: 'undef',
          name: 'Undefined',
          syncState: 'synced',
          deletedAt: undefined,
        });
        expect(uids(await store.query<StoreRow>('stores'))).toEqual(['live', 'no-field', 'undef']);
      });

      it('a soft-deleted row that is restored (deletedAt back to null) is listed again', async () => {
        await store.put('stores', row('gone', 'Restaurada'));
        expect(uids(await store.query<StoreRow>('stores'))).toEqual(['gone', 'live']);
      });

      it('an observer drops a row when it is soft-deleted', async () => {
        const emissions: string[][] = [];
        const unsubscribe = store.observe<StoreRow>('stores', {}, (rows) =>
          emissions.push(uids(rows)),
        );
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 1,
        );
        await store.put('stores', row('live', 'Viva', { deletedAt: '2026-12-08T00:00:00.000Z' }));
        await waitFor(
          () => emissions.at(-1),
          (last) => last?.length === 0,
        );
        unsubscribe();
      });
    });

    describe('where', () => {
      it('filters by a field that is not indexed, alone and next to an indexed one', async () => {
        await store.put('stores', row('a', 'Uno', { description: 'esquina' }));
        await store.put('stores', row('b', 'Dos', { description: 'centro', syncState: 'pending' }));
        await store.put(
          'stores',
          row('c', 'Tres', { description: 'esquina', syncState: 'pending' }),
        );
        expect(
          uids(await store.query<StoreRow>('stores', { where: { description: 'esquina' } })),
        ).toEqual(['a', 'c']);
        expect(
          uids(
            await store.query<StoreRow>('stores', {
              where: { description: 'esquina', syncState: 'pending' },
            }),
          ),
        ).toEqual(['c']);
        expect(await store.count('stores', { where: { description: 'nada' } })).toBe(0);
      });

      it('matches by strict equality: the number 2 is not the text "2"', async () => {
        await store.put('shoppingListItems', item('number', 2));
        await store.put('shoppingListItems', { ...item('text', undefined), sortOrder: '2' });
        expect(
          uids(await store.query<ItemRow>('shoppingListItems', { where: { sortOrder: 2 } })),
        ).toEqual(['number']);
        expect(
          uids(await store.query<ItemRow>('shoppingListItems', { where: { sortOrder: '2' } })),
        ).toEqual(['text']);
      });

      it('filters by primary key and is case-sensitive', async () => {
        await store.put('stores', row('abc', 'Minúsculas'));
        await store.put('stores', row('ABC', 'Mayúsculas'));
        expect(uids(await store.query<StoreRow>('stores', { where: { uid: 'abc' } }))).toEqual([
          'abc',
        ]);
        expect(
          uids(await store.query<StoreRow>('stores', { where: { name: 'minúsculas' } })),
        ).toEqual([]);
      });

      it('an empty where matches everything', async () => {
        await store.put('stores', row('a', 'Uno'));
        expect(await store.count('stores', { where: {} })).toBe(1);
      });
    });

    describe('writes', () => {
      it('rejects a record without its primary key and stores nothing', async () => {
        await expect(store.put('stores', { name: 'Sin uid' })).rejects.toThrow();
        await expect(store.put('outbox', { uid: 'a' })).rejects.toThrow();
        await expect(store.put('meta', { value: 1 })).rejects.toThrow();
        expect(await store.count('stores', { includeDeleted: true })).toBe(0);
      });

      it('keeps nested objects, arrays, null and booleans as they were written', async () => {
        const op = {
          opId: 'op-1',
          uid: 'a',
          entity: 'store',
          createdAt: '2026-01-01T00:00:00.000Z',
          payload: {
            name: 'Mercado',
            description: null,
            tags: ['a', 'b'],
            nested: { ok: true, n: 1.5 },
          },
        };
        await store.put('outbox', op);
        expect(await store.get('outbox', 'op-1')).toEqual(op);
      });

      it('holds a large batch written in one transaction', async () => {
        await store.transaction(['stores'], async (tx) => {
          for (let index = 0; index < 1000; index += 1) {
            await tx.put('stores', row(`s${String(index).padStart(4, '0')}`, `Tienda ${index}`));
          }
        });
        expect(await store.count('stores')).toBe(1000);
        const page = await store.query<StoreRow>('stores', { offset: 990, limit: 20 });
        expect(page).toHaveLength(10);
        expect(page.at(-1)?.uid).toBe('s0999');
      });
    });

    describe('close', () => {
      it('rejects every operation after close()', async () => {
        await store.put('stores', row('a', 'Uno'));
        await store.close();
        await expect(store.get('stores', 'a')).rejects.toThrow();
        await expect(store.put('stores', row('b', 'Dos'))).rejects.toThrow();
        await expect(store.query('stores')).rejects.toThrow();
        await expect(
          store.transaction(['stores'], async (tx) => tx.count('stores')),
        ).rejects.toThrow();
      });

      it('destroy() of one account leaves another account untouched', async () => {
        const other = await createStore();
        await other.put('stores', row('x', 'De otra cuenta'));
        await store.put('stores', row('a', 'Mía'));
        await store.destroy();
        expect(await other.get('stores', 'x')).toMatchObject({ name: 'De otra cuenta' });
        await other.destroy();
      });
    });
  });
}

/** Does more store work inside the transaction, giving observers time to misbehave. */
async function sleepInside(tx: LocalStore): Promise<void> {
  for (let index = 0; index < 5; index += 1) await tx.count('stores');
}
