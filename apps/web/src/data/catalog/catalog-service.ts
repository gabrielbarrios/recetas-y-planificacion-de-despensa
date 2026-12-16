import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_SEED,
  META_KEYS,
  UNIT_SEED,
  type LocalStore,
  type MetaRow,
  type TableName,
  type Unsubscribe,
} from '@despensa/shared';
import type { ApiItem, Catalog } from '@despensa/types';
import { catalogSchema } from '@despensa/validation';
import type { ApiClient } from '../api/client';
import type { LocalIngredient, LocalMealType, LocalUnit } from '../local/records';

/** The catalog is asked for again once the local copy is this old (OFFLINE_STRATEGY §2). */
export const CATALOG_MAX_AGE_MS = 15 * 24 * 60 * 60 * 1000;

const TABLES: TableName[] = ['mealTypes', 'units', 'ingredients', 'meta'];

export type CatalogRefreshResult = 'fresh' | 'not-modified' | 'updated';

export interface CatalogServiceOptions {
  store: LocalStore;
  api: Pick<ApiClient, 'request'>;
  now?: () => Date;
}

/**
 * Global catalog on the device: meal types, units and ingredients. It starts
 * from the seed bundled with the app, so everything works offline from the
 * first start, and is replaced from `GET /catalog` at sign-in and then at most
 * every 15 days. The user's own ingredients and units live in the same tables
 * and are never touched here: they travel through the change feed.
 */
export class CatalogService {
  private readonly store: LocalStore;
  private readonly api: Pick<ApiClient, 'request'>;
  private readonly now: () => Date;
  private refreshing: Promise<CatalogRefreshResult> | null = null;

  constructor(options: CatalogServiceOptions) {
    this.store = options.store;
    this.api = options.api;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Writes the bundled catalog the first time an account is opened on this
   * device, and again when the app brings a newer one than the device has
   * (a new meal type such as "Complemento" shows up without waiting for the
   * next fetch). A catalog from the server at least as new is left alone.
   */
  async seed(): Promise<boolean> {
    return this.store.transaction(TABLES, async (tx) => {
      const version = await tx.get<MetaRow<number>>('meta', META_KEYS.catalogVersion);
      if (typeof version?.value === 'number' && version.value >= CATALOG_SEED_VERSION) {
        return false;
      }
      await this.replaceGlobals(tx, {
        catalogVersion: CATALOG_SEED_VERSION,
        mealTypes: [...MEAL_TYPE_SEED],
        units: [...UNIT_SEED],
        ingredients: INGREDIENT_SEED.map((item) => ({ ...item, synonyms: [...item.synonyms] })),
      });
      return true;
    });
  }

  /** True when the catalog was never fetched or the last fetch is older than 15 days. */
  async isStale(): Promise<boolean> {
    const fetchedAt = await this.store.get<MetaRow<string>>('meta', META_KEYS.catalogFetchedAt);
    const time = typeof fetchedAt?.value === 'string' ? Date.parse(fetchedAt.value) : Number.NaN;
    return Number.isNaN(time) || this.now().getTime() - time >= CATALOG_MAX_AGE_MS;
  }

  /**
   * Asks the server for the catalog when the local copy is stale, or always
   * with `force` (sign-in). Throws what the API client throws: the caller
   * decides whether a failure matters (it never does offline).
   */
  refresh(options: { force?: boolean } = {}): Promise<CatalogRefreshResult> {
    this.refreshing ??= this.runRefresh(options.force === true).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Same as `refresh()`, for callers that have nothing to do with a failure. */
  async refreshQuietly(options: { force?: boolean } = {}): Promise<CatalogRefreshResult | null> {
    try {
      return await this.refresh(options);
    } catch {
      return null; // offline or server trouble: the local catalog keeps working
    }
  }

  observeMealTypes(onChange: (mealTypes: LocalMealType[]) => void): Unsubscribe {
    return this.store.observe<LocalMealType>('mealTypes', { orderBy: 'sortOrder' }, onChange);
  }

  // ---------------------------------------------------------------------------

  private async runRefresh(force: boolean): Promise<CatalogRefreshResult> {
    if (!force && !(await this.isStale())) return 'fresh';
    const version = await this.store.get<MetaRow<number>>('meta', META_KEYS.catalogVersion);
    const since = typeof version?.value === 'number' ? version.value : undefined;

    // 304 comes back as an empty answer: the local copy is current.
    const response = await this.api.request<ApiItem<Catalog> | undefined>('GET', '/catalog', {
      query: { since },
    });
    const fetchedAt = this.now().toISOString();
    if (response === undefined) {
      await this.store.put<MetaRow<string>>('meta', {
        key: META_KEYS.catalogFetchedAt,
        value: fetchedAt,
      });
      return 'not-modified';
    }

    const catalog = catalogSchema.parse(response.data);
    await this.store.transaction(TABLES, async (tx) => {
      await this.replaceGlobals(tx, catalog);
      await tx.put<MetaRow<string>>('meta', { key: META_KEYS.catalogFetchedAt, value: fetchedAt });
    });
    return 'updated';
  }

  /** Replaces every global row; custom rows are left exactly as they are. */
  private async replaceGlobals(tx: LocalStore, catalog: Catalog): Promise<void> {
    const mealTypes = new Set(catalog.mealTypes.map((mealType) => mealType.key));
    for (const row of await tx.query<LocalMealType>('mealTypes')) {
      if (!mealTypes.has(row.uid)) await tx.delete('mealTypes', row.uid);
    }
    for (const mealType of catalog.mealTypes) {
      await tx.put<LocalMealType>('mealTypes', { ...mealType, uid: mealType.key });
    }

    const units = new Set(catalog.units.map((unit) => unit.uid));
    for (const row of await tx.query<LocalUnit>('units', { where: { scope: 'global' } })) {
      if (!units.has(row.uid)) await tx.delete('units', row.uid);
    }
    for (const unit of catalog.units) {
      await tx.put<LocalUnit>('units', { ...unit, scope: 'global', deletedAt: null });
    }

    const ingredients = new Set(catalog.ingredients.map((ingredient) => ingredient.uid));
    for (const row of await tx.query<LocalIngredient>('ingredients', {
      where: { scope: 'global' },
    })) {
      if (!ingredients.has(row.uid)) await tx.delete('ingredients', row.uid);
    }
    for (const ingredient of catalog.ingredients) {
      await tx.put<LocalIngredient>('ingredients', {
        ...ingredient,
        scope: 'global',
        deletedAt: null,
      });
    }

    await tx.put<MetaRow<number>>('meta', {
      key: META_KEYS.catalogVersion,
      value: catalog.catalogVersion,
    });
  }
}
