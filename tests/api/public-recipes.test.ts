/**
 * GET /recipes/public (API_SPECIFICATION §5, TASKS 3.9). The database is
 * shared with the other files of the suite, which also publish recipes, so
 * every assertion about "exactly these results" narrows by a name token that
 * only this file uses; the unfiltered listing is checked for what must and
 * must not be in it.
 */
import { createHash } from 'node:crypto';
import type { PublicRecipeSummary, Recipe } from '@despensa/types';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  call,
  createStore,
  createUser,
  detailPaths,
  expectError,
  type StoreRecord,
  type TestUser,
} from '../support/api';
import { unique, uuid } from '../support/ids';
import {
  SUMMARY_KEYS,
  allPublic,
  checkSaved,
  deleteSaved,
  putSaved,
  saveRecipe,
  searchPublic,
  type PublicQuery,
} from '../support/public-recipes';
import {
  createRecipe,
  deleteResource,
  fixture,
  getRecipe,
  globalIngredient,
  globalUnit,
  line,
  putRecipe,
  recipeData,
  uploadImage,
} from '../support/recipes';

const uids = (items: { uid: string }[]) => items.map((item) => item.uid);
const names = (items: { name: string }[]) => items.map((item) => item.name);

let alice: TestUser;
let bob: TestUser;
let carol: TestUser;

beforeAll(async () => {
  [alice, bob, carol] = await Promise.all([
    createUser('PubAlice'),
    createUser('PubBob'),
    createUser('PubCarol'),
  ]);
});

// ---------------------------------------------------------------------------
// Visibility: the core of 3.9
// ---------------------------------------------------------------------------

describe('GET /recipes/public — only live public recipes are reachable', () => {
  const token = `vis${unique()}`;
  let store: StoreRecord;
  let shared: Recipe;
  let hidden: Recipe;
  let deleted: Recipe;
  let withdrawn: Recipe;
  let neverPublic: Recipe[];

  beforeAll(async () => {
    store = await createStore(alice.jwt, `Tiendita secreta ${token}`);
    const ingredients = [
      line(globalIngredient('Jitomate').uid, '2', 2, 1, globalUnit('Pieza').uid, store.uid),
      line(globalIngredient('Sal').uid, '1', 1, 1, globalUnit('Pizca').uid),
    ];
    const steps = [{ text: `Paso reservado ${token}` }];
    shared = await createRecipe(alice.jwt, {
      name: `Compartida ${token}`,
      visibility: 'public',
      durationMinutes: 20,
      difficulty: 'easy',
      cost: 'low',
      mealTypes: ['cena', 'comida'],
      ingredients,
      steps,
    });
    const uploaded = await uploadImage(alice.jwt, shared.uid, { content: fixture('photo.jpg') });
    if (uploaded.status !== 200) throw new Error(`upload: ${uploaded.status} ${uploaded.text}`);
    shared = uploaded.body.data;

    // Same attributes as the public one, so every filter that finds it would find these too.
    const twin = { durationMinutes: 20, difficulty: 'easy', cost: 'low', ingredients, steps };
    hidden = await createRecipe(alice.jwt, { name: `Oculta ${token}`, ...twin });
    deleted = await createRecipe(alice.jwt, {
      name: `Borrada ${token}`,
      visibility: 'public',
      ...twin,
    });
    expect((await deleteResource('recipes', alice.jwt, deleted.uid, 1)).status).toBe(204);
    const published = await createRecipe(alice.jwt, {
      name: `Retirada ${token}`,
      visibility: 'public',
      ...twin,
    });
    const back = await putRecipe(
      alice.jwt,
      recipeData({ name: `Retirada ${token}`, visibility: 'private', ...twin }),
      { uid: published.uid, baseVersion: published.version },
    );
    expect(back.status).toBe(200);
    withdrawn = back.body.data;
    neverPublic = [hidden, deleted, withdrawn];
  });

  it('without a session, or with a made-up token, it answers 401', async () => {
    for (const response of [
      await searchPublic(null),
      await searchPublic(null, { q: token }),
      await searchPublic('token-inventado', { q: token }),
      // An invalid query is not looked at before the session.
      await searchPublic(null, { pageSize: 99 }),
    ]) {
      expectError(response, 401, 'UNAUTHENTICATED');
      expect(response.text).not.toContain(token);
    }
  });

  const VARIANTS: [string, PublicQuery][] = [
    ['by name', { q: token }],
    ['by the exact name of the private one', { q: `Oculta ${token}` }],
    ['by the exact name of the deleted one', { q: `Borrada ${token}` }],
    ['by the exact name of the withdrawn one', { q: `Retirada ${token}` }],
    ['unfiltered, newest first', {}],
    ['unfiltered, seeded', { seed: '2026-12-10' }],
    ['by meal type', { mealTypes: 'comida' }],
    ['by servings', { servingsMin: 4, servingsMax: 4 }],
    ['by duration', { durationMin: 20, durationMax: 20 }],
    ['by difficulty', { difficulty: 'easy' }],
    ['by cost', { cost: 'low' }],
    ['by everything at once', { q: token, mealTypes: 'comida', difficulty: 'easy', cost: 'low' }],
  ];

  for (const reader of ['another user', 'the owner'] as const) {
    it(`${reader}: private, deleted and withdrawn recipes are in no page of any listing`, async () => {
      const jwt = reader === 'the owner' ? alice.jwt : bob.jwt;
      for (const [label, query] of VARIANTS) {
        const { items, pages } = await allPublic(jwt, query);
        const found = uids(items);
        for (const recipe of neverPublic) {
          expect(found, `${label}: ${recipe.name}`).not.toContain(recipe.uid);
        }
        const text = JSON.stringify(pages);
        for (const word of ['Oculta', 'Borrada', 'Retirada']) {
          expect(text, label).not.toContain(`${word} ${token}`);
        }
        // The total does not count them either (it would tell they exist).
        expect(pages[0]?.meta.total, label).toBe(items.length);
        if (/^(Oculta|Borrada|Retirada) /.test(String(query.q ?? ''))) {
          expect(items, label).toEqual([]);
        } else {
          expect(found, `${label}: the public one is listed`).toContain(shared.uid);
        }
      }
    });
  }

  it('by name, the only result of the token is the public recipe', async () => {
    const response = await searchPublic(bob.jwt, { q: token });
    expect(response.status).toBe(200);
    expect(names(response.body.data)).toEqual([`Compartida ${token}`]);
    expect(response.body.meta).toEqual({ page: 1, pageSize: 18, total: 1, hasMore: false });
  });

  it('a result is a summary: no ingredients, steps, stores, dates or internal ids', async () => {
    const response = await searchPublic(bob.jwt, { q: token });
    const [summary] = response.body.data;
    expect(Object.keys(summary ?? {}).sort()).toEqual(SUMMARY_KEYS);
    expect(summary).toEqual({
      uid: shared.uid,
      version: shared.version,
      name: `Compartida ${token}`,
      // Catalog order, not the order they were sent in.
      mealTypes: ['comida', 'cena'],
      servings: 4,
      durationMinutes: 20,
      difficulty: 'easy',
      cost: 'low',
      image: shared.image,
      owner: { username: alice.username },
      isOwner: false,
      isSaved: false,
    });
    expect(Object.keys(response.body).sort()).toEqual(['data', 'meta']);
    for (const secret of [
      store.uid,
      'Tiendita secreta',
      'Paso reservado',
      'Jitomate',
      alice.email,
      'ingredients',
      'steps',
      'storeUid',
      'storeName',
      'password',
      'changeSeq',
      'lastOpId',
    ]) {
      expect(response.text, secret).not.toContain(secret);
    }
  });

  it('the owner gets the same summary marked as own, without the stores either', async () => {
    const response = await searchPublic(alice.jwt, { q: token });
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({ uid: shared.uid, isOwner: true, isSaved: false });
    expect(response.text).not.toContain('Tiendita secreta');
  });

  it('another user cannot read the hidden ones through the detail, check or save', async () => {
    const missingUid = uuid();
    const missing = await getRecipe(bob.jwt, missingUid);
    expectError(missing, 404, 'NOT_FOUND');
    const missingSave = await putSaved(bob.jwt, missingUid);
    expectError(missingSave, 404, 'NOT_FOUND');

    for (const recipe of neverPublic) {
      const detail = await getRecipe(bob.jwt, recipe.uid);
      expectError(detail, 404, 'NOT_FOUND');
      // Indistinguishable from a uid that does not exist.
      expect(detail.body, recipe.name).toEqual(missing.body);

      // Whatever version is claimed: no answer tells a real version apart.
      for (const version of [0, 1, recipe.version, recipe.version + 1]) {
        const checked = await checkSaved(bob.jwt, [{ recipeUid: recipe.uid, version }]);
        expect(checked.status).toBe(200);
        expect(checked.body.data, `${recipe.name} v${version}`).toEqual({
          updated: [],
          unavailable: [recipe.uid],
        });
        expect(checked.text).not.toContain(token);
      }

      for (const baseVersion of [0, 1]) {
        const saved = await putSaved(bob.jwt, recipe.uid, { baseVersion });
        expectError(saved, 404, 'NOT_FOUND');
        expect(saved.text).not.toContain(token);
      }
      expect((await putSaved(bob.jwt, recipe.uid)).body).toEqual(missingSave.body);
    }
    const unknown = await checkSaved(bob.jwt, [{ recipeUid: missingUid, version: 0 }]);
    expect(unknown.body.data).toEqual({ updated: [], unavailable: [missingUid] });
  });

  it('the owner still reads the private ones by uid, but not the deleted one', async () => {
    expect((await getRecipe(alice.jwt, hidden.uid)).body.data.name).toBe(`Oculta ${token}`);
    expect((await getRecipe(alice.jwt, withdrawn.uid)).body.data.visibility).toBe('private');
    expectError(await getRecipe(alice.jwt, deleted.uid), 404, 'NOT_FOUND');
  });

  it('a recipe enters the listing when it is published and leaves when it is deleted', async () => {
    const name = `Viajera ${token}`;
    const created = await createRecipe(alice.jwt, { name });
    const find = async () => names((await searchPublic(carol.jwt, { q: name })).body.data);
    expect(await find()).toEqual([]);

    const published = await putRecipe(alice.jwt, recipeData({ name, visibility: 'public' }), {
      uid: created.uid,
      baseVersion: 1,
    });
    expect(published.status).toBe(200);
    expect(await find()).toEqual([name]);

    expect((await deleteResource('recipes', alice.jwt, created.uid, 2)).status).toBe(204);
    expect(await find()).toEqual([]);
    expectError(await getRecipe(carol.jwt, created.uid), 404, 'NOT_FOUND');
  });

  it('writes are not routed to the listing path', async () => {
    for (const method of ['PUT', 'DELETE', 'POST', 'PATCH']) {
      const response = await call(method, '/recipes/public', {
        token: bob.jwt,
        opId: uuid(),
        body: { baseVersion: 0, data: recipeData() },
        query: { baseVersion: 0 },
      });
      expect([404, 405], `${method} -> ${response.status}`).toContain(response.status);
    }
  });
});

// ---------------------------------------------------------------------------
// isOwner / isSaved
// ---------------------------------------------------------------------------

describe('GET /recipes/public — isOwner and isSaved', () => {
  const token = `own${unique()}`;
  let ofAlice: Recipe;
  let ofBob: Recipe;

  beforeAll(async () => {
    ofAlice = await createRecipe(alice.jwt, { name: `De Alice ${token}`, visibility: 'public' });
    ofBob = await createRecipe(bob.jwt, { name: `De Bob ${token}`, visibility: 'public' });
  });

  const flags = async (user: TestUser) =>
    Object.fromEntries(
      (await searchPublic(user.jwt, { q: token })).body.data.map((item) => [
        item.name.split(' ')[1],
        [item.owner.username, item.isOwner, item.isSaved],
      ]),
    );

  it('own recipes are listed too, marked isOwner; nobody starts with anything saved', async () => {
    expect(await flags(alice)).toEqual({
      Alice: [alice.username, true, false],
      Bob: [bob.username, false, false],
    });
    expect(await flags(bob)).toEqual({
      Alice: [alice.username, false, false],
      Bob: [bob.username, true, false],
    });
  });

  it('isSaved follows the reader’s own live link only', async () => {
    const link = await saveRecipe(bob.jwt, ofAlice.uid);
    expect((await flags(bob)).Alice).toEqual([alice.username, false, true]);
    // The owner and a third user see no difference.
    expect((await flags(alice)).Alice).toEqual([alice.username, true, false]);
    expect((await flags(carol)).Alice).toEqual([alice.username, false, false]);
    expect((await flags(bob)).Bob).toEqual([bob.username, true, false]);
    expect((await getRecipe(bob.jwt, ofAlice.uid)).body.data.isSaved).toBe(true);
    expect((await getRecipe(carol.jwt, ofAlice.uid)).body.data.isSaved).toBe(false);

    expect((await deleteSaved(bob.jwt, link.uid, 1)).status).toBe(204);
    expect((await flags(bob)).Alice).toEqual([alice.username, false, false]);
    expect((await getRecipe(bob.jwt, ofAlice.uid)).body.data.isSaved).toBe(false);
  });

  it('saving does not change the recipe: same version for everyone', async () => {
    await saveRecipe(carol.jwt, ofBob.uid);
    const seen = (await searchPublic(alice.jwt, { q: `De Bob ${token}` })).body.data[0];
    expect(seen?.version).toBe(ofBob.version);
    expect((await getRecipe(bob.jwt, ofBob.uid)).body.data).toEqual(ofBob);
  });
});

// ---------------------------------------------------------------------------
// Pagination and order
// ---------------------------------------------------------------------------

describe('GET /recipes/public — pagination', () => {
  const token = `pag${unique()}`;
  const TOTAL = 42;
  /** In creation order. */
  const created: Recipe[] = [];

  beforeAll(async () => {
    for (let index = 0; index < TOTAL; index += 1) {
      const owner = index % 3 === 0 ? bob : alice;
      created.push(
        await createRecipe(owner.jwt, {
          name: `Receta ${String(index).padStart(2, '0')} ${token}`,
          visibility: 'public',
        }),
      );
    }
  });

  it('pages of 18 by default: 42 results come in 18 + 18 + 6, newest first, no repeats or gaps', async () => {
    const { items, pages } = await allPublic(carol.jwt, { q: token });
    expect(pages.map((page) => page.data.length)).toEqual([18, 18, 6]);
    expect(pages.map((page) => page.meta)).toEqual([
      { page: 1, pageSize: 18, total: TOTAL, hasMore: true },
      { page: 2, pageSize: 18, total: TOTAL, hasMore: true },
      { page: 3, pageSize: 18, total: TOTAL, hasMore: false },
    ]);
    expect(new Set(uids(items)).size).toBe(TOTAL);
    expect(uids(items)).toEqual(uids(created).reverse());
  });

  it('other page sizes walk the same list in the same order', async () => {
    const expected = uids(created).reverse();
    for (const pageSize of [1, 7, 17]) {
      if (pageSize === 1) {
        // One by one would be 42 requests: the first and the last are enough.
        const first = await searchPublic(carol.jwt, { q: token, pageSize, page: 1 });
        const last = await searchPublic(carol.jwt, { q: token, pageSize, page: TOTAL });
        expect(uids(first.body.data)).toEqual([expected[0]]);
        expect(first.body.meta).toEqual({ page: 1, pageSize: 1, total: TOTAL, hasMore: true });
        expect(uids(last.body.data)).toEqual([expected[TOTAL - 1]]);
        expect(last.body.meta.hasMore).toBe(false);
        continue;
      }
      const { items, pages } = await allPublic(carol.jwt, { q: token, pageSize });
      expect(uids(items), `pageSize ${pageSize}`).toEqual(expected);
      expect(pages).toHaveLength(Math.ceil(TOTAL / pageSize));
      expect(pages.every((page) => page.meta.pageSize === pageSize)).toBe(true);
    }
  });

  it('hasMore is false exactly when page * pageSize reaches the total', async () => {
    // 42 = 6 full pages of 7: the sixth is the last one, and a seventh is empty.
    const fifth = await searchPublic(carol.jwt, { q: token, pageSize: 7, page: 5 });
    expect(fifth.body.meta).toEqual({ page: 5, pageSize: 7, total: TOTAL, hasMore: true });
    const sixth = await searchPublic(carol.jwt, { q: token, pageSize: 7, page: 6 });
    expect(sixth.body.data).toHaveLength(7);
    expect(sixth.body.meta).toEqual({ page: 6, pageSize: 7, total: TOTAL, hasMore: false });
    const seventh = await searchPublic(carol.jwt, { q: token, pageSize: 7, page: 7 });
    expect(seventh.body.data).toEqual([]);
    const beforeLast = await searchPublic(carol.jwt, { q: token, pageSize: 1, page: TOTAL - 1 });
    expect(beforeLast.body.meta.hasMore).toBe(true);
    const none = await searchPublic(carol.jwt, { q: `Receta 0 ${token}` });
    expect(none.body).toEqual({
      data: [],
      meta: { page: 1, pageSize: 18, total: 0, hasMore: false },
    });
  });

  it('a page past the end answers 200 with no data and the real total', async () => {
    for (const page of [4, 500, 10_000]) {
      const response = await searchPublic(carol.jwt, { q: token, page });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        data: [],
        meta: { page, pageSize: 18, total: TOTAL, hasMore: false },
      });
    }
  });

  it('editing a recipe (or its picture) moves it to the front: order is by last change', async () => {
    const oldest = created[0] as Recipe;
    const owner = bob; // index 0
    const edited = await putRecipe(
      owner.jwt,
      recipeData({ name: oldest.name, visibility: 'public', servings: 6 }),
      { uid: oldest.uid, baseVersion: oldest.version },
    );
    expect(edited.status).toBe(200);
    let first = (await searchPublic(carol.jwt, { q: token, pageSize: 2 })).body.data;
    expect(uids(first)).toEqual([oldest.uid, created[TOTAL - 1]?.uid]);
    expect(first[0]).toMatchObject({ version: 2, servings: 6 });

    const second = created[1] as Recipe; // alice's
    const uploaded = await uploadImage(alice.jwt, second.uid, { content: fixture('photo.png') });
    expect(uploaded.status).toBe(200);
    first = (await searchPublic(carol.jwt, { q: token, pageSize: 2 })).body.data;
    expect(uids(first)).toEqual([second.uid, oldest.uid]);
    expect(first[0]?.image).toEqual(uploaded.body.data.image);

    // Still every recipe exactly once.
    const { items } = await allPublic(carol.jwt, { q: token });
    expect(new Set(uids(items)).size).toBe(TOTAL);
    expect(items).toHaveLength(TOTAL);
  });
});

describe('GET /recipes/public — unfiltered order and seed', () => {
  const token = `seed${unique()}`;
  const mine: Recipe[] = [];
  let everything: PublicRecipeSummary[];

  beforeAll(async () => {
    for (let index = 0; index < 20; index += 1) {
      mine.push(
        await createRecipe(alice.jwt, { name: `Sembrada ${index} ${token}`, visibility: 'public' }),
      );
    }
    everything = (await allPublic(bob.jwt)).items;
  });

  const md5 = (text: string) => createHash('md5').update(text).digest('hex');

  it('without seed or filters: every public recipe once, the most recently changed first', async () => {
    expect(everything.length).toBeGreaterThan(18);
    expect(new Set(uids(everything)).size).toBe(everything.length);
    const own = new Set(uids(mine));
    expect(uids(everything).filter((uid) => own.has(uid))).toEqual(uids(mine).reverse());
    // Created last in the whole database, so they open the list.
    expect(uids(everything.slice(0, 20))).toEqual(uids(mine).reverse());
  });

  it('a seed gives one stable order over every page: same set, no repeats, no gaps', async () => {
    const first = await allPublic(bob.jwt, { seed: 'semilla-a' });
    const again = await allPublic(bob.jwt, { seed: 'semilla-a' });
    expect(first.pages.length).toBeGreaterThan(1);
    expect(uids(again.items)).toEqual(uids(first.items));
    expect(new Set(uids(first.items)).size).toBe(first.items.length);
    expect([...uids(first.items)].sort()).toEqual([...uids(everything)].sort());
    expect(first.pages[0]?.meta.total).toBe(everything.length);
    // Not the "newest first" order.
    expect(uids(first.items)).not.toEqual(uids(everything));
  });

  it('the order depends only on the seed and the recipe (md5(seed || uid)), not on the reader', async () => {
    for (const seed of ['2026-12-10', '2026-12-11']) {
      const asBob = uids((await allPublic(bob.jwt, { seed })).items);
      const asCarol = uids((await allPublic(carol.jwt, { seed, pageSize: 5 })).items);
      expect(asCarol, `seed ${seed}, another reader and page size`).toEqual(asBob);
      const expected = [...asBob].sort((a, b) => (md5(seed + a) < md5(seed + b) ? -1 : 1));
      expect(asBob, `seed ${seed}`).toEqual(expected);
    }
  });

  it('different seeds give different orders', async () => {
    const one = uids((await allPublic(bob.jwt, { seed: '2026-12-10' })).items);
    const other = uids((await allPublic(bob.jwt, { seed: '2026-12-11' })).items);
    expect(other).not.toEqual(one);
    expect([...other].sort()).toEqual([...one].sort());
  });

  it('the seed is ignored as soon as something narrows the results', async () => {
    const plain = uids((await allPublic(bob.jwt, { q: token })).items);
    expect(plain).toEqual(uids(mine).reverse());
    for (const seed of ['semilla-a', '2026-12-11']) {
      expect(uids((await allPublic(bob.jwt, { q: token, seed })).items)).toEqual(plain);
    }
    const filtered = uids((await allPublic(bob.jwt, { servingsMin: 4, servingsMax: 4 })).items);
    const seeded = uids(
      (await allPublic(bob.jwt, { servingsMin: 4, servingsMax: 4, seed: 'semilla-a' })).items,
    );
    expect(seeded).toEqual(filtered);
  });

  it('a seed is free text up to 40 characters and never reaches the SQL as code', async () => {
    for (const seed of ["'; DROP TABLE recipes; --", '%_\\', 'ñandú 🌶️', 'x'.repeat(40), '   ']) {
      const response = await searchPublic(bob.jwt, { seed });
      expect(response.status, seed).toBe(200);
      expect(response.body.meta.total).toBe(everything.length);
    }
    const tooLong = await searchPublic(bob.jwt, { seed: 'x'.repeat(41) });
    expectError(tooLong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(tooLong)).toEqual(['seed']);
  });
});

// ---------------------------------------------------------------------------
// Name search
// ---------------------------------------------------------------------------

describe('GET /recipes/public — search by name', () => {
  const token = `rel${unique()}`;
  const byName = new Map<string, Recipe>();
  const publish = async (name: string) => {
    const recipe = await createRecipe(alice.jwt, { name, visibility: 'public' });
    byName.set(name, recipe);
    return recipe;
  };

  beforeAll(async () => {
    // Creation order is the reverse of the expected one inside each group.
    await publish(`Caldo con ${token} y más`);
    await publish(`${token} con arroz`);
    await publish(`Sopa de ${token}`);
    await publish(token.toUpperCase());
    await publish(`${token} asado`);
    await publish(`Piña Ñandú Jalapeño ${token}`);
    await publish(`100% ${token}`);
    await publish(`100x ${token}`);
    await publish(`a_b ${token}`);
    await publish(`axb ${token}`);
  });

  const search = async (q: string, extra: PublicQuery = {}) =>
    names((await allPublic(bob.jwt, { q, ...extra })).items);

  it('relevance: the exact name, then names that start with the text, then the rest; newest first inside each', async () => {
    expect(await search(token)).toEqual([
      token.toUpperCase(),
      `${token} asado`,
      `${token} con arroz`,
      `axb ${token}`,
      `a_b ${token}`,
      `100x ${token}`,
      `100% ${token}`,
      `Piña Ñandú Jalapeño ${token}`,
      `Sopa de ${token}`,
      `Caldo con ${token} y más`,
    ]);
  });

  it('relevance beats recency: an edited "contains" match does not pass a prefix match', async () => {
    const name = `Caldo con ${token} y más`;
    const recipe = byName.get(name) as Recipe;
    const edited = await putRecipe(alice.jwt, recipeData({ name, visibility: 'public' }), {
      uid: recipe.uid,
      baseVersion: recipe.version,
    });
    expect(edited.status).toBe(200);
    const order = await search(token);
    expect(order.slice(0, 4)).toEqual([
      token.toUpperCase(),
      `${token} asado`,
      `${token} con arroz`,
      // First of the "contains" group now.
      name,
    ]);
    expect(order).toHaveLength(10);
  });

  it('ignores case and accents on both sides', async () => {
    const expected = [`Piña Ñandú Jalapeño ${token}`];
    for (const q of [
      `piña ñandú jalapeño ${token}`,
      `pina nandu jalapeno ${token}`,
      `PINA NANDU JALAPENO ${token.toUpperCase()}`,
      `PIÑA ÑANDÚ JALAPEÑO ${token}`,
      `pìñà ñándü jálápéñó ${token}`,
      `andu jalap`,
      `  Ñandú   Jalapeño ${token}  `,
    ]) {
      const found = await search(q);
      if (q === 'andu jalap') expect(found, q).toContain(expected[0]);
      else expect(found, q).toEqual(expected);
    }
    // A fully accented query also ranks as an exact match.
    expect((await search(`piña ñandú jalapeño ${token}`))[0]).toBe(expected[0]);
  });

  it('matches the text anywhere in the name, as one piece', async () => {
    expect(await search(`de ${token}`)).toEqual([`Sopa de ${token}`]);
    expect(await search(`${token} y m`)).toEqual([`Caldo con ${token} y más`]);
    // Words in another order are not the same text.
    expect(await search(`${token} sopa`)).toEqual([]);
  });

  it('% and _ are literal characters, not wildcards', async () => {
    expect(await search(`100% ${token}`)).toEqual([`100% ${token}`]);
    expect(await search(`a_b ${token}`)).toEqual([`a_b ${token}`]);
    expect(await search(`${token}%`)).toEqual([]);
    expect(await search(`%${token}`)).toEqual([]);
    expect(await search(`${token.slice(0, -1)}_`)).toEqual([]);
    expect(await search(`\\${token}`)).toEqual([]);
    expect(await search(`0% ${token}`)).toEqual([`100% ${token}`]);
  });

  it('an empty or blank q is the same as no q', async () => {
    const all = (await searchPublic(bob.jwt)).body;
    for (const q of ['', '   ']) {
      const response = await searchPublic(bob.jwt, { q });
      expect(response.status).toBe(200);
      expect(response.body).toEqual(all);
    }
  });

  it('q is at most 120 characters, and hostile text is just text', async () => {
    expect((await searchPublic(bob.jwt, { q: 'x'.repeat(120) })).status).toBe(200);
    const tooLong = await searchPublic(bob.jwt, { q: 'x'.repeat(121) });
    expectError(tooLong, 422, 'VALIDATION_ERROR');
    expect(detailPaths(tooLong)).toEqual(['q']);

    for (const q of ["' OR 1=1 --", `${token}' OR '1'='1`, '"; SELECT 1; --', '\\']) {
      const response = await searchPublic(bob.jwt, { q });
      expect(response.status, q).toBe(200);
      expect(response.body.data, q).toEqual([]);
    }
  });

  // BUG-019: a NUL in `seed` reached the database driver and answered 500.
  it('a NUL character in q or seed is answered without a 5xx', async () => {
    const queries: PublicQuery[] = [{ q: `a\u0000${token}` }, { seed: 'a\u0000b' }];
    for (const query of queries) {
      const response = await searchPublic(bob.jwt, query);
      expect([200, 422], JSON.stringify(query)).toContain(response.status);
    }
  });
});

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

describe('GET /recipes/public — filters', () => {
  const token = `fil${unique()}`;
  /** In creation order; results come newest first. */
  const set: Record<string, Recipe> = {};

  beforeAll(async () => {
    const add = async (key: string, overrides: Record<string, unknown>) => {
      set[key] = await createRecipe(alice.jwt, {
        name: `${key} ${token}`,
        visibility: 'public',
        ...overrides,
      });
    };
    await add('A', {
      mealTypes: ['desayuno'],
      servings: 2,
      durationMinutes: 10,
      difficulty: 'easy',
      cost: 'low',
    });
    await add('B', {
      mealTypes: ['comida', 'cena'],
      servings: 4,
      durationMinutes: 30,
      difficulty: 'medium',
      cost: 'medium',
    });
    await add('C', { mealTypes: ['cena'], servings: 8, difficulty: 'hard', cost: 'high' });
    await add('D', { mealTypes: ['recena'], servings: 100, durationMinutes: 1440 });
    await add('E', { mealTypes: ['comida'], servings: 1, durationMinutes: 1, difficulty: 'easy' });
  });

  /** Keys of this set that a query returns, in the order of the response. */
  const keys = async (query: PublicQuery | string, jwt = bob.jwt): Promise<string> => {
    if (typeof query === 'string') {
      const response = await call<{ data: PublicRecipeSummary[] }>(
        'GET',
        `/recipes/public?${query}`,
        { token: jwt },
      );
      expect(response.status, query).toBe(200);
      return response.body.data.map((item) => item.name.split(' ')[0]).join('');
    }
    const mine = new Set(Object.values(set).map((recipe) => recipe.uid));
    const { items } = await allPublic(jwt, query);
    return items
      .filter((item) => mine.has(item.uid))
      .map((item) => item.name.split(' ')[0])
      .join('');
  };

  const CASES: [string, PublicQuery, string][] = [
    ['no filter', {}, 'EDCBA'],
    ['one meal type', { mealTypes: 'cena' }, 'CB'],
    ['several meal types match any', { mealTypes: 'desayuno,cena' }, 'CBA'],
    ['a recipe with two matching meal types appears once', { mealTypes: 'comida,cena' }, 'ECB'],
    ['a meal type nobody of the set uses', { mealTypes: 'brunch' }, ''],
    ['blanks and repeats in a list are ignored', { mealTypes: ' cena , ,cena,' }, 'CB'],
    ['servingsMin', { servingsMin: 4 }, 'DCB'],
    ['servingsMax', { servingsMax: 2 }, 'EA'],
    ['servings range, bounds included', { servingsMin: 2, servingsMax: 4 }, 'BA'],
    ['servings, one value', { servingsMin: 8, servingsMax: 8 }, 'C'],
    ['servings, the whole range', { servingsMin: 1, servingsMax: 100 }, 'EDCBA'],
    ['durationMin leaves out recipes without duration', { durationMin: 10 }, 'DBA'],
    ['durationMax leaves out recipes without duration', { durationMax: 30 }, 'EBA'],
    ['duration, the whole range', { durationMin: 1, durationMax: 1440 }, 'EDBA'],
    ['duration range, bounds included', { durationMin: 10, durationMax: 30 }, 'BA'],
    ['one difficulty', { difficulty: 'easy' }, 'EA'],
    ['several difficulties match any; none set never matches', { difficulty: 'easy,hard' }, 'ECA'],
    ['every difficulty', { difficulty: 'easy,medium,hard' }, 'ECBA'],
    ['one cost', { cost: 'medium' }, 'B'],
    ['several costs match any', { cost: 'low,high' }, 'CA'],
    ['filters combine with AND', { mealTypes: 'comida', difficulty: 'easy' }, 'E'],
    [
      'every filter at once',
      { mealTypes: 'cena', servingsMin: 3, durationMax: 60, cost: 'medium' },
      'B',
    ],
    ['filters that exclude each other', { difficulty: 'hard', durationMin: 1 }, ''],
  ];

  it.each(CASES)('%s', async (_label, query, expected) => {
    // Alone (other files' recipes are skipped) and together with the name.
    expect(await keys(query)).toBe(expected);
    expect(await keys({ ...query, q: token })).toBe(expected);
    const narrowed = await searchPublic(bob.jwt, { ...query, q: token });
    expect(narrowed.body.meta.total).toBe(expected.length);
  });

  it('a list can also come as a repeated parameter', async () => {
    expect(await keys(`q=${token}&mealTypes=desayuno&mealTypes=cena`)).toBe('CBA');
    expect(await keys(`q=${token}&difficulty=easy&difficulty=hard&cost=low&cost=high`)).toBe('CA');
  });

  it('with filters and no name, the most recently changed comes first', async () => {
    const recipe = set.A as Recipe;
    const edited = await putRecipe(
      alice.jwt,
      recipeData({
        name: recipe.name,
        visibility: 'public',
        mealTypes: ['desayuno'],
        servings: 2,
        durationMinutes: 10,
        difficulty: 'easy',
        cost: 'low',
      }),
      { uid: recipe.uid, baseVersion: recipe.version },
    );
    expect(edited.status).toBe(200);
    set.A = edited.body.data;
    expect(await keys({ difficulty: 'easy' })).toBe('AE');
    expect(await keys({ servingsMax: 4 })).toBe('AEB');
  });

  const INVALID: [string, PublicQuery, string[]][] = [
    ['unknown meal type', { mealTypes: 'tapas' }, ['mealTypes']],
    ['one unknown meal type among valid ones', { mealTypes: 'cena,tapas' }, ['mealTypes']],
    ['unknown difficulty', { difficulty: 'extreme' }, ['difficulty']],
    ['difficulty in another case', { difficulty: 'Easy' }, ['difficulty']],
    ['unknown cost', { cost: 'free' }, ['cost']],
    ['servingsMin 0', { servingsMin: 0 }, ['servingsMin']],
    ['servingsMin 101', { servingsMin: 101 }, ['servingsMin']],
    ['servingsMax 0', { servingsMax: 0 }, ['servingsMax']],
    ['servingsMax 101', { servingsMax: 101 }, ['servingsMax']],
    ['servingsMin with decimals', { servingsMin: '2.5' }, ['servingsMin']],
    ['servingsMin not a number', { servingsMin: 'dos' }, ['servingsMin']],
    ['servingsMin negative', { servingsMin: -1 }, ['servingsMin']],
    ['servings minimum above the maximum', { servingsMin: 5, servingsMax: 4 }, ['servingsMax']],
    ['durationMin 0', { durationMin: 0 }, ['durationMin']],
    ['durationMin 1441', { durationMin: 1441 }, ['durationMin']],
    ['durationMax 0', { durationMax: 0 }, ['durationMax']],
    ['durationMax 1441', { durationMax: 1441 }, ['durationMax']],
    ['durationMax not a number', { durationMax: '1e2x' }, ['durationMax']],
    ['duration minimum above the maximum', { durationMin: 31, durationMax: 30 }, ['durationMax']],
    ['page 0', { page: 0 }, ['page']],
    ['page 10001', { page: 10_001 }, ['page']],
    ['page not a number', { page: 'dos' }, ['page']],
    ['page with decimals', { page: '1.5' }, ['page']],
    ['pageSize 0', { pageSize: 0 }, ['pageSize']],
    ['pageSize 19', { pageSize: 19 }, ['pageSize']],
    ['pageSize not a number', { pageSize: 'todas' }, ['pageSize']],
    [
      'several problems at once: one detail per parameter',
      { servingsMin: 0, cost: 'free', pageSize: 100 },
      ['cost', 'pageSize', 'servingsMin'],
    ],
  ];

  it.each(INVALID)('422: %s', async (_label, query, paths) => {
    const response = await searchPublic(bob.jwt, { q: token, ...query });
    expectError(response, 422, 'VALIDATION_ERROR');
    // `mealTypes.1` style paths of a list are reported under the parameter.
    expect([...new Set(detailPaths(response).map((path) => path.split('.')[0]))].sort()).toEqual(
      paths,
    );
    expect(response.text).not.toContain(token);
  });

  it('the bounds themselves are valid', async () => {
    const queries: PublicQuery[] = [
      { servingsMin: 1, servingsMax: 100 },
      { servingsMin: 100, servingsMax: 100 },
      { durationMin: 1, durationMax: 1440 },
      { durationMin: 1440 },
      { page: 10_000 },
      { pageSize: 1 },
      { pageSize: 18 },
    ];
    for (const query of queries) {
      expect((await searchPublic(bob.jwt, query)).status, JSON.stringify(query)).toBe(200);
    }
  });
});
