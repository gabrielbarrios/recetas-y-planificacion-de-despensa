import path from 'node:path';
import { INGREDIENT_SEED, UNIT_SEED } from '@despensa/shared';
import type { Recipe } from '@despensa/types';
import type { Locator, Page } from '@playwright/test';
import { API_URL } from '../../support/env';
import { uuid } from '../../support/ids';
import { expect, syncIndicator, type ApiUser } from './app';

/** Real image files shared with the API suite (800 x 600 unless the name says otherwise). */
export const fixturePath = (name: string): string =>
  path.resolve(import.meta.dirname, '../../fixtures', name);

const seedUid = (list: readonly { uid: string; name: string }[], name: string): string => {
  const found = list.find((entry) => entry.name === name);
  if (!found) throw new Error(`The seed has no entry called "${name}"`);
  return found.uid;
};
export const ingredientUid = (name: string) => seedUid(INGREDIENT_SEED, name);
export const unitUid = (name: string) => seedUid(UNIT_SEED, name);

// ---------------------------------------------------------------------------
// Straight to the API: preparing data and checking what the server ended up with
// ---------------------------------------------------------------------------

async function api<T>(
  user: ApiUser,
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${API_URL}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${user.jwt}`,
      'idempotency-key': uuid(),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
}

export async function apiPut<T>(
  user: ApiUser,
  resource: 'recipes' | 'ingredients' | 'units' | 'stores',
  data: unknown,
  options: { uid?: string; baseVersion?: number } = {},
): Promise<T> {
  const uid = options.uid ?? uuid();
  const response = await api<{ data: T }>(user, 'PUT', `/${resource}/${uid}`, {
    baseVersion: options.baseVersion ?? 0,
    data,
  });
  if (response.status !== 200 && response.status !== 201)
    throw new Error(`PUT /${resource}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body.data;
}

export function apiCreateRecipe(
  user: ApiUser,
  overrides: Record<string, unknown> = {},
  options: { uid?: string; baseVersion?: number } = {},
): Promise<Recipe> {
  return apiPut<Recipe>(
    user,
    'recipes',
    {
      name: 'Sopa de fideo',
      servings: 4,
      mealTypes: ['comida'],
      ingredients: [
        {
          ingredientUid: ingredientUid('Jitomate'),
          quantity: { num: 2, den: 1, text: '2' },
          unitUid: unitUid('Pieza'),
        },
      ],
      steps: [{ text: 'Licúa el jitomate.' }, { text: 'Fríe el fideo.' }],
      ...overrides,
    },
    options,
  );
}

export interface ServerChange {
  entity: string;
  uid: string;
  version: number;
  deletedAt: string | null;
  record: Record<string, unknown> | null;
}

/** Everything the server holds for the user, straight from the change feed. */
export async function serverChanges(user: ApiUser): Promise<ServerChange[]> {
  const response = await api<{ data: { changes: ServerChange[]; hasMore: boolean } }>(
    user,
    'GET',
    '/sync/changes?cursor=0&limit=200',
  );
  if (response.status !== 200) throw new Error(`feed: ${response.status}`);
  return response.body.data.changes;
}

export async function serverRecipes(user: ApiUser): Promise<Recipe[]> {
  return (await serverChanges(user))
    .filter((change) => change.entity === 'recipe' && change.record)
    .map((change) => change.record as unknown as Recipe);
}

/** Waits until the server has a live recipe with that name and returns it. */
export async function expectServerRecipe(user: ApiUser, name: string): Promise<Recipe> {
  let found: Recipe | undefined;
  await expect
    .poll(
      async () => {
        found = (await serverRecipes(user)).find((recipe) => recipe.name === name);
        return found?.name;
      },
      { timeout: 20_000, message: `the server never got the recipe "${name}"` },
    )
    .toBe(name);
  return found!;
}

// ---------------------------------------------------------------------------
// The recipe form
// ---------------------------------------------------------------------------

export const row = (page: Page, number: number): Locator =>
  page.getByRole('group', { name: `Ingrediente ${number}`, exact: true });

/** Types into a combobox and picks the option with exactly that name. */
export async function pickOption(combo: Locator, text: string, option = text): Promise<void> {
  await combo.fill(text);
  await combo.page().getByRole('option', { name: option, exact: true }).click();
  await expect(combo).toHaveValue(option);
}

/** Types a name the catalog does not have and takes the "Agregar «…»" row. */
export async function addNewOption(combo: Locator, text: string): Promise<void> {
  await combo.fill(text);
  await combo
    .page()
    .getByRole('option', { name: `Agregar «${text}»` })
    .click();
  await expect(combo).toHaveValue(text);
}

export interface RowInput {
  quantity: string;
  unit: string;
  ingredient: string;
  /** The ingredient is not in the catalog: it is added as a custom one. */
  isNewIngredient?: boolean;
  store?: string;
  isNewStore?: boolean;
}

export async function fillRow(page: Page, number: number, input: RowInput): Promise<void> {
  const group = row(page, number);
  await group.getByLabel('Cantidad').fill(input.quantity);
  await pickOption(group.getByRole('combobox', { name: 'Unidad' }), input.unit);
  const ingredient = group.getByRole('combobox', { name: 'Ingrediente' });
  if (input.isNewIngredient) await addNewOption(ingredient, input.ingredient);
  else await pickOption(ingredient, input.ingredient);
  if (input.store) {
    const store = group.getByRole('combobox', { name: /Dónde comprar/ });
    if (input.isNewStore) await addNewOption(store, input.store);
    else await pickOption(store, input.store);
  }
}

export const nameField = (page: Page) => page.getByRole('textbox', { name: 'Nombre', exact: true });

export const mealType = (page: Page, name: string) =>
  page.getByRole('group', { name: /Tipos de comida/ }).getByRole('checkbox', { name, exact: true });

export const stepField = (page: Page, number: number) =>
  page.getByRole('textbox', { name: `Descripción del paso ${number}`, exact: true });

/** Fills the minimum a recipe needs: name, one meal type, one ingredient line and one step. */
export async function fillMinimalRecipe(page: Page, name: string): Promise<void> {
  await nameField(page).fill(name);
  await choose(page, /Tipos de comida/, 'Comida');
  await expect(mealType(page, 'Comida')).toBeChecked();
  await fillRow(page, 1, { quantity: '2', unit: 'Pieza', ingredient: 'Jitomate' });
  await stepField(page, 1).fill('Mezcla todo y sirve.');
}

export const saveButton = (page: Page) => page.getByRole('button', { name: 'Guardar receta' });

/** Saves and waits for the detail screen of the new recipe; returns its uid. */
export async function saveRecipe(page: Page, name: string): Promise<string> {
  await saveButton(page).click();
  await expect(page).toHaveURL(/\/recetas\/ver\/\?id=[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return new URL(page.url()).searchParams.get('id') ?? '';
}

export async function expectSynced(page: Page): Promise<void> {
  await expect(syncIndicator(page)).toHaveAccessibleName('Sincronización: Al día', {
    timeout: 20_000,
  });
}

/** The page is not wider than the viewport (no horizontal scroll). */
export async function expectNoHorizontalOverflow(page: Page, state: string): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(sizes.scroll, `horizontal overflow on: ${state}`).toBeLessThanOrEqual(sizes.client);
}

/** The picture really loaded (a broken image has no natural size). */
export async function expectImageLoaded(image: Locator): Promise<void> {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth), {
      timeout: 15_000,
      message: 'the image never loaded',
    })
    .toBeGreaterThan(0);
}

/** PUT /recipes/:uid/image with one of the fixtures; returns the updated recipe. */
export async function apiUploadImage(
  user: ApiUser,
  recipeUid: string,
  file: string,
): Promise<Recipe> {
  const { readFile } = await import('node:fs/promises');
  const form = new FormData();
  form.append('file', new Blob([await readFile(fixturePath(file))]), file);
  const response = await fetch(`${API_URL}/recipes/${recipeUid}/image`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${user.jwt}`, 'idempotency-key': uuid() },
    body: form,
  });
  if (response.status !== 200)
    throw new Error(`upload: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { data: Recipe }).data;
}

export const cards = (page: Page) => page.locator('[data-recipe-card]');

export const card = (page: Page, name: string | RegExp) => cards(page).getByRole('link', { name });

/** Clicks the visible label of a chip or segment inside its group. */
export async function choose(scope: Page | Locator, group: string | RegExp, label: string) {
  await scope
    .getByRole('group', { name: group })
    .or(scope.getByRole('radiogroup', { name: group }))
    .getByText(label, { exact: true })
    .click();
}

export async function apiDelete(
  user: ApiUser,
  resource: 'recipes' | 'ingredients' | 'units' | 'stores',
  uid: string,
  baseVersion: number,
): Promise<void> {
  const response = await api(user, 'DELETE', `/${resource}/${uid}?baseVersion=${baseVersion}`);
  if (response.status !== 204)
    throw new Error(`DELETE /${resource}: ${response.status} ${JSON.stringify(response.body)}`);
}

/** Overwrites one row of the `meta` table of a local database, with plain IndexedDB. */
export async function setLocalMeta(
  page: Page,
  database: string,
  key: string,
  value: unknown,
): Promise<void> {
  await page.evaluate(
    ({ database, key, value }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(database);
        open.onerror = () => reject(new Error(`cannot open ${database}`));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ key, value });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(new Error('cannot write meta'));
        };
      }),
    { database, key, value },
  );
}

/** Removes one row of a local table with plain IndexedDB (the app must be reloaded to notice). */
export async function deleteLocalRow(
  page: Page,
  database: string,
  table: string,
  key: string,
): Promise<void> {
  await page.evaluate(
    ({ database, table, key }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(database);
        open.onerror = () => reject(new Error(`cannot open ${database}`));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table, 'readwrite');
          tx.objectStore(table).delete(key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(new Error(`cannot write ${table}`));
        };
      }),
    { database, table, key },
  );
}
