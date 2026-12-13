import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';

describe('ingredients and units repositories', () => {
  let ws: TestWorkspace;

  beforeEach(async () => {
    ws = createTestWorkspace();
    await ws.catalog.seed();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  const createIngredient = (name: string) =>
    ws.store.transaction(ws.ingredients.tables, (tx) => ws.ingredients.resolveWithin(tx, { name }));
  const createUnit = (name: string) =>
    ws.store.transaction(ws.units.tables, (tx) => ws.units.resolveWithin(tx, { name }));

  describe('search', () => {
    it('ignores case and accents and lists prefix matches first', async () => {
      const names = (await ws.ingredients.search('CEBOLLA')).map((item) => item.name);
      expect(names.slice(0, 2)).toEqual(['Cebolla', 'Cebolla morada']);

      const accented = await ws.ingredients.search('limon');
      expect(accented[0]?.name).toBe('Limón');

      const inner = (await ws.ingredients.search('morada')).map((item) => item.name);
      expect(inner).toContain('Cebolla morada');
      const prefixFirst = (await ws.ingredients.search('mo')).map((item) => item.name);
      expect(prefixFirst.indexOf('Mostaza')).toBeLessThan(prefixFirst.indexOf('Cebolla morada'));
    });

    it('finds an ingredient by a synonym', async () => {
      expect((await ws.ingredients.search('palta')).map((item) => item.name)).toContain('Aguacate');
      expect((await ws.ingredients.findByName('  PALTA '))?.name).toBe('Aguacate');
    });

    it('finds a unit by its plural or its abbreviation', async () => {
      expect((await ws.units.findByName('tazas'))?.name).toBe('Taza');
      expect((await ws.units.findByName('g'))?.name).toBe('Gramo');
      expect((await ws.units.search('gra'))[0]?.name).toBe('Gramo');
    });

    it('includes the entries the user created', async () => {
      await createIngredient('Chile de mi huerto');

      const found = await ws.ingredients.search('chile de mi');
      expect(found[0]).toMatchObject({ name: 'Chile de mi huerto', scope: 'custom' });
    });
  });

  describe('creating by name', () => {
    it('a name that is a global entry or one of its synonyms selects that entry', async () => {
      const byName = await createIngredient('aguacate');
      const bySynonym = await createIngredient('Palta');

      expect(byName).toMatchObject({ name: 'Aguacate', scope: 'global' });
      expect(bySynonym.uid).toBe(byName.uid);
      expect(await ws.outbox()).toEqual([]);
    });

    it('a new name creates a custom entry and queues it', async () => {
      const created = await createIngredient('  Chile   de mi huerto ');

      expect(created).toMatchObject({ name: 'Chile de mi huerto', scope: 'custom' });
      expect(await ws.outbox()).toMatchObject([
        {
          entity: 'ingredient',
          uid: created.uid,
          type: 'upsert',
          baseVersion: 0,
          payload: { name: 'Chile de mi huerto' },
        },
      ]);
    });

    it('typing the name of an own entry again reuses it', async () => {
      const first = await createUnit('Manojito');
      const second = await createUnit('MANOJITO');

      expect(second.uid).toBe(first.uid);
      expect(await ws.outbox()).toHaveLength(1);
      expect(first).toMatchObject({ dimension: 'other', baseFactor: null, scope: 'custom' });
    });

    it('rejects a name longer than the limit', async () => {
      await expect(createUnit('x'.repeat(41))).rejects.toThrow();
      expect(await ws.outbox()).toEqual([]);
    });
  });
});
