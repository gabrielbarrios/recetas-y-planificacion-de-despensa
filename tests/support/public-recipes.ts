import type { PublicRecipeSummary, Recipe, SavedRecipe } from '@despensa/types';
import { call, type ApiResponse } from './api';
import { uuid } from './ids';

// ---------------------------------------------------------------------------
// GET /recipes/public (API_SPECIFICATION §5)
// ---------------------------------------------------------------------------

export interface PublicPage {
  data: PublicRecipeSummary[];
  meta: { page: number; pageSize: number; total: number; hasMore: boolean };
}

export type PublicQuery = Record<string, string | number>;

export const searchPublic = (token: string | null, query: PublicQuery = {}, baseUrl?: string) =>
  call<PublicPage>('GET', '/recipes/public', { token, query, baseUrl });

/** Every result of a query, page by page; fails when a page is not a 200. */
export async function allPublic(
  token: string,
  query: PublicQuery = {},
): Promise<{ items: PublicRecipeSummary[]; pages: PublicPage[] }> {
  const items: PublicRecipeSummary[] = [];
  const pages: PublicPage[] = [];
  for (let page = 1; ; page += 1) {
    const response = await searchPublic(token, { ...query, page });
    if (response.status !== 200)
      throw new Error(`GET /recipes/public page ${page}: ${response.status} ${response.text}`);
    pages.push(response.body);
    items.push(...response.body.data);
    if (!response.body.meta.hasMore) return { items, pages };
    if (page > 500) throw new Error('GET /recipes/public never ends');
  }
}

/** Keys of one result: enough for a card, never ingredients, steps or stores. */
export const SUMMARY_KEYS = [
  'cost',
  'difficulty',
  'durationMinutes',
  'image',
  'isOwner',
  'isSaved',
  'mealTypes',
  'name',
  'owner',
  'servings',
  'uid',
  'version',
];

// ---------------------------------------------------------------------------
// Saved recipes (API_SPECIFICATION §6)
// ---------------------------------------------------------------------------

export const SAVED_KEYS = ['deletedAt', 'recipeUid', 'uid', 'updatedAt', 'version'];

export interface SavedMeta {
  resolvedTo: 'existing';
  existingUid: string;
}

export interface SaveOptions {
  uid?: string;
  opId?: string | null;
  baseVersion?: number;
  baseUrl?: string;
}

export type SaveResponse = ApiResponse<{ data: SavedRecipe; meta?: SavedMeta }> & {
  uid: string;
  opId: string;
};

/** PUT /saved-recipes/:uid with fresh ids unless given. `data` is sent verbatim. */
export async function putSavedRaw(
  token: string | null,
  data: unknown,
  options: SaveOptions = {},
): Promise<SaveResponse> {
  const uid = options.uid ?? uuid();
  const opId = options.opId === undefined ? uuid() : options.opId;
  const response = await call<{ data: SavedRecipe; meta?: SavedMeta }>(
    'PUT',
    `/saved-recipes/${uid}`,
    {
      token,
      ...(opId ? { opId } : {}),
      body: { baseVersion: options.baseVersion ?? 0, data },
      baseUrl: options.baseUrl,
    },
  );
  return { ...response, uid, opId: opId ?? '' };
}

export const putSaved = (token: string | null, recipeUid: string, options?: SaveOptions) =>
  putSavedRaw(token, { recipeUid }, options);

/** Saves a recipe and fails loudly when the API does not answer 201. */
export async function saveRecipe(token: string, recipeUid: string): Promise<SavedRecipe> {
  const response = await putSaved(token, recipeUid);
  if (response.status !== 201)
    throw new Error(`Could not save ${recipeUid}: ${response.status} ${response.text}`);
  return response.body.data;
}

export const deleteSaved = (
  token: string | null,
  uid: string,
  baseVersion: number | null,
  opId: string | null = uuid(),
) =>
  call('DELETE', `/saved-recipes/${uid}`, {
    token,
    ...(opId ? { opId } : {}),
    ...(baseVersion === null ? {} : { query: { baseVersion } }),
  });

export interface CheckResult {
  updated: Recipe[];
  unavailable: string[];
}

export const checkSaved = (
  token: string | null,
  items: { recipeUid: string; version: number }[],
  baseUrl?: string,
) =>
  call<{ data: CheckResult }>('POST', '/saved-recipes/check', { token, body: { items }, baseUrl });
