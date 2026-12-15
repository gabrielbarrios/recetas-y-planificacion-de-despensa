import { SHARED_LIST_PATH } from '@despensa/shared';
import type { ShoppingListShare } from '@despensa/types';
import type { SharedListsApi } from '../api/shared-lists-api';
import type { LocalShoppingList } from '../local/records';
import type { ShoppingListsRepository } from '../repositories/shopping-lists-repository';

/** The list has not reached the server yet: there is nothing to share. */
export class ListNotSyncedError extends Error {
  override readonly name = 'ListNotSyncedError';

  constructor(readonly listUid: string) {
    super(`The shopping list "${listUid}" has not reached the server yet.`);
  }
}

export interface ListSharingOptions {
  api: Pick<SharedListsApi, 'share' | 'unshare'>;
  shoppingLists: Pick<ShoppingListsRepository, 'applyShare'>;
  /** Asks for a sync cycle, so the new header reaches the device and other devices. */
  requestSync?: () => void;
}

/** Address of the shared page of a list: `<origin>/compartida/?t=<token>`. */
export function sharedListUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}${SHARED_LIST_PATH}?t=${encodeURIComponent(token)}`;
}

/**
 * Sharing a shopping list by link (USER_FLOWS §6): anyone with the link sees
 * the list and checks products without an account, until the owner stops
 * sharing it. Both actions need a connection; what the server answers is
 * written on the device at once.
 */
export class ListSharing {
  constructor(private readonly options: ListSharingOptions) {}

  async share(list: Pick<LocalShoppingList, 'uid' | 'version'>): Promise<ShoppingListShare> {
    // Version 0: created on this device and not sent yet. The server would answer 404.
    if (list.version === 0) throw new ListNotSyncedError(list.uid);
    const share = await this.options.api.share(list.uid);
    await this.options.shoppingLists.applyShare(list.uid, share);
    this.options.requestSync?.();
    return share;
  }

  async unshare(list: Pick<LocalShoppingList, 'uid'>): Promise<void> {
    await this.options.api.unshare(list.uid);
    await this.options.shoppingLists.applyShare(list.uid, null);
    this.options.requestSync?.();
  }
}
