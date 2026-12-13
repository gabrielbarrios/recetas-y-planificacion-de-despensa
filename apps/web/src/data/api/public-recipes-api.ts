import type { PublicRecipesQueryParams } from '@despensa/shared';
import type {
  ApiItem,
  PublicRecipesPage,
  Recipe,
  SavedRecipesCheckResponse,
} from '@despensa/types';
import {
  SAVED_RECIPES_CHECK_MAX,
  publicRecipesPageSchema,
  recipeSchema,
  savedRecipesCheckResponseSchema,
} from '@despensa/validation';
import type { ApiClient } from './client';
import { ApiError } from './errors';

export interface SavedRecipeCheckItem {
  recipeUid: string;
  /** Version of the copy this device holds; 0 asks for the recipe unconditionally. */
  version: number;
}

function unexpected(what: string): ApiError {
  return new ApiError({
    status: 502,
    code: 'INTERNAL_ERROR',
    message: `Unexpected response of ${what}.`,
  });
}

/**
 * The explicitly remote part of recipes (API_SPECIFICATION §5 and §6): the
 * public search, the detail of a recipe of somebody else and the refresh of
 * saved copies. Every answer is checked against the shared schemas before it
 * reaches a screen or the local database.
 */
export class PublicRecipesApi {
  constructor(private readonly client: ApiClient) {}

  /** GET /recipes/public. Rejects with the caller's abort when `signal` fires. */
  async search(query: PublicRecipesQueryParams, signal?: AbortSignal): Promise<PublicRecipesPage> {
    const response = await this.client.request<unknown>('GET', '/recipes/public', {
      query,
      signal,
    });
    const parsed = publicRecipesPageSchema.safeParse(response);
    if (!parsed.success) throw unexpected('GET /recipes/public');
    return parsed.data;
  }

  /** GET /recipes/:uid: a public recipe of anybody, or one of the user's own. */
  async get(uid: string, signal?: AbortSignal): Promise<Recipe> {
    const response = await this.client.request<ApiItem<unknown>>(
      'GET',
      `/recipes/${encodeURIComponent(uid)}`,
      { signal },
    );
    const parsed = recipeSchema.safeParse(response?.data);
    if (!parsed.success) throw unexpected('GET /recipes/:uid');
    return parsed.data;
  }

  /** POST /saved-recipes/check, in as many requests as the limit per request needs. */
  async checkSaved(items: readonly SavedRecipeCheckItem[]): Promise<SavedRecipesCheckResponse> {
    const result: SavedRecipesCheckResponse = { updated: [], unavailable: [] };
    for (let start = 0; start < items.length; start += SAVED_RECIPES_CHECK_MAX) {
      const response = await this.client.request<ApiItem<unknown>>('POST', '/saved-recipes/check', {
        body: { items: items.slice(start, start + SAVED_RECIPES_CHECK_MAX) },
      });
      const parsed = savedRecipesCheckResponseSchema.safeParse(response?.data);
      if (!parsed.success) throw unexpected('POST /saved-recipes/check');
      result.updated.push(...parsed.data.updated);
      result.unavailable.push(...parsed.data.unavailable);
    }
    return result;
  }
}
