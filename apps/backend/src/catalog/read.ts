import type { CatalogIngredient, CatalogUnit, UnitDimension } from '@despensa/shared';
import { normalizeName } from '@despensa/shared';
import type { Catalog } from '@despensa/types';
import { INGREDIENT_UID, MEAL_TYPE_UID, UNIT_UID } from './models';
import { getCatalogVersion } from './version';

export interface GlobalIngredientRow {
  id: number;
  uid: string;
  name: string;
  nameNormalized: string;
  synonyms: unknown;
}

export interface GlobalUnitRow {
  id: number;
  uid: string;
  name: string;
  nameNormalized: string;
  namePlural: string | null;
  abbreviation: string | null;
  dimension: UnitDimension;
  baseFactorNum: number | null;
  baseFactorDen: number | null;
}

const synonymsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** A global ingredient as GET /catalog and the resolution of a custom one return it. */
export function toCatalogIngredient(row: GlobalIngredientRow): CatalogIngredient {
  return { uid: row.uid, name: row.name, synonyms: synonymsOf(row.synonyms) };
}

/** A global unit as GET /catalog and the resolution of a custom one return it. */
export function toCatalogUnit(row: GlobalUnitRow): CatalogUnit {
  return {
    uid: row.uid,
    name: row.name,
    namePlural: row.namePlural || row.name,
    abbreviation: row.abbreviation || null,
    dimension: row.dimension,
    baseFactor:
      row.baseFactorNum && row.baseFactorDen
        ? { num: row.baseFactorNum, den: row.baseFactorDen }
        : null,
  };
}

/** Global entries clients may pick: merged ones are history, not catalog. */
const GLOBAL_ACTIVE = { scope: 'global', status: 'active', deletedAt: { $null: true } };

export async function listGlobalUnits(): Promise<GlobalUnitRow[]> {
  // Insertion order is the seed order (grouped by dimension); promoted units follow.
  return strapi.db.query(UNIT_UID).findMany({ where: GLOBAL_ACTIVE, orderBy: { id: 'asc' } });
}

/** The whole global catalog (docs/API_SPECIFICATION.md §3). */
export async function readCatalog(): Promise<Catalog> {
  const [catalogVersion, mealTypes, ingredients, units] = await Promise.all([
    getCatalogVersion(),
    strapi.db.query(MEAL_TYPE_UID).findMany({
      select: ['key', 'name', 'sortOrder'],
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }) as Promise<{ key: string; name: string; sortOrder: number }[]>,
    strapi.db.query(INGREDIENT_UID).findMany({
      where: GLOBAL_ACTIVE,
      orderBy: [{ nameNormalized: 'asc' }, { id: 'asc' }],
    }) as Promise<GlobalIngredientRow[]>,
    listGlobalUnits(),
  ]);

  return {
    catalogVersion,
    mealTypes: mealTypes.map(({ key, name, sortOrder }) => ({ key, name, sortOrder })),
    ingredients: ingredients.map(toCatalogIngredient),
    units: units.map(toCatalogUnit),
  };
}

/**
 * Global ingredient a name refers to: by its name or by one of its synonyms,
 * ignoring case, accents and extra spaces.
 */
export async function findGlobalIngredientByName(
  name: string,
): Promise<GlobalIngredientRow | null> {
  const normalized = normalizeName(name);
  const rows: GlobalIngredientRow[] = await strapi.db.query(INGREDIENT_UID).findMany({
    where: {
      ...GLOBAL_ACTIVE,
      $or: [
        { nameNormalized: normalized },
        // A JSON text: the driver would send a JS array as a PostgreSQL array.
        { synonyms: { $jsonSupersetOf: JSON.stringify([normalized]) } },
      ],
    },
    orderBy: { id: 'asc' },
  });
  // An exact name wins over a synonym of another entry.
  return rows.find((row) => row.nameNormalized === normalized) ?? rows[0] ?? null;
}

/** Normalized texts that mean a global unit: its name, its plural and its abbreviation. */
export function unitAliases(unit: Pick<GlobalUnitRow, 'name' | 'namePlural' | 'abbreviation'>) {
  return [unit.name, unit.namePlural, unit.abbreviation]
    .filter((text): text is string => typeof text === 'string' && text !== '')
    .map(normalizeName);
}

/** Global unit a name refers to: "Kilogramo", "kilogramos" and "KG" are the same unit. */
export async function findGlobalUnitByName(name: string): Promise<GlobalUnitRow | null> {
  const normalized = normalizeName(name);
  const units = await listGlobalUnits();
  return (
    units.find((unit) => unit.nameNormalized === normalized) ??
    units.find((unit) => unitAliases(unit).includes(normalized)) ??
    null
  );
}
