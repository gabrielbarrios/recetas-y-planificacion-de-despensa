import {
  META_KEYS,
  SyncEngine,
  type ConflictRecord,
  type LocalStore,
  type MetaRow,
  type OutboxOperation,
} from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryLocks } from '@/platform';
import { createFakeServer, errorResponse, type FakeServer } from '@/test/fake-server';
import { withFailingWrites } from '@/test/failing-writes';
import { ApiClient } from '../api/client';
import { DexieLocalStore } from '../local/dexie-store';
import { StoresRepository, type LocalStoreRecord } from '../repositories/stores-repository';
import { createHttpSyncTransport } from './http-transport';

/** Dexie store that can be told to fail when the sync cursor is written. */
class FlakyStore extends DexieLocalStore {
  failCursorWrites = false;

  override transaction<R>(
    tables: Parameters<LocalStore['transaction']>[0],
    work: (tx: LocalStore) => Promise<R>,
  ): Promise<R> {
    return super.transaction(tables, (tx) =>
      work(
        withFailingWrites(
          tx,
          (table, record) =>
            this.failCursorWrites &&
            table === 'meta' &&
            (record as MetaRow).key === META_KEYS.cursor,
          'cursor write failed',
        ),
      ),
    );
  }
}

describe('sync engine against a mocked fetch', () => {
  let server: FakeServer;
  let store: FlakyStore;
  let engine: SyncEngine;
  let stores: StoresRepository;

  const outbox = () => store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' });
  const cursor = async () => (await store.get<MetaRow<number>>('meta', META_KEYS.cursor))?.value;
  const local = (uid: string) => store.get<LocalStoreRecord>('stores', uid);

  beforeEach(() => {
    server = createFakeServer();
    const api = new ApiClient({
      baseUrl: 'http://api.test/api',
      fetch: server.fetch,
      runExclusive: createInMemoryLocks(),
      refreshTokens: {
        mode: 'cookie',
        load: async () => null,
        save: async () => undefined,
        clear: async () => undefined,
      },
    });
    api.setAccessToken(server.validToken);
    store = new FlakyStore('despensa-sync-engine-test');
    engine = new SyncEngine(store, createHttpSyncTransport(api), { pageSize: 2 });
    stores = new StoresRepository({ store });
  });

  afterEach(async () => {
    await store.destroy();
  });

  describe('happy path', () => {
    it('pushes the queue, stores the returned version and marks the record synced', async () => {
      const created = await stores.add({ name: 'Mercado' });
      const [queued] = await outbox();

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });
      const [put] = server.callsTo('PUT', '/stores/');
      expect(put?.path).toBe(`/stores/${created.uid}`);
      expect(put?.headers.get('Idempotency-Key')).toBe(queued?.opId);
      expect(put?.headers.get('Authorization')).toBe(`Bearer ${server.validToken}`);
      expect(put?.body).toEqual({ baseVersion: 0, data: { name: 'Mercado', description: null } });

      expect(await local(created.uid)).toMatchObject({
        name: 'Mercado',
        version: 1,
        syncState: 'synced',
      });
      expect(await outbox()).toEqual([]);
      expect(await store.get('meta', META_KEYS.lastSyncedAt)).toMatchObject({
        value: expect.any(String),
      });
      expect(await store.get('meta', META_KEYS.initialSyncDone)).toMatchObject({ value: true });
    });

    it('sends operations in creation order and deletes with the base version in the query', async () => {
      const first = await stores.add({ name: 'Aurrera' });
      const second = await stores.add({ name: 'Carnicería' });
      await engine.runCycle();
      await stores.remove(first.uid);

      await engine.runCycle();

      expect(server.callsTo('PUT', '/stores/').map((call) => call.path)).toEqual([
        `/stores/${first.uid}`,
        `/stores/${second.uid}`,
      ]);
      const [del] = server.callsTo('DELETE', '/stores/');
      expect(del?.query.get('baseVersion')).toBe('1');
      expect(del?.headers.get('Idempotency-Key')).toEqual(expect.any(String));
      expect(await local(first.uid)).toBeUndefined();
      expect(server.records.get(first.uid)?.deletedAt).not.toBeNull();
    });

    it('downloads every page of the feed, applying upserts and deletions', async () => {
      server.remoteUpsert('remote-1', { name: 'Aurrera', description: null });
      server.remoteUpsert('remote-2', { name: 'Carnicería', description: null });
      server.remoteUpsert('remote-3', { name: 'Mercado', description: 'Sábados' });
      const progress: number[] = [];

      const first = await engine.runCycle(({ applied }) => progress.push(applied));

      expect(first).toMatchObject({ outcome: 'completed', pulled: 3 });
      expect(progress).toEqual([2, 3]); // pageSize 2: two pages
      expect(
        server.callsTo('GET', '/sync/changes').map((call) => call.query.get('cursor')),
      ).toEqual(['0', '2']);
      expect(await cursor()).toBe(3);
      expect(await local('remote-3')).toMatchObject({
        name: 'Mercado',
        version: 1,
        syncState: 'synced',
      });

      server.remoteDelete('remote-2');
      server.remoteUpsert('remote-1', { name: 'Bodega Aurrera', description: null });
      await engine.runCycle();

      expect(await local('remote-2')).toBeUndefined();
      expect(await local('remote-1')).toMatchObject({ name: 'Bodega Aurrera', version: 2 });
      expect(await cursor()).toBe(5);
    });

    it('rebases an edit made while the previous operation was in flight', async () => {
      const created = await stores.add({ name: 'Mercado' });
      server.intercept(async (call, proceed) => {
        if (call.method === 'PUT' && server.callsTo('PUT', '/stores/').length === 1) {
          // The user edits again while the first request is on the wire.
          await stores.rename(created.uid, { name: 'Mercado nuevo' });
        }
        return proceed();
      });

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 2, conflicts: 0 });
      expect(
        server
          .callsTo('PUT', '/stores/')
          .map((call) => (call.body as { baseVersion: number }).baseVersion),
      ).toEqual([0, 1]);
      expect(await local(created.uid)).toMatchObject({
        name: 'Mercado nuevo',
        version: 2,
        syncState: 'synced',
      });
      expect(server.records.get(created.uid)).toMatchObject({
        version: 2,
        data: { name: 'Mercado nuevo' },
      });
    });
  });

  describe('replay after a lost response', () => {
    it('resends the same opId and ends with one record on the server', async () => {
      const created = await stores.add({ name: 'Mercado' });
      const [queued] = await outbox();
      let dropped = false;
      server.intercept((call, proceed) => {
        if (call.method === 'PUT' && !dropped) {
          dropped = true;
          proceed(); // the server applies the write…
          throw new TypeError('Failed to fetch'); // …but the response never arrives
        }
        return proceed();
      });

      const first = await engine.runCycle();

      expect(first).toMatchObject({ outcome: 'retry', reason: 'network', pushed: 0 });
      expect(await outbox()).toMatchObject([
        { opId: queued?.opId, status: 'pending', attempts: 1 },
      ]);
      expect(await local(created.uid)).toMatchObject({ syncState: 'pending', version: 0 });
      expect(server.records.get(created.uid)?.version).toBe(1);

      const second = await engine.runCycle();

      expect(second).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0 });
      const keys = server
        .callsTo('PUT', '/stores/')
        .map((call) => call.headers.get('Idempotency-Key'));
      expect(keys).toEqual([queued?.opId, queued?.opId]);
      expect(server.records.size).toBe(1);
      expect(server.records.get(created.uid)?.version).toBe(1);
      expect(await local(created.uid)).toMatchObject({ version: 1, syncState: 'synced' });
      expect(await outbox()).toEqual([]);
    });

    it('does not turn an edit made after the lost response into a false conflict', async () => {
      const created = await stores.add({ name: 'Mercado' });
      let dropped = false;
      server.intercept((call, proceed) => {
        if (call.method === 'PUT' && !dropped) {
          dropped = true;
          proceed();
          throw new TypeError('Failed to fetch');
        }
        return proceed();
      });
      await engine.runCycle();

      // Offline edit: it must queue behind the operation whose outcome is unknown.
      await stores.rename(created.uid, { name: 'Mercado corregido' });
      expect(await outbox()).toHaveLength(2);

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 2, conflicts: 0, failed: 0 });
      expect(await store.count('conflicts')).toBe(0);
      expect(server.records.get(created.uid)).toMatchObject({
        version: 2,
        data: { name: 'Mercado corregido' },
      });
      expect(await local(created.uid)).toMatchObject({
        name: 'Mercado corregido',
        version: 2,
        syncState: 'synced',
      });
    });
  });

  describe('conflict', () => {
    it('stores both versions, marks the record and keeps sending the rest of the queue', async () => {
      const conflicted = await stores.add({ name: 'Mercado' });
      await engine.runCycle();
      // Another device edits the store; this device edits it too without having pulled.
      server.remoteUpsert(conflicted.uid, {
        name: 'Mercado (otro dispositivo)',
        description: null,
      });
      await stores.rename(conflicted.uid, { name: 'Mercado (este dispositivo)' });
      const other = await stores.add({ name: 'Carnicería' });

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 1 });
      const queue = await outbox();
      expect(queue).toMatchObject([{ uid: conflicted.uid, status: 'conflict' }]);

      const conflicts = await store.query<ConflictRecord>('conflicts');
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({
        opId: queue[0]?.opId,
        entity: 'store',
        uid: conflicted.uid,
        local: { name: 'Mercado (este dispositivo)' },
        remote: { name: 'Mercado (otro dispositivo)', version: 2 },
      });

      // The user's change is neither lost nor silently overwritten by the pull.
      expect(await local(conflicted.uid)).toMatchObject({
        name: 'Mercado (este dispositivo)',
        syncState: 'conflict',
      });
      expect(server.records.get(conflicted.uid)?.data.name).toBe('Mercado (otro dispositivo)');
      // The operation after the conflict was still sent.
      expect(await local(other.uid)).toMatchObject({ version: 1, syncState: 'synced' });
    });

    it('does not resend a conflicted operation on later cycles', async () => {
      const created = await stores.add({ name: 'Mercado' });
      await engine.runCycle();
      server.remoteUpsert(created.uid, { name: 'Remoto', description: null });
      await stores.rename(created.uid, { name: 'Local' });
      await engine.runCycle();
      const sent = server.callsTo('PUT', '/stores/').length;

      await engine.runCycle();

      expect(server.callsTo('PUT', '/stores/')).toHaveLength(sent);
      expect(await store.count('conflicts')).toBe(1);
    });
  });

  describe('rejected operations', () => {
    it('marks a validation failure as failed with the server message and continues', async () => {
      const bad = await stores.add({ name: 'Tienda' });
      const good = await stores.add({ name: 'Carnicería' });
      server.intercept((call, proceed) =>
        call.method === 'PUT' && call.path === `/stores/${bad.uid}`
          ? errorResponse(422, 'VALIDATION_ERROR', 'El nombre debe tener máximo 60 caracteres.', [
              { path: 'name', message: 'El nombre debe tener máximo 60 caracteres.' },
            ])
          : proceed(),
      );

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, failed: 1 });
      expect(await outbox()).toMatchObject([
        { uid: bad.uid, status: 'failed', lastError: 'El nombre debe tener máximo 60 caracteres.' },
      ]);
      expect(await local(bad.uid)).toMatchObject({ syncState: 'pending' });
      expect(await local(good.uid)).toMatchObject({ syncState: 'synced', version: 1 });
    });

    it('replaces a store refused with 409 DUPLICATE by the one another device created', async () => {
      server.remoteUpsert('remote-1', { name: 'Mercado', description: null });
      const duplicate = await stores.add({ name: 'Mercado' });

      const result = await engine.runCycle();

      // Refused on push, then folded into the downloaded store: no conflict
      // and nothing left to send.
      expect(result).toMatchObject({ outcome: 'completed', conflicts: 0 });
      expect(await outbox()).toEqual([]);
      expect(await store.count('conflicts')).toBe(0);
      expect(await local(duplicate.uid)).toBeUndefined();
      expect(await local('remote-1')).toMatchObject({ name: 'Mercado', syncState: 'synced' });
    });

    it('does not resend failed operations until the user changes the record', async () => {
      const bad = await stores.add({ name: 'Tienda' });
      let refuse = true;
      server.intercept((call, proceed) =>
        refuse && call.method === 'PUT' && call.path === `/stores/${bad.uid}`
          ? errorResponse(422, 'VALIDATION_ERROR', 'Nombre no permitido.', [
              { path: 'name', message: 'Nombre no permitido.' },
            ])
          : proceed(),
      );
      await engine.runCycle();
      await engine.runCycle();
      expect(server.callsTo('PUT', `/stores/${bad.uid}`)).toHaveLength(1);

      refuse = false;
      await stores.rename(bad.uid, { name: 'Tienda 2' });
      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1, failed: 0 });
      expect(await outbox()).toEqual([]);
      expect(await local(bad.uid)).toMatchObject({
        name: 'Tienda 2',
        version: 1,
        syncState: 'synced',
      });
    });
  });

  describe('network and server failures', () => {
    it('stops at the first network error, keeps the queue intact and skips the pull', async () => {
      await stores.add({ name: 'Aurrera' });
      await stores.add({ name: 'Carnicería' });
      server.intercept(() => {
        throw new TypeError('Failed to fetch');
      });

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'retry', reason: 'network', pushed: 0 });
      expect(server.callsTo('PUT', '/stores/')).toHaveLength(1); // the second one was not attempted
      expect(server.callsTo('GET', '/sync/changes')).toHaveLength(0);
      expect((await outbox()).map((op) => [op.status, op.attempts])).toEqual([
        ['pending', 1],
        ['pending', 0],
      ]);
      expect(await store.get('meta', META_KEYS.lastSyncedAt)).toBeUndefined();
    });

    it('treats a 5xx like a network error: retry later, nothing marked as failed', async () => {
      await stores.add({ name: 'Aurrera' });
      server.intercept(() => errorResponse(503, 'INTERNAL_ERROR', 'Servicio no disponible.'));

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'retry', reason: 'server', failed: 0 });
      expect(await outbox()).toMatchObject([{ status: 'pending', attempts: 1 }]);
    });

    it('passes the wait asked by a 429 and succeeds on the next cycle', async () => {
      const created = await stores.add({ name: 'Aurrera' });
      server.intercept(() =>
        errorResponse(429, 'RATE_LIMITED', 'Demasiadas peticiones.', undefined, {
          'Retry-After': '30',
        }),
      );
      expect(await engine.runCycle()).toMatchObject({
        outcome: 'retry',
        reason: 'rate-limited',
        retryAfterMs: 30_000,
      });

      server.intercept(null);
      expect(await engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
      expect(await local(created.uid)).toMatchObject({ syncState: 'synced' });
    });

    it('renews an expired access token once and completes the cycle', async () => {
      const created = await stores.add({ name: 'Aurrera' });
      server.expireAccessToken();

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pushed: 1 });
      expect(server.callsTo('POST', '/auth/refresh')).toHaveLength(1);
      expect(await local(created.uid)).toMatchObject({ syncState: 'synced' });
    });
  });

  describe('pull', () => {
    it('never overwrites a record that has a pending operation', async () => {
      const created = await stores.add({ name: 'Mercado' });
      await engine.runCycle();
      // Edited locally, and the queued edit cannot be sent in this cycle.
      await stores.rename(created.uid, { name: 'Mi cambio local' });
      server.remoteUpsert(created.uid, { name: 'Cambio remoto', description: null });
      server.remoteUpsert('remote-2', { name: 'Otra tienda', description: null });
      const [op] = await outbox();
      if (!op) throw new Error('expected a queued operation');
      await store.put<OutboxOperation>('outbox', { ...op, status: 'failed' }); // parked: not sent this cycle

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pulled: 2 });
      expect(await local(created.uid)).toMatchObject({
        name: 'Mi cambio local',
        version: 1,
        syncState: 'pending',
      });
      expect(await local('remote-2')).toMatchObject({ name: 'Otra tienda', syncState: 'synced' });
      // The cursor still advances: the remote version will surface as a conflict on push.
      expect(await cursor()).toBe(3);
    });

    it('does not resurrect a record deleted locally whose deletion is still queued', async () => {
      const created = await stores.add({ name: 'Mercado' });
      await engine.runCycle();
      await stores.remove(created.uid);
      server.remoteUpsert(created.uid, { name: 'Editada en otro dispositivo', description: null });

      const result = await engine.runCycle();

      // The delete was based on version 1; the server is at 2: conflict, nothing lost on either side.
      expect(result).toMatchObject({ conflicts: 1 });
      expect(await stores.listByName()).toEqual([]);
      expect(server.records.get(created.uid)?.deletedAt).toBeNull();
      expect(await store.query<ConflictRecord>('conflicts')).toMatchObject([
        { uid: created.uid, remote: { name: 'Editada en otro dispositivo' } },
      ]);
    });

    it('saves a page and its cursor atomically', async () => {
      server.remoteUpsert('remote-1', { name: 'Aurrera', description: null });
      server.remoteUpsert('remote-2', { name: 'Carnicería', description: null });
      store.failCursorWrites = true;

      const failed = await engine.runCycle().catch((error: unknown) => error);

      expect(failed).toBeInstanceOf(Error);
      // Neither the rows nor the cursor of the page were kept.
      expect(await store.count('stores', { includeDeleted: true })).toBe(0);
      expect(await cursor()).toBeUndefined();

      store.failCursorWrites = false;
      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pulled: 2 });
      expect(await store.count('stores')).toBe(2);
      expect(await cursor()).toBe(2);
    });

    it('applying the same page twice changes nothing', async () => {
      server.remoteUpsert('remote-1', { name: 'Aurrera', description: null });
      await engine.runCycle();
      const before = await store.query('stores');

      await store.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: 0 }); // simulate a replayed page
      await engine.runCycle();

      expect(await store.query('stores')).toEqual(before);
      expect(await cursor()).toBe(1);
    });

    it('restarts from zero when the server says the cursor expired', async () => {
      server.remoteUpsert('remote-1', { name: 'Aurrera', description: null });
      await store.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: 999 });
      server.intercept((call, proceed) =>
        call.path === '/sync/changes' && call.query.get('cursor') === '999'
          ? errorResponse(410, 'CURSOR_EXPIRED', 'Descarga completa requerida.')
          : proceed(),
      );

      const result = await engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', pulled: 1 });
      expect(
        server.callsTo('GET', '/sync/changes').map((call) => call.query.get('cursor')),
      ).toEqual(['999', '0']);
      expect(await local('remote-1')).toMatchObject({ name: 'Aurrera' });
    });
  });
});
