import type { PublicRecipesQueryParams } from '@despensa/shared';
import type { ApiItem, PublicRecipesPage, Recipe } from '@despensa/types';
import { publicRecipesPageSchema, recipeSchema } from '@despensa/validation';
import type { ApiClient } from './client';
import { ApiError } from './errors';

function unexpected(what: string): ApiError {
  return new ApiError({
    status: 502,
    code: 'INTERNAL_ERROR',
    message: `Unexpected response of ${what}.`,
  });
}

/**
 * The explicitly remote part of recipes (API_SPECIFICATION §5 and §6): the
 * public search, the detail of a recipe of somebody else and saving a copy of
 * one. Every answer is checked against the shared schemas before it reaches a
 * screen or the local database.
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

  /**
   * POST /recipes/:sourceUid/copies: saves a copy of a public recipe of
   * somebody else as a new recipe of the user's own, with uid `uid`. Repeating
   * it with the same `idempotencyKey` answers the same copy.
   */
  async copy(sourceUid: string, uid: string, idempotencyKey: string): Promise<Recipe> {
    const response = await this.client.request<ApiItem<unknown>>(
      'POST',
      `/recipes/${encodeURIComponent(sourceUid)}/copies`,
      { body: { data: { uid } }, idempotencyKey },
    );
    const parsed = recipeSchema.safeParse(response?.data);
    if (!parsed.success) throw unexpected('POST /recipes/:uid/copies');
    return parsed.data;
  }
}
