import { describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  call,
  createStore,
  createUser,
  deleteStore,
  detailPaths,
  expectError,
  getChanges,
  lastSeq,
  listStores,
  putStore,
  type ChangesPage,
  type StoreRecord,
} from '../support/api';
import { uuid } from '../support/ids';

describe('GET /sync/status', () => {
  it('lastSeq is 0 for a user that never wrote, with catalogVersion and serverTime', async () => {
    const user = await createUser('Sta');
    const response = await call<{ data: Record<string, unknown> }>('GET', '/sync/status', {
      token: user.jwt,
    });
    expect(response.status).toBe(200);
    expect(Object.keys(response.body.data).sort()).toEqual([
      'catalogVersion',
      'lastSeq',
      'serverTime',
    ]);
    expect(response.body.data).toMatchObject({ lastSeq: 0 });
    // The global catalog is seeded at boot, so its version starts at 1.
    expect(response.body.data.catalogVersion).toBeGreaterThanOrEqual(1);
    expect(response.body.data.serverTime).toMatch(ISO_RE);
    expect(Math.abs(Date.parse(String(response.body.data.serverTime)) - Date.now())).toBeLessThan(
      60_000,
    );
  });

  it('lastSeq advances by one per accepted write (create, update, delete) and not on rejected ones', async () => {
    const user = await createUser('Sta');
    const store = await createStore(user.jwt, 'Uno');
    expect(await lastSeq(user.jwt)).toBe(1);
    await putStore(user.jwt, { name: 'Uno bis' }, { uid: store.uid, baseVersion: 1 });
    expect(await lastSeq(user.jwt)).toBe(2);
    await putStore(user.jwt, { name: 'Stale' }, { uid: store.uid, baseVersion: 1 }); // 409
    await putStore(user.jwt, { name: '' }); // 422
    await putStore(user.jwt, { name: 'uno BIS' }); // 409 DUPLICATE
    expect(await lastSeq(user.jwt)).toBe(2);
    await deleteStore(user.jwt, store.uid, 2);
    expect(await lastSeq(user.jwt)).toBe(3);
  });
});

describe('GET /sync/changes', () => {
  it('empty feed: no changes, nextCursor 0, hasMore false', async () => {
    const user = await createUser('Feed');
    const response = await getChanges(user.jwt);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { changes: [], nextCursor: 0, hasMore: false } });
  });

  it('orders by changeSeq; each change has the documented shape and the same record as its PUT', async () => {
    const user = await createUser('Feed');
    const created: StoreRecord[] = [];
    for (const name of ['Zeta', 'Alfa', 'Mu'])
      created.push(await createStore(user.jwt, name, `desc ${name}`));

    const response = await getChanges(user.jwt, { cursor: 0 });
    const page = response.body.data;
    expect(Object.keys(page).sort()).toEqual(['changes', 'hasMore', 'nextCursor']);
    expect(page.changes.map((change) => change.changeSeq)).toEqual([1, 2, 3]);
    // Creation order, not name order.
    expect(page.changes.map((change) => change.record?.name)).toEqual(['Zeta', 'Alfa', 'Mu']);
    page.changes.forEach((change, index) => {
      expect(Object.keys(change).sort()).toEqual([
        'changeSeq',
        'deletedAt',
        'entity',
        'record',
        'uid',
        'version',
      ]);
      expect(change).toMatchObject({
        entity: 'store',
        uid: created[index]?.uid,
        version: 1,
        deletedAt: null,
      });
      expect(change.record).toEqual(created[index]);
    });
    expect(page).toMatchObject({ nextCursor: 3, hasMore: false });
  });

  it('a record changed several times appears once, with its latest state and last changeSeq', async () => {
    const user = await createUser('Feed');
    const first = await createStore(user.jwt, 'Primera'); // seq 1
    const second = await createStore(user.jwt, 'Segunda'); // seq 2
    let latest = first;
    for (let version = 1; version <= 4; version += 1) {
      latest = (
        await putStore(
          user.jwt,
          { name: `Primera v${version + 1}` },
          { uid: first.uid, baseVersion: version },
        )
      ).body.data; // seq 3..6
    }

    const { changes, cursor } = await allChanges(user.jwt);
    expect(changes).toHaveLength(2);
    expect(changes.map((change) => change.uid)).toEqual([second.uid, first.uid]);
    expect(changes[1]).toMatchObject({ changeSeq: 6, version: 5 });
    expect(changes[1]?.record).toEqual(latest);
    expect(cursor).toBe(6);

    // From a cursor in the middle only the later state shows up.
    const tail = await getChanges(user.jwt, { cursor: 2 });
    expect(tail.body.data.changes.map((change) => change.uid)).toEqual([first.uid]);
    expect(tail.body.data.nextCursor).toBe(6);
  });

  it('deletes appear with record null and deletedAt; a later reader never sees the old content', async () => {
    const user = await createUser('Feed');
    const kept = await createStore(user.jwt, 'Se queda');
    const gone = await createStore(user.jwt, 'Se va', 'contenido privado ya eliminado');
    await deleteStore(user.jwt, gone.uid, 1);

    const response = await getChanges(user.jwt);
    const { changes } = response.body.data;
    expect(changes.map((change) => change.uid)).toEqual([kept.uid, gone.uid]);
    expect(changes[1]).toMatchObject({ entity: 'store', changeSeq: 3, version: 2, record: null });
    expect(changes[1]?.deletedAt).toMatch(ISO_RE);
    expect(response.text).not.toContain('contenido privado ya eliminado');
  });

  it('paginates with small limits across many changes without skipping or repeating', async () => {
    const user = await createUser('Page');
    const uids: string[] = [];
    for (let index = 0; index < 23; index += 1)
      uids.push((await createStore(user.jwt, `Tienda ${index}`)).uid);
    // Touch some of them so their position in the feed moves to the end.
    await putStore(user.jwt, { name: 'Tienda 3 editada' }, { uid: uids[3], baseVersion: 1 }); // seq 24
    await deleteStore(user.jwt, uids[10] ?? '', 1); // seq 25
    await putStore(user.jwt, { name: 'Tienda 0 editada' }, { uid: uids[0], baseVersion: 1 }); // seq 26

    for (const limit of [1, 2, 5, 7, 22, 23, 200]) {
      const { changes, cursor, pages } = await allChanges(user.jwt, limit);
      expect(changes, `limit ${limit}`).toHaveLength(23);
      expect(new Set(changes.map((change) => change.uid)).size).toBe(23);
      const seqs = changes.map((change) => change.changeSeq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(seqs.at(-1)).toBe(26);
      expect(cursor).toBe(26);
      expect(pages).toBe(Math.ceil(23 / limit));
      expect(changes.at(-1)?.uid).toBe(uids[0]);
      expect(changes.find((change) => change.uid === uids[10])?.record).toBeNull();
    }
  });

  it('with hasMore true, nextCursor is the changeSeq of the last change of the page', async () => {
    const user = await createUser('Page');
    for (let index = 0; index < 5; index += 1) await createStore(user.jwt, `T${index}`);

    const first = (await getChanges(user.jwt, { cursor: 0, limit: 2 })).body.data;
    expect(first.changes.map((change) => change.changeSeq)).toEqual([1, 2]);
    expect(first).toMatchObject({ nextCursor: 2, hasMore: true });

    const second = (await getChanges(user.jwt, { cursor: first.nextCursor, limit: 2 })).body.data;
    expect(second.changes.map((change) => change.changeSeq)).toEqual([3, 4]);
    expect(second).toMatchObject({ nextCursor: 4, hasMore: true });

    const third = (await getChanges(user.jwt, { cursor: second.nextCursor, limit: 2 })).body.data;
    expect(third.changes.map((change) => change.changeSeq)).toEqual([5]);
    expect(third).toMatchObject({ nextCursor: 5, hasMore: false });

    // Up to date: empty page, cursor stays.
    const fourth = (await getChanges(user.jwt, { cursor: third.nextCursor, limit: 2 })).body.data;
    expect(fourth).toEqual({ changes: [], nextCursor: 5, hasMore: false });
  });

  it('a page of exactly `limit` remaining changes reports hasMore false', async () => {
    const user = await createUser('Page');
    for (let index = 0; index < 4; index += 1) await createStore(user.jwt, `T${index}`);
    const page = (await getChanges(user.jwt, { cursor: 0, limit: 4 })).body.data;
    expect(page.changes).toHaveLength(4);
    expect(page).toMatchObject({ nextCursor: 4, hasMore: false });
  });

  it('a record edited between two pages is delivered again later, never lost', async () => {
    const user = await createUser('Page');
    const uids: string[] = [];
    for (let index = 0; index < 4; index += 1)
      uids.push((await createStore(user.jwt, `T${index}`)).uid);

    const first = (await getChanges(user.jwt, { cursor: 0, limit: 2 })).body.data;
    // Already delivered record changes; a not yet delivered one changes too.
    await putStore(user.jwt, { name: 'T0 nueva' }, { uid: uids[0], baseVersion: 1 }); // seq 5
    await putStore(user.jwt, { name: 'T2 nueva' }, { uid: uids[2], baseVersion: 1 }); // seq 6

    const rest = await allChanges(user.jwt, 2, first.nextCursor);
    const byUid = new Map(rest.changes.map((change) => [change.uid, change]));
    expect([...byUid.keys()].sort()).toEqual([uids[0], uids[2], uids[3]].sort());
    expect(byUid.get(uids[0] ?? '')?.record?.name).toBe('T0 nueva');
    expect(byUid.get(uids[2] ?? '')?.record?.name).toBe('T2 nueva');
    expect(rest.cursor).toBe(6);
  });

  it('cursor beyond lastSeq → 410 CURSOR_EXPIRED', async () => {
    const user = await createUser('Exp');
    await createStore(user.jwt, 'Una');
    expect((await getChanges(user.jwt, { cursor: 1 })).status).toBe(200);
    for (const cursor of [2, 3, 1000, Number.MAX_SAFE_INTEGER]) {
      const response = await getChanges(user.jwt, { cursor });
      const error = expectError(response, 410, 'CURSOR_EXPIRED');
      expect(error.message).toBe('Hay que volver a descargar tus datos.');
    }
    // A user that never wrote: any positive cursor is ahead of the server.
    const fresh = await createUser('Exp');
    expectError(await getChanges(fresh.jwt, { cursor: 1 }), 410, 'CURSOR_EXPIRED');
  });

  it.each([
    ['cursor', '-1'],
    ['cursor', 'abc'],
    ['cursor', '1.5'],
    ['cursor', '9007199254740993'],
    ['cursor', 'NaN'],
    ['cursor', 'Infinity'],
    ['limit', '0'],
    ['limit', '-5'],
    ['limit', '201'],
    ['limit', '1000000'],
    ['limit', 'abc'],
    ['limit', '2.5'],
  ])('422 when %s=%s', async (param, value) => {
    const user = await createUser('Val');
    const response = await getChanges(user.jwt, { [param]: value });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual([param]);
  });

  it('limit bounds: 1 and 200 are accepted; the default is 200', async () => {
    const user = await createUser('Lim');
    const total = 205;
    for (let start = 0; start < total; start += 5) {
      await Promise.all(
        Array.from({ length: 5 }, (_, index) => createStore(user.jwt, `T${start + index}`)),
      );
    }
    const one = (await getChanges(user.jwt, { limit: 1 })).body.data;
    expect(one.changes).toHaveLength(1);
    expect(one).toMatchObject({ nextCursor: 1, hasMore: true });

    const max = (await getChanges(user.jwt, { limit: 200 })).body.data;
    expect(max.changes).toHaveLength(200);
    expect(max).toMatchObject({ nextCursor: 200, hasMore: true });

    const byDefault = (await getChanges(user.jwt)).body.data;
    expect(byDefault.changes).toHaveLength(200);
    expect(byDefault.changes.map((change) => change.changeSeq)).toEqual(
      Array.from({ length: 200 }, (_, index) => index + 1),
    );

    const rest = (await getChanges(user.jwt, { cursor: 200 })).body.data;
    expect(rest.changes).toHaveLength(5);
    expect(rest).toMatchObject({ nextCursor: total, hasMore: false });
  });

  // BUG-005: Number() coercion accepts hexadecimal and exponent notation.
  it('BUG-005: cursor only accepts plain decimal integers (0x10 and 1e2 are rejected)', async () => {
    const user = await createUser('Val');
    for (const cursor of ['0x0', '0e0', ' 0 ']) {
      expectError(await getChanges(user.jwt, { cursor }), 422, 'VALIDATION_ERROR');
    }
  });
});

describe('concurrency', () => {
  it('N parallel creations → consecutive, gap-free changeSeq and N stores', async () => {
    const user = await createUser('Con');
    const total = 40;
    const responses = await Promise.all(
      Array.from({ length: total }, (_, index) =>
        putStore(user.jwt, { name: `Paralela ${index}` }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(total).fill(201));

    const { changes } = await allChanges(user.jwt, 7);
    expect(changes.map((change) => change.changeSeq)).toEqual(
      Array.from({ length: total }, (_, index) => index + 1),
    );
    expect(new Set(changes.map((change) => change.uid)).size).toBe(total);
    expect(await lastSeq(user.jwt)).toBe(total);
    expect((await listStores(user.jwt)).body.data).toHaveLength(total);
  });

  it('N parallel replays of one operation → one row: one 201, the rest 200, one sequence number', async () => {
    const user = await createUser('Con');
    const uid = uuid();
    const opId = uuid();
    const total = 15;
    const responses = await Promise.all(
      Array.from({ length: total }, () => putStore(user.jwt, { name: 'Una sola' }, { uid, opId })),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([...Array(total - 1).fill(200), 201]);
    for (const response of responses) expect(response.body.data).toEqual(responses[0]?.body.data);

    expect((await listStores(user.jwt)).body.data).toHaveLength(1);
    expect(await lastSeq(user.jwt)).toBe(1);
  });

  it('N parallel updates on the same baseVersion → exactly one wins, the rest get 409', async () => {
    const user = await createUser('Con');
    const store = await createStore(user.jwt, 'Disputada');
    const total = 12;
    const responses = await Promise.all(
      Array.from({ length: total }, (_, index) =>
        putStore(user.jwt, { name: `Ganadora ${index}` }, { uid: store.uid, baseVersion: 1 }),
      ),
    );
    const winners = responses.filter((response) => response.status === 200);
    const losers = responses.filter((response) => response.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(total - 1);
    for (const loser of losers) {
      expectError(loser, 409, 'VERSION_CONFLICT');
      const current = (loser.body as unknown as { error: { details: { current: unknown } } }).error
        .details.current;
      expect(current).toEqual(winners[0]?.body.data);
    }
    expect(await lastSeq(user.jwt)).toBe(2);
    expect((await listStores(user.jwt)).body.data).toEqual([winners[0]?.body.data]);
  });

  it('parallel creates, updates and deletes mixed → the feed equals the final state, no gaps', async () => {
    const user = await createUser('Con');
    const stores: StoreRecord[] = [];
    for (let index = 0; index < 10; index += 1)
      stores.push(await createStore(user.jwt, `Base ${index}`));

    await Promise.all([
      ...stores
        .slice(0, 4)
        .map((store) =>
          putStore(user.jwt, { name: `${store.name} editada` }, { uid: store.uid, baseVersion: 1 }),
        ),
      ...stores.slice(4, 7).map((store) => deleteStore(user.jwt, store.uid, 1)),
      ...Array.from({ length: 5 }, (_, index) => putStore(user.jwt, { name: `Nueva ${index}` })),
    ]);

    const total = await lastSeq(user.jwt);
    expect(total).toBe(10 + 4 + 3 + 5);
    const { changes } = await allChanges(user.jwt, 3);
    // 15 records in total, each once, with strictly increasing sequence numbers ending at lastSeq.
    expect(changes).toHaveLength(15);
    const seqs = changes.map((change) => change.changeSeq);
    expect(new Set(seqs).size).toBe(15);
    expect(Math.max(...seqs)).toBe(total);
    // The numbers taken by the 12 concurrent writes are exactly 11..22.
    expect(seqs.filter((seq) => seq > 10).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 11),
    );

    const live = changes.filter((change) => change.record !== null).map((change) => change.record);
    const listed = (await listStores(user.jwt)).body.data;
    expect(live).toHaveLength(12);
    expect([...live].sort((a, b) => (a?.uid ?? '').localeCompare(b?.uid ?? ''))).toEqual(
      [...listed].sort((a, b) => a.uid.localeCompare(b.uid)),
    );
  });

  it('a reader paging while writes land never skips a change', async () => {
    const user = await createUser('Con');
    const writes = (async () => {
      for (let batch = 0; batch < 6; batch += 1) {
        await Promise.all(
          Array.from({ length: 5 }, (_, index) =>
            putStore(user.jwt, { name: `W ${batch}-${index}` }),
          ),
        );
      }
    })();

    const seen = new Map<string, number>();
    let cursor = 0;
    let done = false;
    void writes.then(() => {
      done = true;
    });
    for (let guard = 0; guard < 2000; guard += 1) {
      const finishedBefore = done;
      const page: ChangesPage = (await getChanges(user.jwt, { cursor, limit: 3 })).body.data;
      for (const change of page.changes) {
        expect(change.changeSeq).toBeGreaterThan(cursor);
        seen.set(change.uid, change.changeSeq);
      }
      cursor = page.nextCursor;
      if (!page.hasMore && finishedBefore) break;
    }
    await writes;

    expect(cursor).toBe(30);
    expect(seen.size).toBe(30);
    expect([...seen.values()].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 30 }, (_, index) => index + 1),
    );
  });
});
