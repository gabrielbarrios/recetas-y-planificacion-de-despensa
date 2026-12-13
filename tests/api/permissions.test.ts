import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createStore,
  createUser,
  deleteStore,
  expectError,
  getChanges,
  lastSeq,
  listStores,
  login,
  putStore,
  type StoreRecord,
  type TestUser,
} from '../support/api';
import { API_ORIGIN } from '../support/env';
import { unique, uuid } from '../support/ids';

let alice: TestUser;
let bob: TestUser;
let aliceStore: StoreRecord;
let aliceCreateOpId: string;
let aliceDeleted: StoreRecord;

beforeAll(async () => {
  [alice, bob] = await Promise.all([createUser('Alice'), createUser('Bob')]);
  const created = await putStore(alice.jwt, {
    name: `Privada de Alice ${unique()}`,
    description: 'secreto',
  });
  aliceStore = created.body.data;
  aliceCreateOpId = created.opId;
  aliceDeleted = await createStore(alice.jwt, `Borrada de Alice ${unique()}`);
  await deleteStore(alice.jwt, aliceDeleted.uid, 1);
});

/** Everything Bob can see through the API, as one string to search in. */
async function everythingBobSees(): Promise<string> {
  const responses = await Promise.all([
    listStores(bob.jwt),
    getChanges(bob.jwt, { cursor: 0 }),
    call('GET', '/sync/status', { token: bob.jwt }),
    call('GET', '/users/me', { token: bob.jwt }),
  ]);
  return responses.map((response) => response.text).join('\n');
}

describe('permission matrix §11 — stores of another user', () => {
  it('B never sees A stores in GET /stores nor in /sync/changes', async () => {
    const seen = await everythingBobSees();
    expect(seen).not.toContain(aliceStore.uid);
    expect(seen).not.toContain(aliceDeleted.uid);
    expect(seen).not.toContain('Alice');
    expect(seen).not.toContain(alice.email);

    expect((await listStores(bob.jwt)).body.data).toEqual([]);
    const feed = await allChanges(bob.jwt);
    expect(feed.changes).toEqual([]);
    expect(await lastSeq(bob.jwt)).toBe(0);
  });

  it('B cannot scope a read to A with query parameters', async () => {
    for (const query of [
      `owner=${alice.id}`,
      `filters[owner]=${alice.id}`,
      `filters[owner][id][$eq]=${alice.id}`,
      `userId=${alice.id}&user=${alice.id}`,
      'populate[owner]=*&filters[uid][$notNull]=true',
    ]) {
      const stores = await call<{ data: StoreRecord[] }>('GET', `/stores?${query}`, {
        token: bob.jwt,
      });
      expect(stores.status).toBe(200);
      expect(stores.body.data).toEqual([]);
      const feed = await call('GET', `/sync/changes?cursor=0&${query}`, { token: bob.jwt });
      expect(feed.status).toBe(200);
      expect(feed.text).not.toContain(aliceStore.uid);
    }
  });

  it('B probing A uid gets 404 with every baseVersion, exactly like a uid that exists nowhere', async () => {
    const missing = await putStore(bob.jwt, { name: `Sonda ${unique()}` }, { baseVersion: 5 });
    expectError(missing, 404, 'NOT_FOUND');

    for (const baseVersion of [0, 1, 2, 5]) {
      for (const target of [aliceStore, aliceDeleted]) {
        const response = await putStore(
          bob.jwt,
          { name: `Robo ${unique()}` },
          { uid: target.uid, baseVersion },
        );
        expectError(response, 404, 'NOT_FOUND');
        // Indistinguishable from "does not exist": same body, no `current`.
        expect(response.body).toEqual(missing.body);
        expect(response.text).not.toContain('Alice');
      }
    }
  });

  it('B replaying A Idempotency-Key gets 404, not the record', async () => {
    for (const baseVersion of [0, 1]) {
      const response = await putStore(
        bob.jwt,
        { name: aliceStore.name },
        { uid: aliceStore.uid, opId: aliceCreateOpId, baseVersion },
      );
      expectError(response, 404, 'NOT_FOUND');
      expect(response.text).not.toContain(aliceStore.name);
    }
  });

  it('B cannot delete A stores: 404 with every baseVersion, also for one already deleted', async () => {
    for (const baseVersion of [0, 1, 2]) {
      expectError(await deleteStore(bob.jwt, aliceStore.uid, baseVersion), 404, 'NOT_FOUND');
      // A deleted store of A answers 204 to A but 404 to B.
      expectError(await deleteStore(bob.jwt, aliceDeleted.uid, baseVersion), 404, 'NOT_FOUND');
    }
    expectError(await deleteStore(bob.jwt, aliceStore.uid, 1, aliceCreateOpId), 404, 'NOT_FOUND');
  });

  it('after every attempt of B, A data is untouched and B wrote nothing', async () => {
    const stores = (await listStores(alice.jwt)).body.data;
    expect(stores).toEqual([aliceStore]);
    expect(await lastSeq(bob.jwt)).toBe(0);
    expect((await listStores(bob.jwt)).body.data).toEqual([]);
  });

  it('B cannot learn that A has a store with a given name', async () => {
    // Same name as A's store: no DUPLICATE for B.
    const response = await putStore(bob.jwt, { name: aliceStore.name });
    expect(response.status).toBe(201);
    await deleteStore(bob.jwt, response.uid, 1);
  });

  it('a body that names another owner still writes to the caller', async () => {
    const response = await putStore(bob.jwt, {
      name: `Para Alice ${unique()}`,
      owner: alice.id,
      user: alice.id,
    });
    expect(response.status).toBe(201);
    expect((await listStores(alice.jwt)).body.data).toEqual([aliceStore]);
    expect((await listStores(bob.jwt)).body.data.map((store) => store.uid)).toContain(response.uid);
    await deleteStore(bob.jwt, response.uid, 1);
  });

  it('two users writing at the same time keep separate, gap-free sequences', async () => {
    const [one, two] = await Promise.all([createUser('Par'), createUser('Par')]);
    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        Promise.all([createStore(one.jwt, `Uno ${index}`), createStore(two.jwt, `Dos ${index}`)]),
      ),
    );
    for (const [who, prefix] of [
      [one, 'Uno'],
      [two, 'Dos'],
    ] as const) {
      const { changes } = await allChanges(who.jwt);
      expect(changes.map((change) => change.changeSeq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(changes.every((change) => change.record?.name.startsWith(prefix))).toBe(true);
    }
  });
});

describe('permission matrix §11 — without authentication', () => {
  const uid = uuid();
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/stores'],
    ['PUT', `/stores/${uid}`, { baseVersion: 0, data: { name: 'Anónima' } }],
    ['DELETE', `/stores/${uid}?baseVersion=1`],
    ['GET', '/sync/changes'],
    ['GET', '/sync/changes?cursor=0&limit=1'],
    ['GET', '/sync/status'],
    ['GET', '/users/me'],
    ['POST', '/auth/logout', {}],
    [
      'POST',
      '/auth/change-password',
      { currentPassword: 'x', password: 'Nueva-123456', passwordConfirmation: 'Nueva-123456' },
    ],
  ];

  it.each(routes)('%s %s → 401 UNAUTHENTICATED', async (method, path, body) => {
    const response = await call(method, path, { body, opId: uuid() });
    expectError(response, 401, 'UNAUTHENTICATED');
    expect(response.text).not.toContain('"data"');
  });

  it.each(routes)(
    '%s %s with an invalid token → 401 UNAUTHENTICATED',
    async (method, path, body) => {
      const response = await call(method, path, { body, opId: uuid(), token: 'abc.def.ghi' });
      expectError(response, 401, 'UNAUTHENTICATED');
    },
  );

  it('a 401 on a write creates nothing', async () => {
    const response = await putStore(null, { name: 'Anónima' }, { uid });
    expectError(response, 401, 'UNAUTHENTICATED');
    // The uid is still free for a real user.
    const created = await putStore(alice.jwt, { name: `Libre ${unique()}` }, { uid });
    expect(created.status).toBe(201);
    await deleteStore(alice.jwt, uid, 1);
  });
});

describe('routes that must not exist', () => {
  // Core and plugin routes removed from the content API: no data for anybody.
  const removed: Array<[string, string]> = [
    ['GET', '/users'],
    ['GET', '/users/1'],
    ['GET', '/users/count'],
    ['POST', '/users'],
    ['PUT', '/users/1'],
    ['DELETE', '/users/1'],
    ['GET', '/stores/1'],
    ['GET', '/stores/count'],
    ['GET', '/sync-states'],
    ['GET', '/sync-states/1'],
    ['POST', '/sync-states'],
    ['GET', '/sync-state'],
    ['GET', '/users-permissions/roles'],
    ['GET', '/users-permissions/roles/1'],
    ['GET', '/users-permissions/permissions'],
    ['GET', '/users-permissions/routes'],
    ['GET', '/roles'],
    ['GET', '/permissions'],
    ['GET', '/connect/google'],
    ['GET', '/connect/github/callback'],
    ['GET', '/auth/google/callback'],
    ['GET', '/auth/email-confirmation?confirmation=abc'],
    ['POST', '/auth/send-email-confirmation'],
    ['GET', '/auth/sessions'],
    ['POST', '/auth/local/logout'],
  ];

  it.each(removed)('%s %s → 404 for anonymous and authenticated callers', async (method, path) => {
    const body = method === 'GET' ? undefined : {};
    for (const token of [null, bob.jwt]) {
      const response = await call(method, path, { token, body });
      expectError(response, 404, 'NOT_FOUND');
      expect(response.text).not.toContain(alice.email);
      expect(response.text).not.toContain(bob.email);
    }
  });

  // Content API routes of other built-in plugins: no permission is granted,
  // so nobody gets data out of them.
  const otherPlugins: Array<[string, string]> = [
    ['GET', '/upload/files'],
    ['GET', '/upload/files/1'],
    ['POST', '/upload'],
    ['POST', '/email'],
    ['GET', '/content-type-builder/content-types'],
    ['GET', '/content-type-builder/components'],
    ['GET', '/i18n/locales'],
  ];

  it.each(otherPlugins)('%s %s gives no data and performs no action', async (method, path) => {
    const body = method === 'GET' ? undefined : { to: 'x@example.test', subject: 'x', text: 'x' };
    for (const token of [null, bob.jwt]) {
      const response = await call(method, path, { token, body });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
      expect(Object.keys(response.body as object)).toEqual(['error']);
    }
  });

  // BUG-003 (documentation vs implementation): API_SPECIFICATION §1 says any
  // route outside the document answers 404 NOT_FOUND; these answer 401 / 403.
  it.each(otherPlugins)(
    'BUG-003: %s %s answers 404 NOT_FOUND as documented',
    async (method, path) => {
      const body = method === 'GET' ? undefined : {};
      expectError(await call(method, path, { token: bob.jwt, body }), 404, 'NOT_FOUND');
      expectError(await call(method, path, { body }), 404, 'NOT_FOUND');
    },
  );

  it('the admin and content-manager APIs do not accept a user token', async () => {
    for (const path of [
      '/admin/users/me',
      '/content-manager/collection-types/api::store.store',
      '/content-manager/collection-types/plugin::users-permissions.user',
      '/users-permissions/roles',
    ]) {
      const response = await fetch(`${API_ORIGIN}${path}`, {
        headers: { Authorization: `Bearer ${bob.jwt}` },
      });
      expect([401, 403, 404], `${path} -> ${response.status}`).toContain(response.status);
      const text = await response.text();
      expect(text).not.toContain(alice.email);
      expect(text).not.toContain(aliceStore.uid);
    }
  });
});

describe('sessions and tokens', () => {
  it('a blocked or deleted account is not tested here: no endpoint exists to block or delete (Phase 9)', () => {
    // Documented in the QA report under "Sin probar".
    expect(true).toBe(true);
  });

  it('the token of one user never resolves to another user', async () => {
    const [meAlice, meBob] = await Promise.all([
      call('GET', '/users/me', { token: alice.jwt }),
      call('GET', '/users/me', { token: bob.jwt }),
    ]);
    expect(meAlice.body).toEqual({ id: alice.id, username: alice.username, email: alice.email });
    expect(meBob.body).toEqual({ id: bob.id, username: bob.username, email: bob.email });
  });

  it('signing in again as B on a client that held A gives B data only', async () => {
    const session = await login(bob.username, bob.password);
    const stores = await listStores(session.body.jwt);
    expect(stores.body.data).toEqual((await listStores(bob.jwt)).body.data);
    expect(stores.text).not.toContain(aliceStore.uid);
  });
});
