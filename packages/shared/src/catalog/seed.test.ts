import { describe, expect, it } from 'vitest';
import { isValidFraction, reduceFraction } from '../domain/quantity';
import { normalizeName } from '../text';
import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_KEYS,
  MEAL_TYPE_SEED,
  UNIT_SEED,
} from './seed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

describe('catalog seed', () => {
  it('has a positive integer version', () => {
    expect(Number.isInteger(CATALOG_SEED_VERSION)).toBe(true);
    expect(CATALOG_SEED_VERSION).toBeGreaterThan(0);
  });

  it('holds the meal types ordered by time of day (Q-11), Complemento last', () => {
    expect(MEAL_TYPE_SEED.map((mealType) => mealType.key)).toEqual([
      'desayuno',
      'almuerzo',
      'brunch',
      'comida',
      'merienda',
      'cena',
      'recena',
      'colacion',
      'postre',
      'botana',
      'complemento',
    ]);
    expect(MEAL_TYPE_SEED.map((mealType) => mealType.sortOrder)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(MEAL_TYPE_KEYS).toEqual(MEAL_TYPE_SEED.map((mealType) => mealType.key));
    expect(duplicates(MEAL_TYPE_SEED.map((mealType) => normalizeName(mealType.name)))).toEqual([]);
  });

  it('holds 29 units and 186 ingredients', () => {
    expect(UNIT_SEED).toHaveLength(29);
    expect(INGREDIENT_SEED).toHaveLength(186);
  });

  it('gives every entry a unique, lower-case UUID', () => {
    const uids = [...UNIT_SEED, ...INGREDIENT_SEED].map((entry) => entry.uid);
    for (const uid of uids) expect(uid).toMatch(UUID);
    expect(duplicates(uids)).toEqual([]);
  });

  it('has no two units with the same normalized name, plural or abbreviation', () => {
    expect(duplicates(UNIT_SEED.map((unit) => normalizeName(unit.name)))).toEqual([]);
    expect(duplicates(UNIT_SEED.map((unit) => normalizeName(unit.namePlural)))).toEqual([]);
    const abbreviations = UNIT_SEED.flatMap((unit) =>
      unit.abbreviation ? [normalizeName(unit.abbreviation)] : [],
    );
    expect(duplicates(abbreviations)).toEqual([]);
    // A name never doubles as the abbreviation or plural of another unit.
    const names = new Set(UNIT_SEED.map((unit) => normalizeName(unit.name)));
    for (const unit of UNIT_SEED) {
      if (normalizeName(unit.namePlural) !== normalizeName(unit.name)) {
        expect(names.has(normalizeName(unit.namePlural))).toBe(false);
      }
      if (unit.abbreviation) expect(names.has(normalizeName(unit.abbreviation))).toBe(false);
    }
  });

  it('gives convertible units a valid reduced factor and the others none', () => {
    for (const unit of UNIT_SEED) {
      expect(unit.name.trim()).toBe(unit.name);
      expect(unit.namePlural).not.toBe('');
      if (unit.dimension === 'other') {
        expect(unit.baseFactor, unit.name).toBeNull();
      } else {
        expect(unit.baseFactor, unit.name).not.toBeNull();
        expect(isValidFraction(unit.baseFactor!), unit.name).toBe(true);
        expect(reduceFraction(unit.baseFactor!), unit.name).toEqual(unit.baseFactor);
      }
    }
  });

  it('has exactly one base unit (factor 1) per convertible dimension, named as documented', () => {
    const bases = UNIT_SEED.filter(
      (unit) => unit.baseFactor?.num === 1 && unit.baseFactor.den === 1,
    );
    expect(bases.filter((unit) => unit.dimension === 'mass').map((unit) => unit.name)).toEqual([
      'Gramo',
    ]);
    expect(bases.filter((unit) => unit.dimension === 'volume').map((unit) => unit.name)).toEqual([
      'Mililitro',
    ]);
    // Pieza and Unidad are both worth one piece (DATABASE.md).
    expect(bases.filter((unit) => unit.dimension === 'count').map((unit) => unit.name)).toEqual([
      'Pieza',
      'Unidad',
    ]);
  });

  it('has no two ingredients sharing a normalized name or synonym', () => {
    const texts = INGREDIENT_SEED.flatMap((ingredient) => [
      normalizeName(ingredient.name),
      ...ingredient.synonyms,
    ]);
    expect(duplicates(texts)).toEqual([]);
  });

  it('stores synonyms already normalized and never empty', () => {
    for (const ingredient of INGREDIENT_SEED) {
      expect(ingredient.name.trim()).toBe(ingredient.name);
      expect(ingredient.name).not.toBe('');
      for (const synonym of ingredient.synonyms) {
        expect(synonym, ingredient.name).not.toBe('');
        expect(normalizeName(synonym), ingredient.name).toBe(synonym);
      }
    }
  });
});
