// @vitest-environment node
import { INGREDIENT_SEED, MEAL_TYPE_SEED, UNIT_SEED, CATALOG_SEED_VERSION } from '@despensa/shared';
import type { Catalog } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errorResponse } from '@/test/fake-server';
import { createTestWorkspace, draft, line, picture, type TestWorkspace } from '@/test/harness';
import { DexieLocalStore } from '../local/dexie-store';
import type { LocalImageRow, LocalIngredient, LocalRecipe } from '../local/records';
import { pickLocalImage } from '../repositories/recipes-repository';

const XOCONOSTLE = '11111111-1111-4111-8111-111111111111';

/** A catalog one release ahead of the one bundled with the app. */
function newerCatalog(): Catalog {
  return {
    catalogVersion: CATALOG_SEED_VERSION + 1,
    mealTypes: [...MEAL_TYPE_SEED],
    units: [...UNIT_SEED],
    ingredients: [
      ...INGREDIENT_SEED.map((item) => ({ ...item, synonyms: [...item.synonyms] })),
      { uid: XOCONOSTLE, name: 'Xoconostle', synonyms: ['tuna agria'] },
    ],
  };
}

describe('recipes against the fake server', () => {
  let ws: TestWorkspace;

  const images = () => ws.store.query<LocalImageRow>('images');
  const stored = (uid: string) => ws.store.get<LocalRecipe>('recipes', uid);
  const paths = (method: string) =>
    ws.server.calls.filter((call) => call.method === method).map((call) => call.path);

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('sends what a recipe introduces before the recipe, and its picture last', async () => {
    const saved = await ws.recipes.save(
      draft({ ingredients: [line('Chile de mi huerto', '3', 'Manojito', 'Tianguis')] }),
      { image: { kind: 'replace', image: picture() } },
    );
    const row = saved.ingredients[0];

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 0, conflicts: 0 });
    expect(paths('PUT')).toEqual([
      `/ingredients/${row?.ingredientUid}`,
      `/units/${row?.unitUid}`,
      `/stores/${row?.storeUid}`,
      `/recipes/${saved.uid}`,
      `/recipes/${saved.uid}/image`,
    ]);
    expect(await ws.outbox()).toEqual([]);
    expect(ws.server.records.get(saved.uid)?.data).toMatchObject({
      name: 'Guacamole',
      ingredients: [
        { ingredientUid: row?.ingredientUid, unitUid: row?.unitUid, storeUid: row?.storeUid },
      ],
    });
  });

  describe('picture', () => {
    it('uploads the blob as multipart and applies the version the server returns', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture(4096) },
      });

      await ws.engine.runCycle();

      const [upload] = ws.server.callsTo('PUT', `/recipes/${saved.uid}/image`);
      const file = (upload?.body as { file: Blob }).file;
      expect(file.size).toBe(4096);
      expect(file.type).toBe('image/webp');
      expect(upload?.headers.get('Idempotency-Key')).toBeTruthy();
      expect(upload?.headers.get('Content-Type')).toBeNull(); // the browser sets the boundary
      expect(upload?.query.get('baseVersion')).toBeNull();

      const recipe = await stored(saved.uid);
      expect(recipe).toMatchObject({
        version: 2, // 1 from the content, 2 from the picture
        syncState: 'synced',
        image: { url: '/uploads/recipe-1.webp' },
      });
      // The local copy stays as the cached version of what the server has.
      const [image] = await images();
      expect(image).toMatchObject({ status: 'uploaded', remoteUrl: '/uploads/recipe-1.webp' });
      expect(pickLocalImage(recipe as LocalRecipe, await images())?.uid).toBe(image?.uid);
    });

    it('waits for the recipe: no upload while its creation has not been accepted', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });
      ws.server.intercept((call, proceed) =>
        call.method === 'PUT' && call.path === `/recipes/${saved.uid}`
          ? errorResponse(503, 'UNAVAILABLE', 'Servidor ocupado.')
          : proceed(),
      );

      const first = await ws.engine.runCycle();

      expect(first.outcome).toBe('retry');
      expect(ws.server.callsTo('PUT', `/recipes/${saved.uid}/image`)).toHaveLength(0);
      expect(await stored(saved.uid)).toMatchObject({ syncState: 'pending', version: 0 });

      ws.server.intercept(null);
      await ws.engine.runCycle();

      expect(await stored(saved.uid)).toMatchObject({ syncState: 'synced', version: 2 });
    });

    it('a failing upload does not hold back the changes of other records', async () => {
      const withPicture = await ws.recipes.save(draft({ name: 'Con foto' }), {
        image: { kind: 'replace', image: picture() },
      });
      const other = await ws.recipes.save(draft({ name: 'Sin foto' }));
      ws.server.intercept((call, proceed) =>
        call.path.endsWith('/image')
          ? errorResponse(500, 'INTERNAL', 'Falló el almacenamiento.')
          : proceed(),
      );

      const result = await ws.engine.runCycle();

      expect(result.outcome).toBe('retry');
      expect(await stored(other.uid)).toMatchObject({ syncState: 'synced', version: 1 });
      // The content of the recipe went through; only its picture is waiting.
      expect(await stored(withPicture.uid)).toMatchObject({
        syncState: 'pending',
        version: 1,
        image: null,
      });
      expect(await ws.outbox()).toMatchObject([{ type: 'image', status: 'pending' }]);
    });

    it('a picture taken offline survives closing the app and is uploaded later', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture(1234) },
      });
      const name = ws.databaseName;
      await ws.store.close();

      // Next start: same database, everything else new.
      const reopened = new DexieLocalStore(name);
      const [kept] = await reopened.query<LocalImageRow>('images');
      expect(kept?.blob.size).toBe(1234);
      await reopened.close();

      const resumed = createTestWorkspace({ server: ws.server, databaseName: name });
      ws = resumed; // destroyed by afterEach
      await resumed.engine.runCycle();

      expect(ws.server.records.get(saved.uid)?.image).toMatchObject({
        url: '/uploads/recipe-1.webp',
      });
      expect(await resumed.store.get<LocalRecipe>('recipes', saved.uid)).toMatchObject({
        syncState: 'synced',
        version: 2,
      });
    });

    it('removes the picture on the server', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });
      await ws.engine.runCycle();

      await ws.recipes.save(draft(), { uid: saved.uid, image: { kind: 'remove' } });
      await ws.engine.runCycle();

      const [removal] = ws.server.callsTo('DELETE', `/recipes/${saved.uid}/image`);
      expect(removal?.headers.get('Idempotency-Key')).toBeTruthy();
      expect(ws.server.records.get(saved.uid)?.image).toBeNull();
      expect(await stored(saved.uid)).toMatchObject({
        image: null,
        version: 3,
        syncState: 'synced',
      });
      expect(await images()).toEqual([]);
    });

    it('a picture the server refuses becomes a failed change with its reason', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });
      ws.server.intercept((call, proceed) =>
        call.path.endsWith('/image')
          ? errorResponse(413, 'FILE_TOO_LARGE', 'La imagen pesa más de 5 MB.')
          : proceed(),
      );

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 1 });
      expect(await ws.outbox()).toMatchObject([
        {
          type: 'image',
          status: 'failed',
          lastError: 'La imagen pesa más de 5 MB.',
          lastErrorCode: 'FILE_TOO_LARGE',
        },
      ]);
      expect(await stored(saved.uid)).toMatchObject({ version: 1 });
    });
  });

  describe('a custom ingredient that turns out to be global', () => {
    beforeEach(() => {
      ws.server.setCatalog(newerCatalog());
    });

    it('moves local recipes and queued operations to the global entry', async () => {
      const first = await ws.recipes.save(
        draft({ ingredients: [line('Tuna agria', '200', 'Gramo')] }),
      );
      const second = await ws.recipes.save(
        draft({ name: 'Quesadillas', ingredients: [line('tuna agria', '1', 'Taza')] }),
      );
      const temporary = first.ingredients[0]?.ingredientUid ?? '';
      expect(second.ingredients[0]?.ingredientUid).toBe(temporary);

      const result = await ws.engine.runCycle();

      expect(result).toMatchObject({ outcome: 'completed', failed: 0 });
      // Nothing was created for the user on the server.
      expect(ws.server.records.has(temporary)).toBe(false);
      expect(await ws.store.get<LocalIngredient>('ingredients', temporary)).toBeUndefined();
      expect(await ws.store.get<LocalIngredient>('ingredients', XOCONOSTLE)).toMatchObject({
        name: 'Xoconostle',
        scope: 'global',
      });
      // Both recipes were sent pointing at the global ingredient…
      for (const recipe of [first, second]) {
        const sent = ws.server.records.get(recipe.uid)?.data as {
          ingredients: Array<{ ingredientUid: string }>;
        };
        expect(sent.ingredients[0]?.ingredientUid).toBe(XOCONOSTLE);
        // …and so do the local copies, with the global name.
        expect((await stored(recipe.uid))?.ingredients[0]).toMatchObject({
          ingredientUid: XOCONOSTLE,
          ingredientName: 'Xoconostle',
        });
      }
      expect(await ws.outbox()).toEqual([]);
    });

    it('the next recipe that names it uses the global entry directly', async () => {
      await ws.recipes.save(draft({ ingredients: [line('Tuna agria', '200', 'Gramo')] }));
      await ws.engine.runCycle();

      const next = await ws.recipes.save(
        draft({ name: 'Sopa', ingredients: [line('Xoconostle', '1', 'Taza')] }),
      );

      expect(next.ingredients[0]?.ingredientUid).toBe(XOCONOSTLE);
      expect((await ws.outbox()).map((op) => op.entity)).toEqual(['recipe']);
    });
  });

  it('a custom ingredient that already exists on another device is folded into that one', async () => {
    ws.server.remoteUpsert(
      'remote-ingredient',
      { name: 'Chile de mi huerto', synonyms: [], scope: 'custom' },
      'ingredient',
    );
    const saved = await ws.recipes.save(
      draft({ ingredients: [line('chile de mi huerto', '2', 'Pieza')] }),
    );
    const local = saved.ingredients[0]?.ingredientUid ?? '';

    await ws.engine.runCycle();
    await ws.engine.runCycle();

    expect(await ws.store.get('ingredients', local)).toBeUndefined();
    expect((await stored(saved.uid))?.ingredients[0]).toMatchObject({
      ingredientUid: 'remote-ingredient',
      ingredientName: 'Chile de mi huerto',
    });
    expect(await stored(saved.uid)).toMatchObject({ syncState: 'synced' });
    expect(await ws.outbox()).toEqual([]);
    expect(ws.server.records.get(saved.uid)?.data).toMatchObject({
      ingredients: [{ ingredientUid: 'remote-ingredient' }],
    });
  });

  it('a recipe pointing at something the server does not have fails with the path of the problem', async () => {
    const saved = await ws.recipes.save(
      draft({ ingredients: [line('Chile de mi huerto', '2', 'Pieza')] }),
    );
    const ingredientUid = saved.ingredients[0]?.ingredientUid ?? '';
    ws.server.intercept((call, proceed) =>
      call.path === `/ingredients/${ingredientUid}`
        ? errorResponse(422, 'VALIDATION_ERROR', 'Nombre no permitido.')
        : proceed(),
    );

    const result = await ws.engine.runCycle();

    expect(result).toMatchObject({ outcome: 'completed', failed: 2 });
    expect(await ws.outbox()).toMatchObject([
      { entity: 'ingredient', status: 'failed', lastError: 'Nombre no permitido.' },
      { entity: 'recipe', status: 'failed', lastErrorCode: 'REFERENCE_NOT_FOUND' },
    ]);
    expect(await stored(saved.uid)).toMatchObject({ syncState: 'pending', version: 0 });
  });

  it('downloads recipes made on another device with their names', async () => {
    ws.server.remoteUpsert(
      'remote-recipe',
      {
        ...draft(),
        ingredients: [
          {
            ingredientUid: INGREDIENT_SEED.find((item) => item.name === 'Aguacate')?.uid,
            quantity: { num: 2, den: 1, text: '2' },
            unitUid: UNIT_SEED.find((item) => item.name === 'Pieza')?.uid,
            storeUid: null,
          },
        ],
      },
      'recipe',
    );

    await ws.engine.runCycle();

    expect(await stored('remote-recipe')).toMatchObject({
      name: 'Guacamole',
      syncState: 'synced',
      ingredients: [{ ingredientName: 'Aguacate', unitName: 'Pieza' }],
    });
  });

  describe('video (TASKS O.4)', () => {
    const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    it('stores the canonical link and sends it in the PUT', async () => {
      const saved = await ws.recipes.save(draft({ videoUrl: 'https://youtu.be/dQw4w9WgXcQ' }));
      expect(saved.videoUrl).toBe(WATCH);

      await ws.engine.runCycle();

      const [put] = ws.server.callsTo('PUT', `/recipes/${saved.uid}`);
      expect((put?.body as { data: { videoUrl: unknown } }).data.videoUrl).toBe(WATCH);
      expect(ws.server.records.get(saved.uid)?.data.videoUrl).toBe(WATCH);
      expect(await stored(saved.uid)).toMatchObject({ videoUrl: WATCH, syncState: 'synced' });
    });

    it('removing the video sends null', async () => {
      const saved = await ws.recipes.save(draft({ videoUrl: WATCH }));
      await ws.engine.runCycle();

      await ws.recipes.save(draft({ videoUrl: '' }), { uid: saved.uid });
      await ws.engine.runCycle();

      const puts = ws.server.callsTo('PUT', `/recipes/${saved.uid}`);
      expect((puts.at(-1)?.body as { data: { videoUrl: unknown } }).data.videoUrl).toBeNull();
      expect(await stored(saved.uid)).toMatchObject({ videoUrl: null, syncState: 'synced' });
    });

    it('a recipe stored before videos existed saves unchanged without queuing anything', async () => {
      const saved = await ws.recipes.save(draft());
      await ws.engine.runCycle();
      const { videoUrl: _dropped, ...old } = (await stored(saved.uid)) as LocalRecipe;
      await ws.store.put('recipes', old);

      await ws.recipes.save(draft(), { uid: saved.uid });

      expect(await ws.outbox()).toEqual([]);
    });

    it('downloads the video of a recipe changed on another device', async () => {
      const saved = await ws.recipes.save(draft());
      await ws.engine.runCycle();
      const record = ws.server.records.get(saved.uid);
      ws.server.remoteUpsert(saved.uid, { ...record?.data, videoUrl: WATCH }, 'recipe');

      await ws.engine.runCycle();

      expect(await stored(saved.uid)).toMatchObject({ videoUrl: WATCH });
    });
  });
});
