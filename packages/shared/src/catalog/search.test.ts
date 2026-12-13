import { describe, expect, it } from 'vitest';
import { INGREDIENT_SEED, UNIT_SEED } from './seed';
import { findEntryByName, indexEntries, searchEntries } from './search';

const ingredients = indexEntries(
  INGREDIENT_SEED.map((ingredient) => ({ ...ingredient, aliases: ingredient.synonyms })),
);
const units = indexEntries(
  UNIT_SEED.map((unit) => ({
    ...unit,
    aliases: [unit.namePlural, ...(unit.abbreviation ? [unit.abbreviation] : [])],
  })),
);
const names = (text: string, limit?: number) =>
  searchEntries(ingredients, text, limit).map((entry) => entry.name);

describe('searchEntries', () => {
  it('ignores case, accents and extra spaces', () => {
    expect(names('AZUCAR')[0]).toBe('Azúcar');
    expect(names('  azúcar   morena ')).toEqual(['Azúcar morena']);
    expect(names('brocoli')).toEqual(['Brócoli']);
  });

  it('puts the exact name first, then prefixes, then other matches', () => {
    const results = names('ajo');
    expect(results[0]).toBe('Ajo');
    expect(results[1]).toBe('Ajonjolí');
    // Matches in the middle of a word come after every prefix match.
    const middle = results.findIndex((name) => !name.toLowerCase().startsWith('ajo'));
    expect(middle === -1 || middle >= 2).toBe(true);
  });

  it('finds an entry through a synonym', () => {
    expect(names('palta')).toEqual(['Aguacate']);
    expect(names('maice')).toEqual(['Fécula de maíz']);
    expect(searchEntries(units, 'kg').map((unit) => unit.name)).toEqual(['Kilogramo']);
    expect(searchEntries(units, 'tazas')[0]?.name).toBe('Taza');
  });

  it('ranks a name match above the same kind of match on a synonym', () => {
    const index = indexEntries([
      { uid: '1', name: 'Tomate verde', aliases: ['tomatillo'] },
      { uid: '2', name: 'Jitomate', aliases: ['tomate', 'tomate rojo'] },
      { uid: '3', name: 'Tomate', aliases: [] },
    ]);
    expect(searchEntries(index, 'tomate').map((entry) => entry.uid)).toEqual(['3', '2', '1']);
  });

  it('respects the limit and returns nothing for an empty text', () => {
    expect(names('a', 5)).toHaveLength(5);
    expect(names('')).toEqual([]);
    expect(names('   ')).toEqual([]);
    expect(names('zzzz')).toEqual([]);
  });
});

describe('findEntryByName', () => {
  it('resolves a typed name to the existing entry by name or synonym', () => {
    expect(findEntryByName(ingredients, ' AZUCAR ')?.name).toBe('Azúcar');
    expect(findEntryByName(ingredients, 'Palta')?.name).toBe('Aguacate');
    expect(findEntryByName(units, 'KG')?.name).toBe('Kilogramo');
    expect(findEntryByName(units, 'cucharadas')?.name).toBe('Cucharada');
  });

  it('does not match partial names', () => {
    expect(findEntryByName(ingredients, 'azu')).toBeUndefined();
    expect(findEntryByName(ingredients, 'epazote fresco del huerto')).toBeUndefined();
    expect(findEntryByName(ingredients, '')).toBeUndefined();
  });

  it('prefers the entry whose own name matches over one that has it as a synonym', () => {
    const index = indexEntries([
      { uid: '2', name: 'Jitomate', aliases: ['tomate'] },
      { uid: '3', name: 'Tomate', aliases: [] },
    ]);
    expect(findEntryByName(index, 'tomate')?.uid).toBe('3');
  });
});
