import type { Core } from '@strapi/strapi';
import { CATALOG_SEED_VERSION } from '@despensa/shared';

interface CatalogState {
  /** CATALOG_SEED_VERSION last applied to the database. */
  seedVersion: number;
  /** Version of the global catalog as clients see it. Only ever grows. */
  catalogVersion: number;
}

const stateStore = (app: Core.Strapi) =>
  app.store({ type: 'api', name: 'despensa', key: 'catalog' });

function parseState(value: unknown): CatalogState | null {
  const state = (value ?? {}) as Partial<CatalogState>;
  return Number.isSafeInteger(state.seedVersion) && Number.isSafeInteger(state.catalogVersion)
    ? { seedVersion: Number(state.seedVersion), catalogVersion: Number(state.catalogVersion) }
    : null;
}

export async function readCatalogState(app: Core.Strapi = strapi): Promise<CatalogState | null> {
  return parseState(await stateStore(app).get({}));
}

/**
 * Version of the global catalog (docs/API_SPECIFICATION.md §3). It starts at
 * the seed version and grows by one with every later change to global data
 * (a new seed, a promotion from moderation). 0 only before the first seed.
 */
export async function getCatalogVersion(app: Core.Strapi = strapi): Promise<number> {
  return (await readCatalogState(app))?.catalogVersion ?? 0;
}

/** Records that the seed in the code was applied. Call inside the transaction that applied it. */
export async function markSeedApplied(app: Core.Strapi): Promise<number> {
  const previous = await readCatalogState(app);
  const catalogVersion = previous
    ? Math.max(previous.catalogVersion + 1, CATALOG_SEED_VERSION)
    : CATALOG_SEED_VERSION;
  await stateStore(app).set({ value: { seedVersion: CATALOG_SEED_VERSION, catalogVersion } });
  return catalogVersion;
}

/**
 * Every change to global catalog data outside the seed must call this in the
 * same transaction, so devices notice and download the catalog again.
 */
export async function bumpCatalogVersion(app: Core.Strapi = strapi): Promise<number> {
  const previous = await readCatalogState(app);
  if (!previous) throw new Error('The catalog was never seeded');
  const catalogVersion = previous.catalogVersion + 1;
  await stateStore(app).set({ value: { ...previous, catalogVersion } });
  return catalogVersion;
}
