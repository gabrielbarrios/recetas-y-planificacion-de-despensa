import type { Core } from '@strapi/strapi';
import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_SEED,
  UNIT_SEED,
  normalizeName,
} from '@despensa/shared';
import { BOOTSTRAP_LOCK_KEY } from '../bootstrap/permissions';
import type { SqlExecutor } from '../sync/sync-state';
import { INGREDIENT_UID, MEAL_TYPE_UID, UNIT_UID } from './models';
import { markSeedApplied, readCatalogState } from './version';

interface GlobalRow {
  id: number;
  uid: string;
  nameNormalized: string;
}

/** Normalized, de-duplicated synonyms that are not the name itself. */
export function normalizeSynonyms(name: string, synonyms: readonly string[]): string[] {
  const own = normalizeName(name);
  return [...new Set(synonyms.map(normalizeName))].filter(
    (synonym) => synonym !== '' && synonym !== own,
  );
}

/**
 * Creates or updates the global rows of one catalog from the seed, matching
 * by `uid`. Rows with scope `custom` are never read or written. A seed entry
 * whose name is already taken by another global row (one promoted from
 * moderation) is skipped: the existing row keeps serving that name.
 */
async function seedGlobals(
  app: Core.Strapi,
  contentType: string,
  entries: { uid: string; name: string; attributes: Record<string, unknown> }[],
): Promise<void> {
  const query = app.db.query(contentType);
  const existing: GlobalRow[] = await query.findMany({
    select: ['id', 'uid', 'nameNormalized'],
    where: { scope: 'global' },
  });
  const byUid = new Map(existing.map((row) => [row.uid, row]));
  const uidByName = new Map(existing.map((row) => [row.nameNormalized, row.uid]));

  for (const entry of entries) {
    const nameNormalized = normalizeName(entry.name);
    const holder = uidByName.get(nameNormalized);
    if (holder && holder !== entry.uid) {
      app.log.warn(
        `Catalog seed: "${entry.name}" (${entry.uid}) skipped, the name belongs to ${holder}`,
      );
      continue;
    }

    const data = { ...entry.attributes, name: entry.name, nameNormalized };
    const current = byUid.get(entry.uid);
    if (current) {
      await query.update({ where: { id: current.id }, data });
    } else {
      await query.create({
        data: {
          ...data,
          uid: entry.uid,
          scope: 'global',
          status: 'active',
          version: 1,
          changeSeq: 0,
          publishedAt: new Date(),
        },
      });
    }
    uidByName.set(nameNormalized, entry.uid);
  }
}

async function seedMealTypes(app: Core.Strapi): Promise<void> {
  const query = app.db.query(MEAL_TYPE_UID);
  const existing: { id: number; key: string }[] = await query.findMany({ select: ['id', 'key'] });
  const byKey = new Map(existing.map((row) => [row.key, row.id]));

  for (const { key, name, sortOrder } of MEAL_TYPE_SEED) {
    const id = byKey.get(key);
    if (id) await query.update({ where: { id }, data: { name, sortOrder } });
    else await query.create({ data: { key, name, sortOrder, publishedAt: new Date() } });
  }
}

/**
 * Brings the global catalog in line with the seed of @despensa/shared. It
 * does nothing unless CATALOG_SEED_VERSION differs from the version stored
 * with the last run, so restarts neither duplicate nor rewrite anything.
 * Entries are matched by their stable identifiers (uid, meal type key) and
 * nothing is ever deleted: an entry dropped from the seed stays in the
 * database, because recipes may point at it.
 */
export async function seedCatalog(app: Core.Strapi): Promise<void> {
  await app.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await trx.raw('SELECT pg_advisory_xact_lock(?)', [BOOTSTRAP_LOCK_KEY]);

    const state = await readCatalogState(app);
    if (state?.seedVersion === CATALOG_SEED_VERSION) return;

    await seedMealTypes(app);
    await seedGlobals(
      app,
      UNIT_UID,
      UNIT_SEED.map((unit) => ({
        uid: unit.uid,
        name: unit.name,
        attributes: {
          namePlural: unit.namePlural,
          abbreviation: unit.abbreviation,
          dimension: unit.dimension,
          baseFactorNum: unit.baseFactor?.num ?? null,
          baseFactorDen: unit.baseFactor?.den ?? null,
        },
      })),
    );
    await seedGlobals(
      app,
      INGREDIENT_UID,
      INGREDIENT_SEED.map((ingredient) => ({
        uid: ingredient.uid,
        name: ingredient.name,
        attributes: { synonyms: normalizeSynonyms(ingredient.name, ingredient.synonyms) },
      })),
    );

    const catalogVersion = await markSeedApplied(app);
    app.log.info(
      `Catalog seed ${CATALOG_SEED_VERSION} applied (${MEAL_TYPE_SEED.length} meal types, ` +
        `${UNIT_SEED.length} units, ${INGREDIENT_SEED.length} ingredients); catalogVersion ${catalogVersion}`,
    );
  });
}
