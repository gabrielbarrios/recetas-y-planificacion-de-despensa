import { unitDataSchema } from '@despensa/validation';
import type { CustomUnit } from '@despensa/types';
import { UNITS_TABLE, UNIT_UID } from '../../catalog/models';
import { findGlobalUnitByName, toCatalogUnit } from '../../catalog/read';
import { commonFields, type SyncedRow } from '../synced-resource';
import { customCatalogEntity, mergedIntoUid } from './custom-catalog';

export function serializeCustomUnit(row: SyncedRow): CustomUnit {
  return {
    ...commonFields(row),
    name: String(row.name),
    namePlural: typeof row.namePlural === 'string' && row.namePlural !== '' ? row.namePlural : null,
    scope: 'custom',
    mergedIntoUid: mergedIntoUid(row),
  };
}

/**
 * Custom units of a user (docs/API_SPECIFICATION.md §3). They are always
 * `dimension: other` without a factor: a custom unit never converts.
 */
export const unitEntity = customCatalogEntity({
  entity: 'unit',
  contentType: UNIT_UID,
  table: UNITS_TABLE,
  dataSchema: unitDataSchema,
  recipeColumn: 'unit_id',
  messages: {
    duplicate: 'Ya tienes una unidad con ese nombre.',
    inUse: 'No se puede eliminar: alguna de tus recetas usa esta unidad.',
  },
  async findGlobal(name) {
    const row = await findGlobalUnitByName(name);
    return row ? toCatalogUnit(row) : null;
  },
  attributes: (data) => ({
    namePlural: data.namePlural,
    abbreviation: null,
    dimension: 'other',
    baseFactorNum: null,
    baseFactorDen: null,
  }),
  serialize: serializeCustomUnit,
});
