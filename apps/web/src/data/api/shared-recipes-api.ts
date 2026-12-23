import type { ApiItem, Recipe, RecipeShare, SharedRecipe } from '@despensa/types';
import { recipeSchema, recipeShareResponseSchema, sharedRecipeSchema } from '@despensa/validation';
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
 * A recipe shared by link (TASKS P.1 and P.2). The owner creates and revokes
 * the link; anyone with it reads the recipe without an account, and a
 * signed-in user can save a copy of it.
 */
export class SharedRecipesApi {
  constructor(private readonly client: ApiClient) {}

  /** PUT /recipes/:uid/share: creates the link, or answers the existing one. */
  async share(recipeUid: string): Promise<RecipeShare> {
    const response = await this.client.request<unknown>(
      'PUT',
      `/recipes/${encodeURIComponent(recipeUid)}/share`,
    );
    const parsed = recipeShareResponseSchema.safeParse(response);
    if (!parsed.success) throw unexpected('PUT /recipes/:uid/share');
    return parsed.data.data;
  }

  /** DELETE /recipes/:uid/share: the link stops working for everybody. */
  async unshare(recipeUid: string): Promise<void> {
    await this.client.request('DELETE', `/recipes/${encodeURIComponent(recipeUid)}/share`);
  }

  /**
   * GET /shared-recipes/:token. Public: `signedIn` false sends no session.
   * With one, the server says whether the recipe is the user's and which
   * copy of it they already have. 404 for a token that is invalid or revoked.
   */
  async get(
    token: string,
    options: { signedIn: boolean; signal?: AbortSignal },
  ): Promise<SharedRecipe> {
    const response = await this.client.request<unknown>(
      'GET',
      `/shared-recipes/${encodeURIComponent(token)}`,
      { auth: options.signedIn, signal: options.signal },
    );
    const parsed = sharedRecipeSchema.safeParse(response);
    if (!parsed.success) throw unexpected('GET /shared-recipes/:token');
    return parsed.data.data;
  }

  /**
   * POST /shared-recipes/:token/copies (signed in): a copy of the shared
   * recipe as a new recipe of the user's own, with uid `uid`. If the user
   * already has one the server answers it (200, `meta.resolvedTo: existing`).
   */
  async copy(token: string, uid: string, idempotencyKey: string): Promise<Recipe> {
    const response = await this.client.request<ApiItem<unknown>>(
      'POST',
      `/shared-recipes/${encodeURIComponent(token)}/copies`,
      { body: { data: { uid } }, idempotencyKey },
    );
    const parsed = recipeSchema.safeParse(response?.data);
    if (!parsed.success) throw unexpected('POST /shared-recipes/:token/copies');
    return parsed.data;
  }
}
