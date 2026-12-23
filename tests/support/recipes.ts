import { readFileSync } from 'node:fs';
import path from 'node:path';
import { INGREDIENT_SEED, IDEMPOTENCY_HEADER, UNIT_SEED, normalizeName } from '@despensa/shared';
import type { CustomIngredient, CustomUnit, Recipe } from '@despensa/types';
import { call, type ApiResponse, type Change } from './api';
import { API_URL } from './env';
import { unique, uuid } from './ids';

// ---------------------------------------------------------------------------
// Global catalog entries the tests point at (stable uids of the seed)
// ---------------------------------------------------------------------------

export function globalIngredient(name: string) {
  const found = INGREDIENT_SEED.find((entry) => normalizeName(entry.name) === normalizeName(name));
  if (!found) throw new Error(`The seed has no ingredient called "${name}"`);
  return found;
}

export function globalUnit(name: string) {
  const found = UNIT_SEED.find((entry) => normalizeName(entry.name) === normalizeName(name));
  if (!found) throw new Error(`The seed has no unit called "${name}"`);
  return found;
}

// ---------------------------------------------------------------------------
// Generic idempotent writes
// ---------------------------------------------------------------------------

export interface WriteOptions {
  uid?: string;
  opId?: string | null;
  baseVersion?: number;
}

export type WriteResponse<T> = ApiResponse<{ data: T; meta?: unknown }> & {
  uid: string;
  opId: string;
};

/** PUT /<resource>/:uid with fresh ids unless given. */
export async function putResource<T>(
  resource: 'recipes' | 'ingredients' | 'units',
  token: string | null,
  data: unknown,
  options: WriteOptions = {},
): Promise<WriteResponse<T>> {
  const uid = options.uid ?? uuid();
  const opId = options.opId === undefined ? uuid() : options.opId;
  const response = await call<{ data: T; meta?: unknown }>('PUT', `/${resource}/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    body: { baseVersion: options.baseVersion ?? 0, data },
  });
  return { ...response, uid, opId: opId ?? '' };
}

export async function deleteResource(
  resource: 'recipes' | 'ingredients' | 'units',
  token: string | null,
  uid: string,
  baseVersion: number | null,
  opId: string | null = uuid(),
) {
  return call('DELETE', `/${resource}/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    ...(baseVersion === null ? {} : { query: { baseVersion } }),
  });
}

export const putIngredient = (token: string | null, data: unknown, options?: WriteOptions) =>
  putResource<CustomIngredient>('ingredients', token, data, options);

export const putUnit = (token: string | null, data: unknown, options?: WriteOptions) =>
  putResource<CustomUnit>('units', token, data, options);

export const putRecipe = (token: string | null, data: unknown, options?: WriteOptions) =>
  putResource<Recipe>('recipes', token, data, options);

export const getRecipe = (token: string | null, uid: string) =>
  call<{ data: Recipe }>('GET', `/recipes/${uid}`, { token });

export async function createIngredient(token: string, name: string): Promise<CustomIngredient> {
  const response = await putIngredient(token, { name });
  if (response.status !== 201)
    throw new Error(`Could not create ingredient "${name}": ${response.status} ${response.text}`);
  return response.body.data;
}

export async function createUnit(
  token: string,
  name: string,
  namePlural?: string,
): Promise<CustomUnit> {
  const response = await putUnit(token, namePlural === undefined ? { name } : { name, namePlural });
  if (response.status !== 201)
    throw new Error(`Could not create unit "${name}": ${response.status} ${response.text}`);
  return response.body.data;
}

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

export interface LineInput {
  ingredientUid: string;
  quantity: { num: number; den: number; text: string };
  unitUid: string;
  storeUid?: string | null;
}

export const line = (
  ingredientUid: string,
  text: string,
  num: number,
  den: number,
  unitUid: string,
  storeUid?: string | null,
): LineInput => ({
  ingredientUid,
  quantity: { num, den, text },
  unitUid,
  ...(storeUid === undefined ? {} : { storeUid }),
});

/** A valid recipe body made of global catalog entries; override what the test is about. */
export function recipeData(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: `Sopa de fideo ${unique()}`,
    servings: 4,
    mealTypes: ['comida'],
    ingredients: [
      line(globalIngredient('Jitomate').uid, '2', 2, 1, globalUnit('Pieza').uid),
      line(globalIngredient('Sal').uid, '1/2', 1, 2, globalUnit('Cucharadita').uid),
    ],
    steps: [{ text: 'Licúa el jitomate.' }, { text: 'Fríe el fideo y agrega el caldo.' }],
    ...overrides,
  };
}

export async function createRecipe(
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<Recipe> {
  const response = await putRecipe(token, recipeData(overrides));
  if (response.status !== 201)
    throw new Error(`Could not create recipe: ${response.status} ${response.text}`);
  return response.body.data;
}

export const RECIPE_KEYS = [
  'copiedFrom',
  'cost',
  'deletedAt',
  'difficulty',
  'durationMinutes',
  'image',
  'ingredients',
  'isOwner',
  'isSaved',
  'mealTypes',
  'name',
  'owner',
  'servings',
  'share',
  'steps',
  'uid',
  'updatedAt',
  'version',
  'videoUrl',
  'visibility',
];

export const RECIPE_LINE_KEYS = [
  'ingredientName',
  'ingredientUid',
  'quantity',
  'storeName',
  'storeUid',
  'unitName',
  'unitNamePlural',
  'unitUid',
];

/** Feed entries of one entity, with their records typed. */
export function changesOf<T>(changes: Change[], entity: string) {
  return changes
    .filter((change) => change.entity === entity)
    .map((change) => ({ ...change, record: change.record as unknown as T | null }));
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

const FIXTURES = path.resolve(import.meta.dirname, '../fixtures');

/** Real image files: photo.jpg / photo.png / photo.webp / photo.gif are 800 x 600 (gif 80 x 60). */
export const fixture = (name: string): Buffer => readFileSync(path.join(FIXTURES, name));

export interface UploadPart {
  field?: string;
  content: Uint8Array | string;
  filename?: string;
  type?: string;
}

export interface UploadOptions {
  opId?: string | null;
}

/** PUT /recipes/:uid/image as multipart/form-data. One part in the field `file` unless told otherwise. */
export async function uploadImage(
  token: string | null,
  recipeUid: string,
  parts: UploadPart | UploadPart[],
  options: UploadOptions = {},
): Promise<ApiResponse<{ data: Recipe }> & { opId: string }> {
  const form = new FormData();
  for (const part of Array.isArray(parts) ? parts : [parts]) {
    const blob = new Blob([part.content as BlobPart], {
      type: part.type ?? 'application/octet-stream',
    });
    form.append(part.field ?? 'file', blob, part.filename ?? 'foto.jpg');
  }
  const opId = options.opId === undefined ? uuid() : options.opId;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opId) headers[IDEMPOTENCY_HEADER] = opId;

  const response = await fetch(`${API_URL}/recipes/${recipeUid}/image`, {
    method: 'PUT',
    headers,
    body: form,
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text !== '') {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    body: parsed as { data: Recipe },
    text,
    cookies: response.headers.getSetCookie(),
    opId: opId ?? '',
  };
}

export const deleteImage = (
  token: string | null,
  recipeUid: string,
  opId: string | null = uuid(),
) =>
  call<{ data: Recipe }>('DELETE', `/recipes/${recipeUid}/image`, {
    token,
    ...(opId ? { opId } : {}),
  });
