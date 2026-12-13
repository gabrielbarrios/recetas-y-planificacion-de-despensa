import type { UnitData } from '@despensa/types';
import { unitDataSchema } from '@despensa/validation';
import type { LocalUnit, UnitEntry } from '../local/records';
import { CatalogRepository } from './catalog-repository';
import type { SyncedRepositoryOptions } from './synced-repository';

export type UnitOption = UnitEntry & { aliases: string[] };

/**
 * Measurement units: the global catalog plus the user's own, which have no
 * dimension and never convert (DATABASE.md "measurement-unit").
 */
export class UnitsRepository extends CatalogRepository<UnitData, LocalUnit, UnitOption> {
  constructor(options: Omit<SyncedRepositoryOptions, 'entity'>) {
    super({ ...options, entity: 'unit' });
  }

  protected toEntry(row: LocalUnit): UnitOption {
    const namePlural = row.namePlural ?? null;
    const abbreviation = row.abbreviation ?? null;
    return {
      uid: row.uid,
      name: row.name,
      namePlural,
      abbreviation,
      dimension: row.dimension ?? 'other',
      baseFactor: row.baseFactor ?? null,
      scope: row.scope,
      // The plural and the abbreviation find the unit too: "tazas", "kg".
      aliases: [namePlural, abbreviation].filter((alias): alias is string => Boolean(alias)),
    };
  }

  protected parseNew(name: string): UnitData {
    return unitDataSchema.parse({ name });
  }
}
