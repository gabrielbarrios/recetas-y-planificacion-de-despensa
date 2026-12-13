import type { ConflictRecord, OutboxOperation } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { withFailingWrites } from '@/test/failing-writes';
import { DexieLocalStore } from '../local/dexie-store';
import { DuplicateStoreNameError, StoresRepository } from './stores-repository';

describe('StoresRepository (synced repository + outbox)', () => {
  let store: DexieLocalStore;
  let repository: StoresRepository;
  let onLocalChange: ReturnType<typeof vi.fn<() => void>>;

  const outbox = () => store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' });

  beforeEach(() => {
    store = new DexieLocalStore('despensa-repository-test');
    onLocalChange = vi.fn<() => void>();
    repository = new StoresRepository({ store, onLocalChange });
  });

  afterEach(async () => {
    await store.destroy();
  });

  it('saves the record as pending and queues one upsert with baseVersion 0', async () => {
    const created = await repository.add({ name: '  Súper   Aurrera ', description: '' });

    expect(created).toMatchObject({
      name: 'Súper Aurrera',
      description: null,
      version: 0,
      syncState: 'pending',
    });
    expect(created.uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(await repository.get(created.uid)).toEqual(created);

    const queue = await outbox();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      entity: 'store',
      uid: created.uid,
      type: 'upsert',
      baseVersion: 0,
      payload: { name: 'Súper Aurrera', description: null },
      attempts: 0,
      status: 'pending',
    });
    expect(queue[0]?.opId).not.toBe(created.uid);
    expect(onLocalChange).toHaveBeenCalledTimes(1);
  });

  it('compacts repeated edits of an unsent record into a single operation', async () => {
    const created = await repository.add({ name: 'Mercado' });
    await repository.rename(created.uid, { name: 'Mercado de San Juan' });
    await repository.rename(created.uid, { name: 'Mercado San Juan', description: 'Abre a las 8' });

    const queue = await outbox();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      baseVersion: 0,
      payload: { name: 'Mercado San Juan', description: 'Abre a las 8' },
    });
    expect(await repository.get(created.uid)).toMatchObject({
      name: 'Mercado San Juan',
      syncState: 'pending',
    });
  });

  it('queues an edit on the server version the record had', async () => {
    await store.put('stores', {
      uid: 'synced-1',
      name: 'Carnicería',
      description: null,
      version: 4,
      updatedAt: '2026-12-01T00:00:00.000Z',
      deletedAt: null,
      syncState: 'synced',
    });

    await repository.rename('synced-1', { name: 'Carnicería Lupita' });

    expect(await outbox()).toMatchObject([{ uid: 'synced-1', type: 'upsert', baseVersion: 4 }]);
    expect(await repository.get('synced-1')).toMatchObject({ version: 4, syncState: 'pending' });
  });

  it('cancels the queued creation when an unsent record is removed', async () => {
    const created = await repository.add({ name: 'Mercado' });
    await repository.remove(created.uid);

    expect(await outbox()).toEqual([]);
    expect(await store.get('stores', created.uid)).toBeUndefined();
  });

  it('soft-deletes a synced record and queues the deletion', async () => {
    await store.put('stores', {
      uid: 'synced-1',
      name: 'Carnicería',
      description: null,
      version: 2,
      updatedAt: '2026-12-01T00:00:00.000Z',
      deletedAt: null,
      syncState: 'synced',
    });

    await repository.remove('synced-1');

    expect(await repository.listByName()).toEqual([]);
    const kept = await store.get<{ deletedAt: string | null; syncState: string }>(
      'stores',
      'synced-1',
    );
    expect(kept?.deletedAt).toEqual(expect.any(String));
    expect(kept?.syncState).toBe('pending');
    expect(await outbox()).toMatchObject([
      { uid: 'synced-1', type: 'delete', baseVersion: 2, payload: null },
    ]);
  });

  it('appends instead of replacing while the previous operation is being sent', async () => {
    const created = await repository.add({ name: 'Mercado' });
    const [first] = await outbox();
    if (!first) throw new Error('expected a queued operation');
    await store.put<OutboxOperation>('outbox', { ...first, status: 'sending', attempts: 1 });

    await repository.rename(created.uid, { name: 'Mercado nuevo' });

    const queue = await outbox();
    expect(queue.map((op) => op.status)).toEqual(['sending', 'pending']);
    expect(queue[1]).toMatchObject({ payload: { name: 'Mercado nuevo', description: null } });
  });

  it('drops the conflict record of an operation that a new edit replaces', async () => {
    const created = await repository.add({ name: 'Mercado' });
    const [op] = await outbox();
    if (!op) throw new Error('expected a queued operation');
    await store.put<OutboxOperation>('outbox', { ...op, status: 'conflict', attempts: 1 });
    await store.put<ConflictRecord>('conflicts', {
      opId: op.opId,
      entity: 'store',
      uid: created.uid,
      local: {},
      remote: {},
      detectedAt: '2026-12-07T10:00:00.000Z',
    });

    await repository.rename(created.uid, { name: 'Mercado corregido' });

    expect(await store.count('conflicts')).toBe(0);
    expect(await outbox()).toMatchObject([
      { status: 'pending', payload: { name: 'Mercado corregido' } },
    ]);
  });

  it('writes the record and its operation atomically', async () => {
    const transaction = store.transaction.bind(store);
    const failing = vi
      .spyOn(store, 'transaction')
      .mockImplementation((tables, work) =>
        transaction(tables, (tx) =>
          work(withFailingWrites(tx, (table) => table === 'outbox', 'disk full')),
        ),
      );

    await expect(repository.add({ name: 'Mercado' })).rejects.toThrow('disk full');
    failing.mockRestore();

    expect(await store.count('stores', { includeDeleted: true })).toBe(0);
    expect(await store.count('outbox')).toBe(0);
    expect(onLocalChange).not.toHaveBeenCalled();
  });

  it('validates input with the shared schema', async () => {
    await expect(repository.add({ name: '   ' })).rejects.toBeInstanceOf(ZodError);
    await expect(repository.add({ name: 'x'.repeat(61) })).rejects.toBeInstanceOf(ZodError);
    expect(await store.count('outbox')).toBe(0);
  });

  it('rejects a name the user already has, ignoring case, accents and spaces', async () => {
    const first = await repository.add({ name: 'Súper Mercado' });

    await expect(repository.add({ name: ' super  MERCADO' })).rejects.toBeInstanceOf(
      DuplicateStoreNameError,
    );
    // Saving a store under its own name is not a duplicate.
    await expect(repository.rename(first.uid, { name: 'Super Mercado' })).resolves.toMatchObject({
      name: 'Super Mercado',
    });
  });

  it('lists stores by name and refuses to update one that does not exist', async () => {
    await repository.add({ name: 'Mercado' });
    await repository.add({ name: 'Aurrera' });
    await repository.add({ name: 'Carnicería' });

    expect((await repository.listByName()).map((item) => item.name)).toEqual([
      'Aurrera',
      'Carnicería',
      'Mercado',
    ]);
    await expect(repository.rename('missing', { name: 'Nada' })).rejects.toThrow(/does not exist/);
  });
});
