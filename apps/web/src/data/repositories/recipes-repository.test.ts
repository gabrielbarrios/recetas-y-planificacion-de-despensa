// @vitest-environment node
import { META_KEYS, type DailySelection, type MetaRow } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withFailingWrites } from '@/test/failing-writes';
import { createTestWorkspace, draft, line, picture, type TestWorkspace } from '@/test/harness';
import type { LocalImageRow, LocalRecipe } from '../local/records';
import { RecipeNotFoundError, pickLocalImage } from './recipes-repository';

describe('RecipesRepository', () => {
  let ws: TestWorkspace;

  const images = () => ws.store.query<LocalImageRow>('images');
  const stored = (uid: string) => ws.store.get<LocalRecipe>('recipes', uid);

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  describe('save', () => {
    it('stores the recipe as pending with the names next to each reference', async () => {
      const saved = await ws.recipes.save(
        draft({ ingredients: [line('palta', '1 1/2', 'tazas'), line('Sal', '1', 'pizca')] }),
      );

      expect(saved).toMatchObject({
        name: 'Guacamole',
        version: 0,
        syncState: 'pending',
        isOwner: true,
        owner: { username: 'tester' },
        image: null,
      });
      expect(saved.ingredients[0]).toMatchObject({
        ingredientName: 'Aguacate',
        quantity: { num: 3, den: 2, text: '1 1/2' },
        unitName: 'Taza',
        unitNamePlural: 'Tazas',
        storeUid: null,
        storeName: null,
      });
      // Only the recipe is queued: everything it uses already exists.
      const queue = await ws.outbox();
      expect(queue).toMatchObject([
        { entity: 'recipe', uid: saved.uid, type: 'upsert', baseVersion: 0 },
      ]);
      // The payload carries references, not names.
      expect(queue[0]?.payload).toMatchObject({
        ingredients: [
          {
            ingredientUid: saved.ingredients[0]?.ingredientUid,
            unitUid: saved.ingredients[0]?.unitUid,
          },
          { ingredientUid: saved.ingredients[1]?.ingredientUid },
        ],
      });
      expect(JSON.stringify(queue[0]?.payload)).not.toContain('ingredientName');
    });

    it('queues a new ingredient, unit and store before the recipe that uses them', async () => {
      const saved = await ws.recipes.save(
        draft({
          ingredients: [line('Chile de mi huerto', '3', 'Manojito', 'Tianguis del sábado')],
        }),
      );

      const queue = await ws.outbox();
      expect(queue.map((op) => op.entity)).toEqual(['ingredient', 'unit', 'store', 'recipe']);
      expect(saved.ingredients[0]).toMatchObject({
        ingredientUid: queue[0]?.uid,
        ingredientName: 'Chile de mi huerto',
        unitUid: queue[1]?.uid,
        unitName: 'Manojito',
        storeUid: queue[2]?.uid,
        storeName: 'Tianguis del sábado',
      });
      expect(await ws.stores.listByName()).toMatchObject([{ name: 'Tianguis del sábado' }]);
    });

    it('uses one new ingredient for two rows that name it', async () => {
      await ws.recipes.save(
        draft({
          ingredients: [
            line('Chile de mi huerto', '3', 'Pieza'),
            line('chile de mi huerto', '1', 'Taza'),
          ],
        }),
      );

      expect((await ws.outbox()).map((op) => op.entity)).toEqual(['ingredient', 'recipe']);
    });

    it('writes nothing at all when one part fails', async () => {
      const transaction = ws.store.transaction.bind(ws.store);
      vi.spyOn(ws.store, 'transaction').mockImplementation((tables, work) =>
        transaction(tables, (tx) =>
          work(
            withFailingWrites(
              tx,
              (table, record) =>
                table === 'outbox' && (record as { entity: string }).entity === 'recipe',
              'disk full',
            ),
          ),
        ),
      );

      await expect(
        ws.recipes.save(
          draft({ ingredients: [line('Chile de mi huerto', '3', 'Manojito', 'Tianguis')] }),
        ),
      ).rejects.toThrow('disk full');
      vi.restoreAllMocks();

      expect(await ws.store.count('recipes', { includeDeleted: true })).toBe(0);
      expect(await ws.store.count('stores', { includeDeleted: true })).toBe(0);
      expect(await ws.outbox()).toEqual([]);
      expect(await ws.ingredients.findByName('Chile de mi huerto')).toBeUndefined();
    });

    it('rejects an invalid recipe without creating what it mentions', async () => {
      await expect(
        ws.recipes.save(draft({ name: ' ', ingredients: [line('Chile nuevo', '1', 'Pieza')] })),
      ).rejects.toThrow();

      expect(await ws.outbox()).toEqual([]);
      expect(await ws.ingredients.findByName('Chile nuevo')).toBeUndefined();
    });

    it('editing replaces the content and compacts with the queued creation', async () => {
      const created = await ws.recipes.save(draft());

      const edited = await ws.recipes.save(
        draft({
          name: 'Guacamole con chile',
          servings: 6,
          steps: [{ text: 'Uno.' }, { text: 'Dos.' }],
        }),
        { uid: created.uid },
      );

      expect(edited).toMatchObject({ uid: created.uid, name: 'Guacamole con chile', servings: 6 });
      const queue = await ws.outbox();
      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({ baseVersion: 0, payload: { name: 'Guacamole con chile' } });
    });

    it('saving without changes queues nothing once the recipe is synced', async () => {
      const created = await ws.recipes.save(draft());
      await ws.engine.runCycle();

      const again = await ws.recipes.save(draft(), { uid: created.uid });

      expect(again).toMatchObject({ version: 1, syncState: 'synced' });
      expect(await ws.outbox()).toEqual([]);
    });

    it('editing a recipe that is not on the device fails clearly', async () => {
      await expect(ws.recipes.save(draft(), { uid: 'missing' })).rejects.toBeInstanceOf(
        RecipeNotFoundError,
      );
    });
  });

  describe('picture', () => {
    it('keeps the blob on the device and queues its upload after the recipe', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });

      const queue = await ws.outbox();
      expect(queue.map((op) => op.type)).toEqual(['upsert', 'image']);
      const [image] = await images();
      expect(image).toMatchObject({
        recipeUid: saved.uid,
        status: 'pending',
        contentType: 'image/webp',
      });
      expect(image?.blob).toBeInstanceOf(Blob);
      expect(queue[1]?.payload).toEqual({ action: 'put', imageUid: image?.uid });
      expect(pickLocalImage(saved, await images())?.uid).toBe(image?.uid);
    });

    it('replacing a picture that was never sent leaves a single upload', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture(100) },
      });
      await ws.recipes.save(draft(), {
        uid: saved.uid,
        image: { kind: 'replace', image: picture(200) },
      });

      const queue = await ws.outbox();
      expect(queue.filter((op) => op.type === 'image')).toHaveLength(1);
      const rows = await images();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.blob.size).toBe(200);
    });

    it('removing a picture that was never sent queues nothing for it', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });
      await ws.recipes.save(draft(), { uid: saved.uid, image: { kind: 'remove' } });

      expect((await ws.outbox()).map((op) => op.type)).toEqual(['upsert']);
      expect(await images()).toEqual([]);
    });

    it('removing an uploaded picture queues its deletion and hides it right away', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });
      await ws.engine.runCycle();
      expect((await stored(saved.uid))?.image).not.toBeNull();

      const next = await ws.recipes.save(draft(), { uid: saved.uid, image: { kind: 'remove' } });

      expect(next).toMatchObject({ image: null, syncState: 'pending' });
      expect(await ws.outbox()).toMatchObject([{ type: 'image', payload: { action: 'delete' } }]);
    });
  });

  describe('remove', () => {
    it('a recipe that never reached the server disappears with its queue and its picture', async () => {
      const saved = await ws.recipes.save(draft(), {
        image: { kind: 'replace', image: picture() },
      });

      await ws.recipes.remove(saved.uid);

      expect(await ws.store.count('recipes', { includeDeleted: true })).toBe(0);
      expect(await ws.outbox()).toEqual([]);
      expect(await images()).toEqual([]);
    });

    it('a synced recipe is hidden and its deletion queued', async () => {
      const saved = await ws.recipes.save(draft());
      await ws.engine.runCycle();

      await ws.recipes.remove(saved.uid);

      expect(await ws.recipes.list()).toEqual([]);
      expect(await ws.outbox()).toMatchObject([{ type: 'delete', uid: saved.uid, baseVersion: 1 }]);
    });
  });

  describe('recipes of the day', () => {
    const fill = async (count: number) => {
      for (let index = 0; index < count; index += 1) {
        await ws.recipes.save(draft({ name: `Receta ${index + 1}` }));
      }
    };
    const morning = new Date(2026, 11, 8, 9, 0);

    it('shows everything while there are six recipes or fewer', async () => {
      await fill(6);
      expect(await ws.recipes.dailySelection(morning)).toBeNull();
    });

    it('picks six and keeps them for the whole local day, also after a reload', async () => {
      await fill(12);

      const first = await ws.recipes.dailySelection(morning);
      const later = await ws.recipes.dailySelection(new Date(2026, 11, 8, 23, 59), () => 0.99);

      expect(first).toHaveLength(6);
      expect(new Set(first).size).toBe(6);
      expect(later).toEqual(first);
      const row = await ws.store.get<MetaRow<DailySelection>>('meta', META_KEYS.dailyRecipes);
      expect(row?.value.uids).toEqual(first);
    });

    it('picks again the next day', async () => {
      await fill(12);
      const today = await ws.recipes.dailySelection(morning, () => 0);

      const tomorrow = await ws.recipes.dailySelection(new Date(2026, 11, 9, 0, 1), () => 0.999);

      expect(tomorrow).toHaveLength(6);
      expect(tomorrow).not.toEqual(today);
    });

    it('replaces a recipe of the day that was deleted, keeping the rest', async () => {
      await fill(12);
      const first = (await ws.recipes.dailySelection(morning)) ?? [];
      await ws.recipes.remove(first[0] ?? '');

      const next = (await ws.recipes.dailySelection(morning)) ?? [];

      expect(next).toHaveLength(6);
      expect(next).not.toContain(first[0]);
      expect(next).toEqual(expect.arrayContaining(first.slice(1)));
    });
  });
});
