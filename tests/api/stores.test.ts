import { normalizeName } from '@despensa/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ISO_RE,
  allChanges,
  call,
  createStore,
  createUser,
  deleteStore,
  detailPaths,
  expectError,
  lastSeq,
  listStores,
  putStore,
  type ErrorBody,
  type StoreRecord,
  type TestUser,
} from '../support/api';
import { unique, uuid } from '../support/ids';

let user: TestUser;

beforeAll(async () => {
  user = await createUser('Sto');
});

const STORE_KEYS = ['deletedAt', 'description', 'name', 'uid', 'updatedAt', 'version'];

function currentOf(response: { body: unknown }): StoreRecord {
  return ((response.body as ErrorBody).error.details as { current: StoreRecord }).current;
}

describe('PUT /stores/:uid — idempotent write table (API_SPECIFICATION §1)', () => {
  it('uid does not exist and baseVersion is 0 → 201, version 1, exact shape', async () => {
    const name = `Mercado ${unique()}`;
    const response = await putStore(user.jwt, { name, description: 'El de la esquina' });

    expect(response.status).toBe(201);
    expect(Object.keys(response.body)).toEqual(['data']);
    const store = response.body.data;
    expect(Object.keys(store).sort()).toEqual(STORE_KEYS);
    expect(store).toMatchObject({
      uid: response.uid,
      version: 1,
      deletedAt: null,
      name,
      description: 'El de la esquina',
    });
    expect(store.updatedAt).toMatch(ISO_RE);
  });

  it('uid does not exist and baseVersion is greater than 0 → 404, nothing created', async () => {
    const before = await lastSeq(user.jwt);
    const response = await putStore(user.jwt, { name: `Fantasma ${unique()}` }, { baseVersion: 3 });
    expectError(response, 404, 'NOT_FOUND');
    expect(await lastSeq(user.jwt)).toBe(before);
    // The uid is still free.
    expect(
      (await putStore(user.jwt, { name: `Fantasma ${unique()}` }, { uid: response.uid })).status,
    ).toBe(201);
  });

  it('exists, own and baseVersion matches → 200, version + 1, content replaced', async () => {
    const created = await createStore(user.jwt, `Original ${unique()}`, 'Con descripción');
    const name = `Editada ${unique()}`;
    const updated = await putStore(user.jwt, { name }, { uid: created.uid, baseVersion: 1 });

    expect(updated.status).toBe(200);
    // PUT replaces the whole resource: the omitted description is gone.
    expect(updated.body.data).toMatchObject({
      uid: created.uid,
      version: 2,
      name,
      description: null,
      deletedAt: null,
    });
    expect(Date.parse(updated.body.data.updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(created.updatedAt),
    );

    const again = await putStore(
      user.jwt,
      { name, description: 'Otra' },
      { uid: created.uid, baseVersion: 2 },
    );
    expect(again.status).toBe(200);
    expect(again.body.data.version).toBe(3);
  });

  it('same Idempotency-Key again → 200 with the current state, no changes, no sequence number', async () => {
    const name = `Reintento ${unique()}`;
    const first = await putStore(user.jwt, { name });
    expect(first.status).toBe(201);
    const seq = await lastSeq(user.jwt);

    // Replay of a create: 200 (not 201), same record, even with a different payload.
    for (const data of [{ name }, { name: `Distinto ${unique()}` }]) {
      const replay = await putStore(user.jwt, data, { uid: first.uid, opId: first.opId });
      expect(replay.status).toBe(200);
      expect(replay.body.data).toEqual(first.body.data);
    }

    // Replay of an update, with the stale baseVersion the client originally sent.
    const opId = uuid();
    const updated = await putStore(
      user.jwt,
      { name: `${name} v2` },
      { uid: first.uid, opId, baseVersion: 1 },
    );
    expect(updated.body.data.version).toBe(2);
    const replay = await putStore(
      user.jwt,
      { name: `${name} v2` },
      { uid: first.uid, opId, baseVersion: 1 },
    );
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(updated.body.data);

    expect(await lastSeq(user.jwt)).toBe(seq + 1);
  });

  it('exists and baseVersion does not match → 409 VERSION_CONFLICT with the current record', async () => {
    const created = await createStore(user.jwt, `Conflicto ${unique()}`);
    const updated = await putStore(
      user.jwt,
      { name: `Conflicto ${unique()}` },
      { uid: created.uid, baseVersion: 1 },
    );
    const seq = await lastSeq(user.jwt);

    for (const baseVersion of [0, 1, 3, 99]) {
      const stale = await putStore(
        user.jwt,
        { name: `Perdedor ${unique()}` },
        { uid: created.uid, baseVersion },
      );
      const error = expectError(stale, 409, 'VERSION_CONFLICT');
      expect(error.message).toBe('Este elemento cambió en otro dispositivo.');
      expect(currentOf(stale)).toEqual(updated.body.data);
    }
    // A 409 consumes no sequence number and changes nothing.
    expect(await lastSeq(user.jwt)).toBe(seq);
    const listed = (await listStores(user.jwt)).body.data.find(
      (store) => store.uid === created.uid,
    );
    expect(listed).toEqual(updated.body.data);
  });

  it('exists but is deleted → 409 VERSION_CONFLICT; current is the full record with deletedAt', async () => {
    const name = `Borrada ${unique()}`;
    const created = await createStore(user.jwt, name, 'Se va');
    expect((await deleteStore(user.jwt, created.uid, 1)).status).toBe(204);

    for (const baseVersion of [0, 1, 2]) {
      const response = await putStore(
        user.jwt,
        { name: `Revivir ${unique()}` },
        { uid: created.uid, baseVersion },
      );
      expectError(response, 409, 'VERSION_CONFLICT');
      const current = currentOf(response);
      expect(Object.keys(current).sort()).toEqual(STORE_KEYS);
      expect(current).toMatchObject({ uid: created.uid, version: 2, name, description: 'Se va' });
      expect(current.deletedAt).toMatch(ISO_RE);
    }
  });

  it('a 422 consumes no sequence number and changes nothing', async () => {
    const created = await createStore(user.jwt, `Intacta ${unique()}`);
    const seq = await lastSeq(user.jwt);
    expectError(
      await putStore(user.jwt, { name: '' }, { uid: created.uid, baseVersion: 1 }),
      422,
      'VALIDATION_ERROR',
    );
    expectError(await putStore(user.jwt, { name: 'x'.repeat(61) }), 422, 'VALIDATION_ERROR');
    expect(await lastSeq(user.jwt)).toBe(seq);
    expect(
      (await listStores(user.jwt)).body.data.find((store) => store.uid === created.uid),
    ).toEqual(created);
  });

  it('control fields sent by the client are ignored: owner, version, changeSeq, uid, lastOpId, deletedAt…', async () => {
    const other = await createUser('Oth');
    const name = `Control ${unique()}`;
    const foreignUid = uuid();
    const seq = await lastSeq(user.jwt);

    const response = await putStore(user.jwt, {
      name,
      owner: other.id,
      owner_id: other.id,
      version: 99,
      changeSeq: 9999,
      uid: foreignUid,
      lastOpId: uuid(),
      deletedAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      createdAt: '2000-01-01T00:00:00.000Z',
      publishedAt: null,
      nameNormalized: 'zzz',
      id: 1,
      documentId: 'abc',
    });

    expect(response.status).toBe(201);
    expect(Object.keys(response.body.data).sort()).toEqual(STORE_KEYS);
    expect(response.body.data).toMatchObject({
      uid: response.uid,
      version: 1,
      deletedAt: null,
      name,
    });
    expect(Date.parse(response.body.data.updatedAt)).toBeGreaterThan(Date.parse('2026-01-01'));

    // The owner is the caller, the sequence advanced by exactly one, and the
    // uid from the body created nothing.
    expect(await lastSeq(user.jwt)).toBe(seq + 1);
    expect((await listStores(user.jwt)).body.data.some((store) => store.uid === response.uid)).toBe(
      true,
    );
    expect((await listStores(other.jwt)).body.data).toEqual([]);
    expect(await lastSeq(other.jwt)).toBe(0);
    expectError(await deleteStore(user.jwt, foreignUid, 1), 404, 'NOT_FOUND');

    // nameNormalized was computed by the server: the real name still collides.
    expectError(await putStore(user.jwt, { name: name.toUpperCase() }), 409, 'DUPLICATE');
    // Top-level control fields next to baseVersion/data are ignored as well.
    const topLevel = await call<{ data: StoreRecord }>('PUT', `/stores/${uuid()}`, {
      token: user.jwt,
      opId: uuid(),
      body: { baseVersion: 0, owner: other.id, version: 7, data: { name: `Top ${unique()}` } },
    });
    expect(topLevel.status).toBe(201);
    expect(topLevel.body.data.version).toBe(1);
    expect((await listStores(other.jwt)).body.data).toEqual([]);
  });

  it.each([
    ['baseVersion negative', { baseVersion: -1, data: { name: 'x' } }, ['baseVersion']],
    ['baseVersion as a string', { baseVersion: '0', data: { name: 'x' } }, ['baseVersion']],
    ['baseVersion with decimals', { baseVersion: 1.5, data: { name: 'x' } }, ['baseVersion']],
    ['baseVersion null', { baseVersion: null, data: { name: 'x' } }, ['baseVersion']],
    ['baseVersion missing', { data: { name: 'x' } }, ['baseVersion']],
    ['data missing', { baseVersion: 0 }, ['data']],
    ['data as an array', { baseVersion: 0, data: [] }, ['data']],
    ['data as a string', { baseVersion: 0, data: 'x' }, ['data']],
    ['data null', { baseVersion: 0, data: null }, ['data']],
    ['both wrong', { baseVersion: 'x', data: { name: '' } }, ['baseVersion', 'name']],
    ['empty body', {}, ['baseVersion', 'data']],
  ])('422 for an invalid envelope: %s', async (_label, body, paths) => {
    const response = await call('PUT', `/stores/${uuid()}`, {
      token: user.jwt,
      opId: uuid(),
      body,
    });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(paths);
  });
});

describe('PUT /stores/:uid — validation boundaries', () => {
  it('name: 60 characters pass, 61 fail', async () => {
    const tag = unique();
    const sixty = `${tag}${'a'.repeat(60 - tag.length)}`;
    const ok = await putStore(user.jwt, { name: sixty });
    expect(ok.status).toBe(201);
    expect(ok.body.data.name).toBe(sixty);

    const tooLong = await putStore(user.jwt, { name: `${sixty}b` });
    expectError(tooLong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(tooLong)).toEqual(['name']);
  });

  it('name: the limit applies after trimming and collapsing spaces', async () => {
    const tag = unique();
    const sixty = `${tag} ${'a'.repeat(59 - tag.length)}`;
    const padded = `   ${sixty.replace(' ', '     ')}   `;
    const response = await putStore(user.jwt, { name: padded });
    expect(response.status).toBe(201);
    expect(response.body.data.name).toBe(sixty);
  });

  it('description: 200 characters pass, 201 fail', async () => {
    const ok = await putStore(user.jwt, { name: `Desc ${unique()}`, description: 'd'.repeat(200) });
    expect(ok.status).toBe(201);
    expect(ok.body.data.description).toBe('d'.repeat(200));

    const tooLong = await putStore(user.jwt, {
      name: `Desc ${unique()}`,
      description: 'd'.repeat(201),
    });
    expectError(tooLong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(tooLong)).toEqual(['description']);
  });

  it.each([
    ['empty', ''],
    ['spaces only', '     '],
    ['tabs and newlines only', '\t\n\r '],
    ['control characters only', '\u0000\u0001\u001f\u007f'],
    ['non-breaking spaces only', '  '],
  ])('name %s → 422 with path name', async (_label, name) => {
    const response = await putStore(user.jwt, { name });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['name']);
  });

  it.each([
    ['a number', 5],
    ['null', null],
    ['an object', { text: 'x' }],
    ['an array', ['x']],
    ['a boolean', true],
  ])('name is %s → 422 with path name', async (_label, name) => {
    const response = await putStore(user.jwt, { name });
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['name']);
  });

  it('name missing → 422; description of the wrong type → 422', async () => {
    const missing = await putStore(user.jwt, { description: 'sin nombre' });
    expectError(missing, 422, 'VALIDATION_ERROR');
    expect(detailPaths(missing)).toEqual(['name']);

    const wrong = await putStore(user.jwt, { name: `Tipo ${unique()}`, description: 5 });
    expectError(wrong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(wrong)).toEqual(['description']);
  });

  it('trims, collapses repeated spaces and turns control characters into spaces', async () => {
    const tag = unique();
    const response = await putStore(user.jwt, {
      name: `  Súper\u0000  ${tag}\t\nMercado  `,
      description: '  El   de\u0007la esquina ',
    });
    expect(response.status).toBe(201);
    expect(response.body.data.name).toBe(`Súper ${tag} Mercado`);
    expect(response.body.data.description).toBe('El de la esquina');
  });

  it.each([
    ['empty string', ''],
    ['spaces only', '    '],
    ['null', null],
  ])('description %s is stored as null', async (_label, description) => {
    const response = await putStore(user.jwt, { name: `Nula ${unique()}`, description });
    expect(response.status).toBe(201);
    expect(response.body.data.description).toBeNull();
  });

  it('stores text verbatim: HTML, quotes, SQL fragments and emoji are data, not code', async () => {
    const tag = unique();
    const name = `<b>'";--${tag}</b> 🛒 %_\\`;
    const response = await putStore(user.jwt, {
      name,
      description: `<script>alert(1)</script> ' OR 1=1 --`,
    });
    expect(response.status).toBe(201);
    expect(response.body.data.name).toBe(name);
    expect(response.body.data.description).toBe(`<script>alert(1)</script> ' OR 1=1 --`);
    const listed = (await listStores(user.jwt)).body.data.find(
      (store) => store.uid === response.uid,
    );
    expect(listed?.name).toBe(name);
  });

  // BUG-004: a name made only of zero-width characters passes validation and
  // produces a store with an invisible name.
  it('BUG-004: a name with only invisible (zero-width) characters is rejected', async () => {
    const response = await putStore(user.jwt, { name: '​‍﻿' });
    expectError(response, 422, 'VALIDATION_ERROR');
  });
});

describe('duplicate names', () => {
  it('409 DUPLICATE ignoring case, accents and extra spaces; no sequence consumed', async () => {
    const tag = unique();
    await createStore(user.jwt, `Súper Mercado ${tag}`);
    const seq = await lastSeq(user.jwt);

    for (const name of [
      `Súper Mercado ${tag}`,
      `super mercado ${tag}`,
      `SUPER MERCADO ${tag.toUpperCase()}`,
      `  Súper     Mercado   ${tag} `,
      `Súper Mercado ${tag}`, // combining accent
      `Super\tMercado\n${tag}`,
    ]) {
      const response = await putStore(user.jwt, { name });
      const error = expectError(response, 409, 'DUPLICATE');
      expect(detailPaths(response), name).toEqual(['name']);
      expect(error.message).toBe('Ya tienes una tienda con ese nombre.');
    }
    expect(await lastSeq(user.jwt)).toBe(seq);
  });

  it('agrees with normalizeName of @despensa/shared', () => {
    expect(normalizeName('  Súper   MERCADO ')).toBe('super mercado');
    expect(normalizeName('Súper Mercado')).toBe(normalizeName('Súper  mercado'));
  });

  it('renaming a store to its own name (other case) is allowed; to another store name is not', async () => {
    const tag = unique();
    const first = await createStore(user.jwt, `Uno ${tag}`);
    await createStore(user.jwt, `Dos ${tag}`);

    const sameName = await putStore(
      user.jwt,
      { name: `UNO ${tag}` },
      { uid: first.uid, baseVersion: 1 },
    );
    expect(sameName.status).toBe(200);
    expect(sameName.body.data.name).toBe(`UNO ${tag}`);

    const clash = await putStore(
      user.jwt,
      { name: `dos ${tag}` },
      { uid: first.uid, baseVersion: 2 },
    );
    expectError(clash, 409, 'DUPLICATE');
    expect(detailPaths(clash)).toEqual(['name']);
  });

  it('the name is free again after deleting the store, and after renaming it', async () => {
    const tag = unique();
    const first = await createStore(user.jwt, `Libre ${tag}`);
    expect((await deleteStore(user.jwt, first.uid, 1)).status).toBe(204);
    const second = await createStore(user.jwt, `libre ${tag}`);

    await putStore(user.jwt, { name: `Otro ${tag}` }, { uid: second.uid, baseVersion: 1 });
    expect((await putStore(user.jwt, { name: `LIBRE ${tag}` })).status).toBe(201);
  });

  it('the rule is per user: two users can have a store with the same name', async () => {
    const other = await createUser('Oth');
    const name = `Compartido ${unique()}`;
    await createStore(user.jwt, name);
    expect((await putStore(other.jwt, { name })).status).toBe(201);
  });

  it('N simultaneous creations of the same name (different uids) leave exactly one store', async () => {
    const racer = await createUser('Race');
    const name = `Carrera ${unique()}`;
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        putStore(racer.jwt, { name: index % 2 ? name : name.toUpperCase() }),
      ),
    );
    expect(attempts.map((attempt) => attempt.status).sort()).toEqual([
      201, 409, 409, 409, 409, 409, 409, 409,
    ]);
    for (const attempt of attempts.filter((item) => item.status === 409))
      expectError(attempt, 409, 'DUPLICATE');
    expect((await listStores(racer.jwt)).body.data).toHaveLength(1);
    expect(await lastSeq(racer.jwt)).toBe(1);
  });
});

describe('DELETE /stores/:uid', () => {
  it('soft-deletes: 204 without body, version + 1, gone from the list, present in the feed as deleted', async () => {
    const owner = await createUser('Del');
    const created = await createStore(owner.jwt, `Adiós ${unique()}`);
    const response = await deleteStore(owner.jwt, created.uid, 1);

    expect(response.status).toBe(204);
    expect(response.text).toBe('');
    expect((await listStores(owner.jwt)).body.data).toEqual([]);

    const { changes } = await allChanges(owner.jwt);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      entity: 'store',
      uid: created.uid,
      changeSeq: 2,
      version: 2,
      record: null,
    });
    expect(changes[0]?.deletedAt).toMatch(ISO_RE);
  });

  it('already deleted → 204 with any baseVersion, and nothing changes', async () => {
    const created = await createStore(user.jwt, `Dos veces ${unique()}`);
    expect((await deleteStore(user.jwt, created.uid, 1)).status).toBe(204);
    const seq = await lastSeq(user.jwt);
    for (const baseVersion of [0, 1, 2, 77]) {
      expect((await deleteStore(user.jwt, created.uid, baseVersion)).status).toBe(204);
    }
    expect(await lastSeq(user.jwt)).toBe(seq);
  });

  it('replaying the same delete operation → 204', async () => {
    const created = await createStore(user.jwt, `Replay ${unique()}`);
    const opId = uuid();
    expect((await deleteStore(user.jwt, created.uid, 1, opId)).status).toBe(204);
    expect((await deleteStore(user.jwt, created.uid, 1, opId)).status).toBe(204);
  });

  it('version mismatch → 409 VERSION_CONFLICT with current, and the store survives', async () => {
    const created = await createStore(user.jwt, `Viva ${unique()}`);
    for (const baseVersion of [0, 2, 50]) {
      const response = await deleteStore(user.jwt, created.uid, baseVersion);
      expectError(response, 409, 'VERSION_CONFLICT');
      expect(currentOf(response)).toEqual(created);
    }
    expect((await listStores(user.jwt)).body.data.some((store) => store.uid === created.uid)).toBe(
      true,
    );
  });

  it('does not exist → 404', async () => {
    expectError(await deleteStore(user.jwt, uuid(), 1), 404, 'NOT_FOUND');
    expectError(await deleteStore(user.jwt, uuid(), 0), 404, 'NOT_FOUND');
  });

  it('baseVersion is required: missing or not a number → 422', async () => {
    const created = await createStore(user.jwt, `Obligatorio ${unique()}`);
    for (const baseVersion of [null, 'abc', '-1', '1.5']) {
      const response = await deleteStore(user.jwt, created.uid, baseVersion);
      expectError(response, 422, 'VALIDATION_ERROR');
      expect(detailPaths(response)).toEqual(['baseVersion']);
    }
    expect((await listStores(user.jwt)).body.data.some((store) => store.uid === created.uid)).toBe(
      true,
    );
  });

  // BUG-005: numeric query parameters are coerced with Number(): an empty
  // value counts as 0 and hexadecimal / exponent notation are accepted.
  it('BUG-005: an empty baseVersion (?baseVersion=) is rejected like a missing one', async () => {
    const created = await createStore(user.jwt, `Vacío ${unique()}`);
    const response = await deleteStore(user.jwt, created.uid, '');
    expectError(response, 422, 'VALIDATION_ERROR');
  });

  it('a PUT that replays the opId of the delete does not resurrect the record', async () => {
    const created = await createStore(user.jwt, `Zombi ${unique()}`);
    const opId = uuid();
    await deleteStore(user.jwt, created.uid, 1, opId);
    const replay = await putStore(
      user.jwt,
      { name: `Zombi ${unique()}` },
      { uid: created.uid, opId, baseVersion: 1 },
    );
    // Idempotent replay: current state, still deleted.
    expect(replay.status).toBe(200);
    expect(replay.body.data.deletedAt).toMatch(ISO_RE);
    expect((await listStores(user.jwt)).body.data.some((store) => store.uid === created.uid)).toBe(
      false,
    );
  });
});

describe('GET /stores', () => {
  it('lists live stores ordered by name ignoring case and accents, complete and unpaginated', async () => {
    const owner = await createUser('Lst');
    const names = ['zapatería', 'Águila', 'bodega', 'Ábaco', 'CARNICERÍA', 'aurrera', 'Éxito'];
    for (const name of names) await createStore(owner.jwt, name);
    const deleted = await createStore(owner.jwt, 'Borrada');
    await deleteStore(owner.jwt, deleted.uid, 1);

    const response = await listStores(owner.jwt);
    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(['data']);
    expect(response.body.data.map((store) => store.name)).toEqual([
      'Ábaco',
      'Águila',
      'aurrera',
      'bodega',
      'CARNICERÍA',
      'Éxito',
      'zapatería',
    ]);
    for (const store of response.body.data) expect(Object.keys(store).sort()).toEqual(STORE_KEYS);
  });

  it('returns every store, beyond any default page size', async () => {
    const owner = await createUser('Many');
    const total = 130;
    for (let start = 0; start < total; start += 10) {
      await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          createStore(owner.jwt, `Tienda ${String(start + index).padStart(3, '0')}`),
        ),
      );
    }
    const response = await listStores(owner.jwt);
    expect(response.body.data).toHaveLength(total);
    expect(response.body.data.map((store) => store.name)).toEqual(
      Array.from({ length: total }, (_, index) => `Tienda ${String(index).padStart(3, '0')}`),
    );
  });

  it('ignores Strapi query parameters (filters, populate, pagination, sort, fields)', async () => {
    const owner = await createUser('Qry');
    await createStore(owner.jwt, 'B');
    await createStore(owner.jwt, 'A');
    const response = await call<{ data: StoreRecord[] }>(
      'GET',
      '/stores?populate=*&populate[owner]=*&fields=lastOpId&sort=name:desc&pagination[pageSize]=1&filters[name][$eq]=A',
      { token: owner.jwt },
    );
    expect(response.status).toBe(200);
    expect(response.body.data.map((store) => store.name)).toEqual(['A', 'B']);
    for (const store of response.body.data) expect(Object.keys(store).sort()).toEqual(STORE_KEYS);
  });
});

describe('uid handling', () => {
  // BUG-006: the uid is compared as text, so the same UUID in another case is
  // a different record.
  it('BUG-006: the same UUID in upper and lower case addresses the same record', async () => {
    const owner = await createUser('Uid');
    const uid = uuid();
    const first = await putStore(owner.jwt, { name: 'Mayúsculas' }, { uid: uid.toUpperCase() });
    expect(first.status).toBe(201);
    const second = await putStore(owner.jwt, { name: 'Minúsculas' }, { uid: uid.toLowerCase() });
    // Same record: a second create with another opId must conflict, not create.
    expect(second.status).toBe(409);
    expect((await listStores(owner.jwt)).body.data).toHaveLength(1);
  });
});
