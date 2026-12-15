import type { Plan, Recipe, ShoppingListItem, ShoppingListWithItems } from '@despensa/types';
import { allChanges, call, type ApiResponse, type Change } from './api';
import { uuid } from './ids';
import { createPlan, meal } from './plans';
import { createRecipe } from './recipes';

// ---------------------------------------------------------------------------
// Shopping lists (API_SPECIFICATION §7)
// ---------------------------------------------------------------------------

export const LIST_KEYS = [
  'deletedAt',
  'generatedAt',
  'planUid',
  'share',
  'uid',
  'updatedAt',
  'version',
];
export const LIST_WITH_ITEMS_KEYS = [...LIST_KEYS, 'items'].sort();

export const ITEM_KEYS = [
  'checked',
  'checkedAt',
  'checkedBy',
  'deletedAt',
  'excluded',
  'ingredientName',
  'ingredientUid',
  'listUid',
  'origin',
  'quantity',
  'sortOrder',
  'sources',
  'storeName',
  'storeUid',
  'unitName',
  'unitUid',
  'uid',
  'updatedAt',
  'version',
].sort();

export const SOURCE_KEYS = [
  'date',
  'mealType',
  'quantityText',
  'recipeName',
  'recipeUid',
  'unitName',
];

export const PLAN_DAY = '2026-12-07';

/** A moment `minutes` after a fixed instant, as the client would send it. */
export const at = (minutes: number): string =>
  new Date(Date.UTC(2026, 11, 10, 10, 0, 0) + minutes * 60_000).toISOString();

export interface ListMeta {
  resolvedTo: string;
  existingUid: string;
}

export interface ListWriteOptions {
  uid?: string;
  opId?: string | null;
  baseVersion?: number;
}

export type ListResponse = ApiResponse<{ data: ShoppingListWithItems; meta?: ListMeta }> & {
  uid: string;
  opId: string;
};

/** PUT /shopping-lists/:uid with fresh ids unless given. `data` is sent verbatim. */
export async function putList(
  token: string | null,
  data: unknown,
  options: ListWriteOptions = {},
): Promise<ListResponse> {
  const uid = options.uid ?? uuid();
  const opId = options.opId === undefined ? uuid() : options.opId;
  const response = await call<{ data: ShoppingListWithItems; meta?: ListMeta }>(
    'PUT',
    `/shopping-lists/${uid}`,
    {
      token,
      ...(opId ? { opId } : {}),
      body: { baseVersion: options.baseVersion ?? 0, data },
    },
  );
  return { ...response, uid, opId: opId ?? '' };
}

/** PATCH /shopping-list-items/:uid. `data` is sent verbatim. */
export const patchItem = (
  token: string | null,
  uid: string,
  data: unknown,
  opId: string | null = uuid(),
) =>
  call<{ data: ShoppingListItem }>('PATCH', `/shopping-list-items/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    body: { data },
  });

export const mark = (checked: boolean, minutes: number) => ({ checked, checkedAt: at(minutes) });

export const source = (
  recipe: { uid: string; name: string },
  overrides: Record<string, unknown> = {},
) => ({
  recipeUid: recipe.uid,
  recipeName: recipe.name,
  date: PLAN_DAY,
  mealType: 'comida',
  quantityText: '1 1/2',
  unitName: 'Taza',
  ...overrides,
});

/**
 * A valid product coming from that recipe; override what the test is about.
 * It leaves `origin` and `excluded` out, as a client older than them does.
 */
export function itemData(
  recipe: { uid: string; name: string },
  overrides: Record<string, unknown> = {},
): Record<string, unknown> & { uid: string } {
  return {
    uid: uuid(),
    ingredientUid: uuid(),
    ingredientName: 'Arroz',
    quantity: { num: 3, den: 2 },
    unitUid: uuid(),
    unitName: 'Taza',
    storeUid: null,
    storeName: null,
    sources: [source(recipe)],
    sortOrder: 0,
    ...overrides,
  };
}

/** A product added by hand while reviewing the pantry: no recipe behind it. */
export const manualItemData = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> & { uid: string } => ({
  uid: uuid(),
  ingredientUid: uuid(),
  ingredientName: 'Pimienta',
  quantity: { num: 50, den: 1 },
  unitUid: uuid(),
  unitName: 'Gramo',
  storeUid: null,
  storeName: null,
  origin: 'manual',
  excluded: false,
  sources: [],
  sortOrder: 0,
  ...overrides,
});

export const listData = (
  planUid: string,
  items: unknown[] = [],
  overrides: Record<string, unknown> = {},
) => ({ planUid, generatedAt: at(0), items, ...overrides });

export interface Kitchen {
  recipe: Recipe;
  plan: Plan;
}

/** A recipe of the user and a one-day plan that uses it. */
export async function createKitchen(token: string, recipeName = 'Arroz rojo'): Promise<Kitchen> {
  const recipe = await createRecipe(token, { name: recipeName });
  const plan = await createPlan(token, { meals: [meal(PLAN_DAY, 'comida', recipe.uid)] });
  return { recipe, plan };
}

/** Saves a list and fails loudly when the API does not answer 201. */
export async function createList(
  token: string,
  planUid: string,
  items: unknown[],
): Promise<ShoppingListWithItems> {
  const response = await putList(token, listData(planUid, items));
  if (response.status !== 201)
    throw new Error(`Could not create list: ${response.status} ${response.text}`);
  return response.body.data;
}

/** The user's whole feed, by uid. */
export async function feedByUid(token: string, cursor = 0): Promise<Map<string, Change>> {
  const { changes } = await allChanges(token, 200, cursor);
  return new Map(changes.map((change) => [change.uid, change]));
}
