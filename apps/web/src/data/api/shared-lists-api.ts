import type {
  ApiItem,
  SharedList,
  SharedListItem,
  SharedListSummary,
  ShoppingListShare,
} from '@despensa/types';
import {
  sharedListItemSchema,
  sharedListSchema,
  sharedListsIndexSchema,
  shoppingListShareResponseSchema,
} from '@despensa/validation';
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
 * A shopping list shared by link (API_SPECIFICATION §7). The owner creates
 * and revokes the link; whoever opens it must be signed in, and the first
 * visit makes them a member of the list. Every call carries the session.
 */
export class SharedListsApi {
  constructor(private readonly client: ApiClient) {}

  /** PUT /shopping-lists/:uid/share: creates the link, or answers the existing one. */
  async share(listUid: string): Promise<ShoppingListShare> {
    const response = await this.client.request<unknown>(
      'PUT',
      `/shopping-lists/${encodeURIComponent(listUid)}/share`,
    );
    const parsed = shoppingListShareResponseSchema.safeParse(response);
    if (!parsed.success) throw unexpected('PUT /shopping-lists/:uid/share');
    return parsed.data.data;
  }

  /** DELETE /shopping-lists/:uid/share: the link stops working for everybody. */
  async unshare(listUid: string): Promise<void> {
    await this.client.request('DELETE', `/shopping-lists/${encodeURIComponent(listUid)}/share`);
  }

  /** GET /shared-lists: the lists other people shared with the user. */
  async index(signal?: AbortSignal): Promise<SharedListSummary[]> {
    const response = await this.client.request<unknown>('GET', '/shared-lists', { signal });
    const parsed = sharedListsIndexSchema.safeParse(response);
    if (!parsed.success) throw unexpected('GET /shared-lists');
    return parsed.data.data;
  }

  /**
   * GET /shared-lists/:token. The first visit of someone other than the owner
   * makes them a member. 404 for a token that is invalid or revoked.
   */
  async get(token: string, signal?: AbortSignal): Promise<SharedList> {
    const response = await this.client.request<unknown>(
      'GET',
      `/shared-lists/${encodeURIComponent(token)}`,
      { signal },
    );
    const parsed = sharedListSchema.safeParse(response);
    if (!parsed.success) throw unexpected('GET /shared-lists/:token');
    return parsed.data.data;
  }

  /** PATCH /shared-lists/:token/items/:itemUid (owner or member): the latest `checkedAt` wins. */
  async check(
    token: string,
    itemUid: string,
    mark: { checked: boolean; checkedAt: string },
  ): Promise<SharedListItem> {
    const response = await this.client.request<ApiItem<unknown>>(
      'PATCH',
      `/shared-lists/${encodeURIComponent(token)}/items/${encodeURIComponent(itemUid)}`,
      { body: { data: mark } },
    );
    const parsed = sharedListItemSchema.safeParse(response?.data);
    if (!parsed.success) throw unexpected('PATCH /shared-lists/:token/items/:uid');
    return parsed.data;
  }
}
