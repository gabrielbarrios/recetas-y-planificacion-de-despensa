import {
  SyncEngine,
  parseQuantity,
  type LocalStore,
  type OutboxOperation,
  type Quantity,
} from '@despensa/shared';
import { createInMemoryLocks } from '@/platform';
import { ApiClient } from '@/data/api/client';
import { PublicRecipesApi } from '@/data/api/public-recipes-api';
import { SharedListsApi } from '@/data/api/shared-lists-api';
import { SharedRecipesApi } from '@/data/api/shared-recipes-api';
import { CatalogService } from '@/data/catalog/catalog-service';
import { DexieLocalStore } from '@/data/local/dexie-store';
import { RecipeCopies } from '@/data/recipes/recipe-copies';
import { RecipeSharing } from '@/data/recipes/recipe-sharing';
import { IngredientsRepository } from '@/data/repositories/ingredients-repository';
import { PlanDraftsRepository } from '@/data/repositories/plan-drafts-repository';
import { PlansRepository } from '@/data/repositories/plans-repository';
import { ShoppingListsRepository } from '@/data/repositories/shopping-lists-repository';
import {
  RecipesRepository,
  type RecipeDraft,
  type RecipeDraftIngredient,
} from '@/data/repositories/recipes-repository';
import { StoresRepository } from '@/data/repositories/stores-repository';
import { UnitsRepository } from '@/data/repositories/units-repository';
import { PublicRecipeSearch } from '@/data/search/public-recipe-search';
import { ListSharing } from '@/data/shopping/list-sharing';
import { createHttpSyncTransport } from '@/data/sync/http-transport';
import { createFakeServer, type FakeServer } from './fake-server';

let counter = 0;

/** The data layer of one account wired to the fake server, as the session manager wires it. */
export function createTestWorkspace(
  options: {
    server?: FakeServer;
    now?: () => Date;
    databaseName?: string;
    /** Use another adapter (the in-memory one keeps Blobs intact under jsdom). */
    store?: LocalStore;
    /** Debounce of the name search of Buscar (400 ms in the app). */
    searchDebounceMs?: number;
  } = {},
) {
  const server = options.server ?? createFakeServer();
  const api = new ApiClient({
    baseUrl: 'http://api.test/api',
    fetch: server.fetch,
    runExclusive: createInMemoryLocks(),
    refreshTokens: {
      mode: 'cookie',
      load: async () => null,
      save: async () => undefined,
      clear: async () => undefined,
    },
  });
  api.setAccessToken(server.validToken);

  counter += 1;
  const databaseName = options.databaseName ?? `despensa-test-${Date.now()}-${counter}`;
  const store: LocalStore = options.store ?? new DexieLocalStore(databaseName);
  const onLocalChange = () => undefined;
  const stores = new StoresRepository({ store, onLocalChange });
  const ingredients = new IngredientsRepository({ store, onLocalChange });
  const units = new UnitsRepository({ store, onLocalChange });
  const shoppingLists = new ShoppingListsRepository({
    store,
    onLocalChange,
    catalog: { ingredients, units, stores },
    username: 'tester',
  });
  const engine = new SyncEngine(store, createHttpSyncTransport(api), {
    resolveConflict: shoppingLists.resolveConflict,
  });
  const catalog = new CatalogService({ store, api, now: options.now });
  const recipes = new RecipesRepository({
    store,
    onLocalChange,
    ingredients,
    units,
    stores,
    username: 'tester',
  });
  const plans = new PlansRepository({ store, onLocalChange, shoppingLists });
  const planDrafts = new PlanDraftsRepository({ store });
  const publicRecipes = new PublicRecipesApi(api);
  const sharedLists = new SharedListsApi(api);
  const sharedRecipes = new SharedRecipesApi(api);
  const recipeCopies = new RecipeCopies({ api: publicRecipes, shared: sharedRecipes, recipes });
  const recipeSharing = new RecipeSharing({ api: sharedRecipes, recipes });
  const listSharing = new ListSharing({ api: sharedLists, shoppingLists });
  const publicSearch = new PublicRecipeSearch({
    api: publicRecipes,
    store,
    now: options.now,
    debounceMs: options.searchDebounceMs,
  });

  return {
    server,
    api,
    store,
    /** Name of the Dexie database, to open it again as a restarted app would. */
    databaseName,
    engine,
    catalog,
    stores,
    ingredients,
    units,
    recipes,
    recipeCopies,
    listSharing,
    recipeSharing,
    sharedRecipes,
    sharedLists,
    plans,
    shoppingLists,
    planDrafts,
    publicRecipes,
    publicSearch,
    outbox: () => store.query<OutboxOperation>('outbox', { orderBy: 'createdAt' }),
  };
}

export type TestWorkspace = ReturnType<typeof createTestWorkspace>;

export function quantity(text: string): Quantity {
  const parsed = parseQuantity(text);
  if (!parsed.ok) throw new Error(`Bad quantity in a test: ${text}`);
  return parsed.value;
}

export function line(
  ingredient: string,
  amount: string,
  unit: string,
  store: string | null = null,
): RecipeDraftIngredient {
  return {
    ingredient: { name: ingredient },
    quantity: quantity(amount),
    unit: { name: unit },
    store: store ? { name: store } : null,
  };
}

export function draft(overrides: Partial<RecipeDraft> = {}): RecipeDraft {
  return {
    name: 'Guacamole',
    visibility: 'private',
    servings: 4,
    mealTypes: ['cena'],
    durationMinutes: 15,
    difficulty: 'easy',
    cost: 'low',
    ingredients: [line('Aguacate', '2', 'Pieza')],
    steps: [{ text: 'Machaca el aguacate.' }],
    ...overrides,
  };
}

/** A small picture as the uploader would hand it over. */
export function picture(bytes = 2048, contentType = 'image/webp') {
  return {
    blob: new Blob([new Uint8Array(bytes)], { type: contentType }),
    contentType,
    width: 1600,
    height: 1200,
  };
}
