/**
 * The real sync stack against the real backend: `SyncEngine` and
 * `MemoryLocalStore` from @despensa/shared, driven through the web app's own
 * `ApiClient`, `createHttpSyncTransport` and `StoresRepository`. Only the
 * storage adapter (memory instead of IndexedDB) and the network conditions
 * (a fetch wrapper that can go offline or lose a response) are test doubles.
 */
import {
  META_KEYS,
  MemoryLocalStore,
  SyncEngine,
  type ConflictRecord,
  type MetaRow,
  type OutboxOperation,
} from '@despensa/shared';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '@/data/api/client';
import { StoresRepository, type LocalStoreRecord } from '@/data/repositories/stores-repository';
import { createHttpSyncTransport } from '@/data/sync/http-transport';
import {
  allChanges,
  createStore,
  createUser,
  deleteStore,
  lastSeq,
  listStores,
  login,
  putStore,
  type TestUser,
} from '../support/api';
import { API_URL } from '../support/env';

interface RecordedRequest {
  method: string;
  path: string;
  opId: string | null;
  /** HTTP status, or null when the caller never saw a response. */
  status: number | null;
}

interface Device {
  store: MemoryLocalStore;
  engine: SyncEngine;
  stores: StoresRepository;
  api: ApiClient;
  requests: RecordedRequest[];
  /** Requests fail before leaving the device. */
  goOffline(): void;
  goOnline(): void;
  /** The next `count` writes reach the server but their responses are lost. */
  loseNextResponses(count: number): void;
  writes(): RecordedRequest[];
  outbox(): Promise<OutboxOperation[]>;
  conflicts(): Promise<ConflictRecord[]>;
  cursor(): Promise<number>;
  byName(): Promise<Array<Pick<LocalStoreRecord, 'name' | 'version' | 'syncState'>>>;
}

/** A signed-in device of `user` with its own session, local database and network. */
async function createDevice(user: TestUser, options: { pageSize?: number } = {}): Promise<Device> {
  const session = await login(user.username, user.password);
  let refreshToken: string | null = session.body.refreshToken ?? null;
  let offline = false;
  let responsesToLose = 0;
  const requests: RecordedRequest[] = [];

  const flakyFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const entry: RecordedRequest = {
      method,
      path: url.pathname.replace(/^\/api/, ''),
      opId: headers.get('Idempotency-Key'),
      status: null,
    };
    requests.push(entry);
    if (offline) throw new TypeError('fetch failed (offline)');

    const response = await fetch(input, init);
    const isWrite = method === 'PUT' || method === 'DELETE';
    if (isWrite && responsesToLose > 0) {
      responsesToLose -= 1;
      await response.arrayBuffer(); // the server finished; the device never hears about it
      throw new TypeError('fetch failed (response lost)');
    }
    entry.status = response.status;
    return response;
  };

  const api = new ApiClient({
    baseUrl: API_URL,
    // Body mode, like the Android app: the refresh token lives on the device.
    refreshTokens: {
      mode: 'secure-storage',
      load: async () => refreshToken,
      save: async (token) => {
        refreshToken = token;
      },
      clear: async () => {
        refreshToken = null;
      },
    },
    runExclusive: (_name, task) => task(),
    fetch: flakyFetch,
  });
  api.setAccessToken(session.body.jwt);

  const store = new MemoryLocalStore();
  const engine = new SyncEngine(store, createHttpSyncTransport(api), {
    pageSize: options.pageSize,
  });
  const stores = new StoresRepository({ store });

  return {
    store,
    engine,
    stores,
    api,
    requests,
    goOffline: () => {
      offline = true;
    },
    goOnline: () => {
      offline = false;
    },
    loseNextResponses: (count) => {
      responsesToLose = count;
    },
    writes: () =>
      requests.filter((request) => request.method === 'PUT' || request.method === 'DELETE'),
    outbox: () => store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' }),
    conflicts: () => store.query<ConflictRecord>('conflicts'),
    cursor: async () => (await store.get<MetaRow<number>>('meta', META_KEYS.cursor))?.value ?? 0,
    byName: async () =>
      (await stores.listByName()).map(({ name, version, syncState }) => ({
        name,
        version,
        syncState,
      })),
  };
}

const serverNames = async (user: TestUser) =>
  (await listStores(user.jwt)).body.data.map((store) => store.name);

describe('offline creation', () => {
  it('a store created offline reaches the server exactly once when the connection returns', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);

    device.goOffline();
    const local = await device.stores.add({
      name: 'Mercado sin red',
      description: 'Creada sin conexión',
    });
    expect(local).toMatchObject({ version: 0, syncState: 'pending' });

    const offlineCycle = await device.engine.runCycle();
    expect(offlineCycle).toMatchObject({ outcome: 'retry', reason: 'network', pushed: 0 });
    expect(await serverNames(user)).toEqual([]);
    // Still on the device, still queued.
    expect(await device.byName()).toEqual([
      { name: 'Mercado sin red', version: 0, syncState: 'pending' },
    ]);
    expect(await device.outbox()).toHaveLength(1);

    device.goOnline();
    const cycle = await device.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });

    const onServer = (await listStores(user.jwt)).body.data;
    expect(onServer).toHaveLength(1);
    expect(onServer[0]).toMatchObject({
      uid: local.uid,
      version: 1,
      name: 'Mercado sin red',
      description: 'Creada sin conexión',
    });
    expect(await lastSeq(user.jwt)).toBe(1);

    // The device holds the confirmed record and nothing is left to send.
    const synced = await device.stores.get(local.uid);
    expect(synced).toMatchObject({ ...onServer[0], syncState: 'synced' });
    expect(await device.outbox()).toEqual([]);
    expect(await device.cursor()).toBe(1);

    // More cycles send nothing else.
    const writesBefore = device.writes().length;
    await device.engine.runCycle();
    await device.engine.runCycle();
    expect(device.writes()).toHaveLength(writesBefore);
    expect(await lastSeq(user.jwt)).toBe(1);
  });

  it('operations are sent in the order they were made', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);
    device.goOffline();
    for (const name of ['Primera', 'Segunda', 'Tercera']) await device.stores.add({ name });
    device.goOnline();

    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 3 });
    const { changes } = await allChanges(user.jwt);
    expect(changes.map((change) => change.record?.name)).toEqual(['Primera', 'Segunda', 'Tercera']);
  });
});

describe('retry after a lost response', () => {
  it('replaying a create whose response was lost does not duplicate the store', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);
    const local = await device.stores.add({ name: 'Respuesta perdida' });

    device.loseNextResponses(1);
    const first = await device.engine.runCycle();
    expect(first).toMatchObject({ outcome: 'retry', reason: 'network', pushed: 0 });
    // The server did apply it…
    expect(await serverNames(user)).toEqual(['Respuesta perdida']);
    // …but the device does not know: the operation stays queued with the same opId.
    const [queued] = await device.outbox();
    expect(queued).toMatchObject({ uid: local.uid, status: 'pending', attempts: 1 });

    const second = await device.engine.runCycle();
    expect(second).toMatchObject({ outcome: 'completed', pushed: 1, conflicts: 0, failed: 0 });

    const writes = device.writes();
    expect(writes).toHaveLength(2);
    expect(writes[0]?.opId).toBe(writes[1]?.opId);
    // The retry is recognized: 200, not a second 201.
    expect(writes[1]?.status).toBe(200);

    expect((await listStores(user.jwt)).body.data).toHaveLength(1);
    expect(await lastSeq(user.jwt)).toBe(1);
    expect(await device.byName()).toEqual([
      { name: 'Respuesta perdida', version: 1, syncState: 'synced' },
    ]);
    expect(await device.outbox()).toEqual([]);
  });

  it('an edit made after the lost response is applied on top, without conflict or duplicate', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);
    const local = await device.stores.add({ name: 'Antes' });

    device.loseNextResponses(1);
    await device.engine.runCycle();
    // The user keeps working while the outcome of the create is unknown.
    await device.stores.rename(local.uid, { name: 'Después' });
    expect(await device.outbox()).toHaveLength(2);

    const cycle = await device.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'completed', pushed: 2, conflicts: 0, failed: 0 });
    const onServer = (await listStores(user.jwt)).body.data;
    expect(onServer).toHaveLength(1);
    expect(onServer[0]).toMatchObject({ uid: local.uid, name: 'Después', version: 2 });
    expect(await device.byName()).toEqual([{ name: 'Después', version: 2, syncState: 'synced' }]);
    expect(await device.conflicts()).toEqual([]);
  });

  it('replaying an update and a delete whose responses were lost leaves a single change each', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);
    const local = await device.stores.add({ name: 'Uno' });
    await device.engine.runCycle();

    await device.stores.rename(local.uid, { name: 'Dos' });
    device.loseNextResponses(1);
    expect((await device.engine.runCycle()).outcome).toBe('retry');
    expect((await device.engine.runCycle()).outcome).toBe('completed');
    expect((await listStores(user.jwt)).body.data[0]).toMatchObject({ name: 'Dos', version: 2 });
    expect(await lastSeq(user.jwt)).toBe(2);

    await device.stores.remove(local.uid);
    device.loseNextResponses(1);
    expect((await device.engine.runCycle()).outcome).toBe('retry');
    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
    expect(await serverNames(user)).toEqual([]);
    expect(await lastSeq(user.jwt)).toBe(3);
    expect(await device.byName()).toEqual([]);
    expect(await device.outbox()).toEqual([]);
  });

  it('a server error mid-queue stops the cycle and the rest is sent later, once', async () => {
    const user = await createUser('Sync');
    const device = await createDevice(user);
    for (const name of ['A', 'B', 'C']) await device.stores.add({ name });

    device.loseNextResponses(1);
    expect((await device.engine.runCycle()).outcome).toBe('retry');
    // Only the first operation left the device.
    expect(device.writes()).toHaveLength(1);

    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 3 });
    expect(await serverNames(user)).toEqual(['A', 'B', 'C']);
    expect(await lastSeq(user.jwt)).toBe(3);
  });
});

describe('two devices of the same user', () => {
  it('converge: creations, edits and deletions travel both ways', async () => {
    const user = await createUser('Two');
    const phone = await createDevice(user);
    const laptop = await createDevice(user);

    const fromPhone = await phone.stores.add({ name: 'Del teléfono' });
    await phone.engine.runCycle();
    await laptop.stores.add({ name: 'De la laptop' });
    expect(await laptop.engine.runCycle()).toMatchObject({
      outcome: 'completed',
      pushed: 1,
      pulled: 2,
    });
    await phone.engine.runCycle();

    const expected = [
      { name: 'De la laptop', version: 1, syncState: 'synced' },
      { name: 'Del teléfono', version: 1, syncState: 'synced' },
    ];
    expect(await phone.byName()).toEqual(expected);
    expect(await laptop.byName()).toEqual(expected);

    // Edit on the laptop shows up on the phone.
    await laptop.stores.rename(fromPhone.uid, {
      name: 'Del teléfono (editada)',
      description: 'desde la laptop',
    });
    await laptop.engine.runCycle();
    await phone.engine.runCycle();
    expect(await phone.stores.get(fromPhone.uid)).toMatchObject({
      name: 'Del teléfono (editada)',
      description: 'desde la laptop',
      version: 2,
      syncState: 'synced',
    });

    // Both devices hold exactly what the server holds.
    const onServer = (await listStores(user.jwt)).body.data;
    for (const device of [phone, laptop]) {
      const local = (await device.stores.listByName()).map(
        ({ syncState: _syncState, ...record }) => record,
      );
      expect(local).toEqual(onServer);
      expect(await device.cursor()).toBe(await lastSeq(user.jwt));
      expect(await device.outbox()).toEqual([]);
    }
  });

  it('a deletion on one device removes the record from the other', async () => {
    const user = await createUser('Two');
    const phone = await createDevice(user);
    const laptop = await createDevice(user);
    const store = await phone.stores.add({ name: 'Efímera' });
    await phone.engine.runCycle();
    await laptop.engine.runCycle();
    expect(await laptop.byName()).toHaveLength(1);

    await phone.stores.remove(store.uid);
    expect(await phone.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
    await laptop.engine.runCycle();

    expect(await laptop.byName()).toEqual([]);
    expect(await laptop.store.count('stores', { includeDeleted: true })).toBe(0);
    expect(await phone.store.count('stores', { includeDeleted: true })).toBe(0);
    expect(await serverNames(user)).toEqual([]);
  });

  it('a fresh device downloads everything page by page, including what was deleted', async () => {
    const user = await createUser('Two');
    const uids: string[] = [];
    for (let index = 0; index < 9; index += 1)
      uids.push((await createStore(user.jwt, `Tienda ${index}`)).uid);
    await deleteStore(user.jwt, uids[4] ?? '', 1);
    await putStore(user.jwt, { name: 'Tienda 0 bis' }, { uid: uids[0], baseVersion: 1 });

    const device = await createDevice(user, { pageSize: 2 });
    const progress: number[] = [];
    const cycle = await device.engine.runCycle((update) => progress.push(update.applied));
    expect(cycle).toMatchObject({ outcome: 'completed', pulled: 9 });
    expect(progress).toEqual([2, 4, 6, 8, 9]);
    expect((await device.byName()).map((store) => store.name)).toEqual(
      (await listStores(user.jwt)).body.data.map((store) => store.name),
    );
    expect(await device.cursor()).toBe(11);
    expect(
      await device.store.get<MetaRow<boolean>>('meta', META_KEYS.initialSyncDone),
    ).toMatchObject({ value: true });
  });

  it('the same name created offline on two devices: one wins and the other device adopts it', async () => {
    const user = await createUser('Two');
    const phone = await createDevice(user);
    const laptop = await createDevice(user);
    await phone.stores.add({ name: 'Mercado' });
    await laptop.stores.add({ name: 'mercado' });

    expect(await phone.engine.runCycle()).toMatchObject({ pushed: 1, failed: 0 });
    const cycle = await laptop.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'completed', pushed: 0, conflicts: 0 });

    expect(await serverNames(user)).toEqual(['Mercado']);
    // BUG-017: the store refused as a duplicate is replaced by the one that
    // won, so nothing stays queued and the laptop does not show two stores.
    expect(await laptop.outbox()).toEqual([]);
    expect(await laptop.byName()).toEqual([{ name: 'Mercado', version: 1, syncState: 'synced' }]);
  });
});

describe('local list order', () => {
  // BUG-010: GET /stores orders by name ignoring case and accents
  // (API_SPECIFICATION §4); StoresRepository.listByName() orders by raw code
  // units, so the same stores are listed in another order on the device.
  it('BUG-010: the device lists stores in the same order as GET /stores', async () => {
    const user = await createUser('Ord');
    for (const name of ['zapatería', 'Águila', 'bodega', 'Ábaco', 'CARNICERÍA', 'aurrera']) {
      await createStore(user.jwt, name);
    }
    const device = await createDevice(user);
    await device.engine.runCycle();

    const onServer = (await listStores(user.jwt)).body.data.map((store) => store.name);
    expect(onServer).toEqual(['Ábaco', 'Águila', 'aurrera', 'bodega', 'CARNICERÍA', 'zapatería']);
    expect((await device.byName()).map((store) => store.name)).toEqual(onServer);
  });
});

describe('conflicts', () => {
  async function twoDevicesWithOneStore() {
    const user = await createUser('Conf');
    const phone = await createDevice(user);
    const laptop = await createDevice(user);
    const store = await phone.stores.add({ name: 'Original', description: 'v1' });
    await phone.engine.runCycle();
    await laptop.engine.runCycle();
    return { user, phone, laptop, uid: store.uid };
  }

  it('concurrent edits: the second device gets a conflict stored locally and the server is not overwritten', async () => {
    const { user, phone, laptop, uid } = await twoDevicesWithOneStore();

    await phone.stores.rename(uid, { name: 'Versión del teléfono' });
    await laptop.stores.rename(uid, {
      name: 'Versión de la laptop',
      description: 'trabajo sin enviar',
    });

    expect(await phone.engine.runCycle()).toMatchObject({ pushed: 1, conflicts: 0 });
    const cycle = await laptop.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'completed', pushed: 0, conflicts: 1, failed: 0 });

    // Server: the phone's version, untouched by the laptop.
    const [onServer] = (await listStores(user.jwt)).body.data;
    expect(onServer).toMatchObject({ uid, name: 'Versión del teléfono', version: 2 });
    expect(await lastSeq(user.jwt)).toBe(2);

    // Laptop: its own work is still there, flagged, with the server version kept next to it.
    expect(await laptop.stores.get(uid)).toMatchObject({
      name: 'Versión de la laptop',
      description: 'trabajo sin enviar',
      syncState: 'conflict',
    });
    const conflicts = await laptop.conflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ entity: 'store', uid });
    expect(conflicts[0]?.local).toMatchObject({
      name: 'Versión de la laptop',
      description: 'trabajo sin enviar',
    });
    expect(conflicts[0]?.remote).toEqual(onServer);
    const [op] = await laptop.outbox();
    expect(op).toMatchObject({ uid, status: 'conflict', opId: conflicts[0]?.opId });

    // More cycles neither resend the losing change nor drop it.
    const writesBefore = laptop.writes().length;
    await laptop.engine.runCycle();
    await phone.engine.runCycle();
    await laptop.engine.runCycle();
    expect(laptop.writes()).toHaveLength(writesBefore);
    expect((await listStores(user.jwt)).body.data[0]).toEqual(onServer);
    expect(await laptop.stores.get(uid)).toMatchObject({
      name: 'Versión de la laptop',
      syncState: 'conflict',
    });
    expect(await laptop.conflicts()).toHaveLength(1);
    expect(await phone.stores.get(uid)).toMatchObject({
      name: 'Versión del teléfono',
      syncState: 'synced',
    });
  });

  it('a later change on the server refreshes the remote side of a stored conflict', async () => {
    const { user, phone, laptop, uid } = await twoDevicesWithOneStore();
    await phone.stores.rename(uid, { name: 'Teléfono 1' });
    await laptop.stores.rename(uid, { name: 'Laptop' });
    await phone.engine.runCycle();
    await laptop.engine.runCycle();

    await phone.stores.rename(uid, { name: 'Teléfono 2' });
    await phone.engine.runCycle();
    await laptop.engine.runCycle();

    const [conflict] = await laptop.conflicts();
    expect(conflict?.remote).toMatchObject({ name: 'Teléfono 2', version: 3 });
    expect(conflict?.local).toMatchObject({ name: 'Laptop' });
    expect((await listStores(user.jwt)).body.data[0]).toMatchObject({
      name: 'Teléfono 2',
      version: 3,
    });
  });

  it('edited here, deleted there: the local edit survives as a conflict whose remote side is a tombstone', async () => {
    const { user, phone, laptop, uid } = await twoDevicesWithOneStore();
    await phone.stores.remove(uid);
    await laptop.stores.rename(uid, { name: 'Editada tras el borrado' });

    await phone.engine.runCycle();
    expect(await laptop.engine.runCycle()).toMatchObject({ conflicts: 1, pushed: 0 });

    expect(await serverNames(user)).toEqual([]);
    expect(await laptop.stores.get(uid)).toMatchObject({
      name: 'Editada tras el borrado',
      syncState: 'conflict',
    });
    const [conflict] = await laptop.conflicts();
    expect(conflict?.local).toMatchObject({ name: 'Editada tras el borrado' });
    // The remote side says what was deleted and at which version, to resolve against it.
    expect(conflict?.remote).toMatchObject({
      uid,
      deletedAt: expect.any(String),
      version: expect.any(Number),
    });
  });

  it('deleted here, edited there: the deletion is not applied and the edit is kept on the server', async () => {
    const { user, phone, laptop, uid } = await twoDevicesWithOneStore();
    await phone.stores.rename(uid, { name: 'Editada en el teléfono' });
    await laptop.stores.remove(uid);

    await phone.engine.runCycle();
    expect(await laptop.engine.runCycle()).toMatchObject({ conflicts: 1, pushed: 0 });

    expect(await serverNames(user)).toEqual(['Editada en el teléfono']);
    const [conflict] = await laptop.conflicts();
    expect(conflict?.remote).toMatchObject({ name: 'Editada en el teléfono', version: 2 });
    const [op] = await laptop.outbox();
    expect(op).toMatchObject({ type: 'delete', status: 'conflict' });
  });

  it('a downloaded change never overwrites an edit made while the cycle was running', async () => {
    const { user, phone, laptop, uid } = await twoDevicesWithOneStore();
    await phone.stores.rename(uid, { name: 'Del servidor' });
    await phone.engine.runCycle();

    // The user edits on the laptop right after the push pass, while the feed is being downloaded.
    const real = createHttpSyncTransport(laptop.api);
    let edited = false;
    const interleaved = new SyncEngine(laptop.store, {
      push: real.push,
      pull: async (cursor, limit) => {
        if (!edited) {
          edited = true;
          await laptop.stores.rename(uid, { name: 'Local sin enviar' });
        }
        return real.pull(cursor, limit);
      },
    });
    expect(await interleaved.runCycle()).toMatchObject({ outcome: 'completed', pulled: 1 });
    // The page carried the server's version of that record; the local edit stayed.
    expect(await laptop.stores.get(uid)).toMatchObject({
      name: 'Local sin enviar',
      syncState: 'pending',
    });
    expect(await laptop.cursor()).toBe(2);

    // When it is sent, it is a conflict (the server moved on), never a silent overwrite either way.
    expect(await laptop.engine.runCycle()).toMatchObject({ conflicts: 1, pushed: 0 });
    expect(await laptop.stores.get(uid)).toMatchObject({
      name: 'Local sin enviar',
      syncState: 'conflict',
    });
    expect((await laptop.conflicts())[0]?.remote).toMatchObject({
      name: 'Del servidor',
      version: 2,
    });
    expect((await listStores(user.jwt)).body.data[0]).toMatchObject({
      name: 'Del servidor',
      version: 2,
    });
  });
});

describe('compaction', () => {
  it('ten offline edits of a synced store travel as one request', async () => {
    const user = await createUser('Comp');
    const device = await createDevice(user);
    const store = await device.stores.add({ name: 'Edición 0' });
    await device.engine.runCycle();
    const writesBefore = device.writes().length;

    device.goOffline();
    for (let edit = 1; edit <= 10; edit += 1) {
      await device.stores.rename(store.uid, {
        name: `Edición ${edit}`,
        description: `cambio ${edit}`,
      });
    }
    expect(await device.outbox()).toHaveLength(1);
    device.goOnline();

    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
    const writes = device.writes().slice(writesBefore);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'PUT', path: `/stores/${store.uid}`, status: 200 });

    // One version step on the server, with the last content.
    expect((await listStores(user.jwt)).body.data).toEqual([
      expect.objectContaining({
        uid: store.uid,
        name: 'Edición 10',
        description: 'cambio 10',
        version: 2,
      }),
    ]);
    expect(await lastSeq(user.jwt)).toBe(2);
  });

  it('a store created and edited ten times offline is created with one request', async () => {
    const user = await createUser('Comp');
    const device = await createDevice(user);
    device.goOffline();
    const store = await device.stores.add({ name: 'Borrador 0' });
    for (let edit = 1; edit <= 10; edit += 1)
      await device.stores.rename(store.uid, { name: `Borrador ${edit}` });
    device.goOnline();

    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
    expect(device.writes()).toHaveLength(1);
    expect(device.writes()[0]?.status).toBe(201);
    expect((await listStores(user.jwt)).body.data[0]).toMatchObject({
      name: 'Borrador 10',
      version: 1,
    });
  });

  it('a store created and deleted offline never reaches the server', async () => {
    const user = await createUser('Comp');
    const device = await createDevice(user);
    device.goOffline();
    const store = await device.stores.add({ name: 'Nunca existió' });
    await device.stores.rename(store.uid, { name: 'Nunca existió, editada' });
    await device.stores.remove(store.uid);
    device.goOnline();

    expect(await device.outbox()).toEqual([]);
    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 0 });
    expect(device.writes()).toEqual([]);
    expect(await lastSeq(user.jwt)).toBe(0);
    expect(await device.byName()).toEqual([]);
  });

  it('edits followed by a delete of a synced store send a single DELETE', async () => {
    const user = await createUser('Comp');
    const device = await createDevice(user);
    const store = await device.stores.add({ name: 'Para borrar' });
    await device.engine.runCycle();
    const writesBefore = device.writes().length;

    await device.stores.rename(store.uid, { name: 'Editada antes de borrar' });
    await device.stores.remove(store.uid);
    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });

    const writes = device.writes().slice(writesBefore);
    expect(writes.map((write) => write.method)).toEqual(['DELETE']);
    expect(writes[0]?.status).toBe(204);
    expect(await serverNames(user)).toEqual([]);
    expect(await lastSeq(user.jwt)).toBe(2);
  });
});

describe('session and server state', () => {
  it('an expired access token is renewed with the refresh token and the queue is sent', async () => {
    const user = await createUser('Tok');
    const device = await createDevice(user);
    await device.stores.add({ name: 'Con token vencido' });
    device.api.setAccessToken('expired.access.token');

    expect(await device.engine.runCycle()).toMatchObject({ outcome: 'completed', pushed: 1 });
    expect(await serverNames(user)).toEqual(['Con token vencido']);
    const paths = device.requests.map(
      (request) => `${request.method} ${request.path} ${request.status}`,
    );
    expect(paths.filter((path) => path.startsWith('POST /auth/refresh'))).toEqual([
      'POST /auth/refresh 200',
    ]);
    // The write was tried, refused, and repeated once with the new token.
    expect(device.writes().map((write) => write.status)).toEqual([401, 201]);
    expect(device.writes()[0]?.opId).toBe(device.writes()[1]?.opId);
  });

  it('a revoked session stops the cycle without losing the queue', async () => {
    const user = await createUser('Tok');
    const device = await createDevice(user);
    await device.stores.add({ name: 'Sesión revocada' });
    // Revoke the device's session from "elsewhere" and drop its access token.
    await device.api.request('POST', '/auth/logout', { body: { refreshToken: 'unused' } });
    device.api.setAccessToken(null);

    const cycle = await device.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'retry', reason: 'auth', pushed: 0 });
    expect(await serverNames(user)).toEqual([]);
    expect(await device.outbox()).toHaveLength(1);
    expect(await device.byName()).toEqual([
      { name: 'Sesión revocada', version: 0, syncState: 'pending' },
    ]);
  });

  it('the data of another account never enters this device', async () => {
    const [alice, bob] = await Promise.all([createUser('Iso'), createUser('Iso')]);
    await createStore(alice.jwt, 'Privada de Alice');
    const bobDevice = await createDevice(bob);
    expect(await bobDevice.engine.runCycle()).toMatchObject({ outcome: 'completed', pulled: 0 });
    expect(await bobDevice.byName()).toEqual([]);
    expect(await bobDevice.cursor()).toBe(0);
  });

  it('410 CURSOR_EXPIRED: the device starts over from cursor 0 and ends with the server data', async () => {
    const user = await createUser('Exp');
    const kept = await createStore(user.jwt, 'Sigue en el servidor');
    const device = await createDevice(user);
    await device.engine.runCycle();

    // The device is ahead of the server, as after a database restore.
    await device.store.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: 500 });
    const cycle = await device.engine.runCycle();
    expect(cycle).toMatchObject({ outcome: 'completed', pulled: 1 });
    expect(await device.cursor()).toBe(1);
    expect(await device.stores.get(kept.uid)).toMatchObject({
      name: 'Sigue en el servidor',
      syncState: 'synced',
    });
    const feed = device.requests
      .filter((request) => request.path === '/sync/changes')
      .map((request) => request.status);
    expect(feed.slice(-2)).toEqual([410, 200]);
  });

  // BUG-009: API_SPECIFICATION §8 says that on 410 the client deletes its
  // synced data and downloads from 0. The engine only resets the cursor, so a
  // record the restored server no longer has stays on the device forever.
  it('BUG-009: after 410 the device drops synced records the server does not have', async () => {
    const user = await createUser('Exp');
    await createStore(user.jwt, 'Sigue en el servidor');
    const device = await createDevice(user);
    await device.engine.runCycle();

    // A synced record that only this device knows (the server lost it in a restore).
    await device.store.put('stores', {
      uid: crypto.randomUUID(),
      version: 3,
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      name: 'Fantasma',
      description: null,
      syncState: 'synced',
    });
    await device.store.put<MetaRow<number>>('meta', { key: META_KEYS.cursor, value: 500 });

    await device.engine.runCycle();
    expect((await device.byName()).map((store) => store.name)).toEqual(['Sigue en el servidor']);
  });
});
