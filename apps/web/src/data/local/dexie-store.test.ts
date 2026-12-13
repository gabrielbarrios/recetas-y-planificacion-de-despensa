import { LOCAL_TABLES, TABLE_INDEXES, primaryKeyOf } from '@despensa/shared';
import { runLocalStoreContract } from '@despensa/shared/testing';
import { describe, expect, it, vi } from 'vitest';
import { DexieLocalStore, buildDexieSchema, deleteLocalDatabase } from './dexie-store';

// Same battery that runs against the in-memory adapter in packages/shared.
// One fixed database name: every test destroys it, so reopening it proves
// that `destroy` really removes the data.
runLocalStoreContract('Dexie on fake-indexeddb', () => new DexieLocalStore('despensa-contract'));

describe('DexieLocalStore', () => {
  it('derives its schema from the shared table definitions', () => {
    const schema = buildDexieSchema();
    expect(Object.keys(schema).sort()).toEqual([...LOCAL_TABLES].sort());
    for (const table of LOCAL_TABLES) {
      expect(schema[table].split(', ')).toEqual([primaryKeyOf(table), ...TABLE_INDEXES[table]]);
    }
    expect(schema.outbox).toBe('opId, createdAt, status, uid, entity');
    expect(schema.meta).toBe('key');
  });

  it('keeps one database per account', async () => {
    const first = DexieLocalStore.forUser(1);
    const second = DexieLocalStore.forUser(2);
    expect(first.databaseName).toBe('despensa-1');
    expect(second.databaseName).toBe('despensa-2');

    await first.put('stores', { uid: 'a', name: 'Mercado', deletedAt: null });
    expect(await second.get('stores', 'a')).toBeUndefined();

    await first.destroy();
    await second.destroy();
  });

  it('deletes the database of an account without opening it', async () => {
    const store = DexieLocalStore.forUser(7);
    await store.put('stores', { uid: 'a', name: 'Mercado', deletedAt: null });
    await store.close();

    await deleteLocalDatabase(7);

    const reopened = DexieLocalStore.forUser(7);
    expect(await reopened.count('stores', { includeDeleted: true })).toBe(0);
    await reopened.destroy();
  });

  it('a second connection to the same account (another tab) sees the changes without reloading', async () => {
    const thisTab = DexieLocalStore.forUser(9);
    const otherTab = DexieLocalStore.forUser(9);
    const seen: string[][] = [];
    const stop = otherTab.observe<{ name: string }>('stores', {}, (rows) =>
      seen.push(rows.map((row) => row.name)),
    );

    await thisTab.put('stores', { uid: 'a', name: 'Mercado', deletedAt: null });

    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['Mercado']));
    stop();
    await otherTab.close();
    await thisTab.destroy();
  });
});
