'use client';

import type { PlanShoppingList, ShoppingProgress } from '../local/records';
import { useWorkspace } from './index';
import { useLiveValue } from './live';

/**
 * The shopping list of a plan, live: `undefined` while the first read is
 * pending, null when the plan has no list on this device.
 */
export function useShoppingList(planUid: string): PlanShoppingList | null | undefined {
  const { shoppingLists } = useWorkspace();
  return useLiveValue<PlanShoppingList | null>(
    (onChange) => shoppingLists.observeForPlan(planUid, onChange),
    [shoppingLists, planUid],
  );
}

/**
 * True when the plan would generate a different list now (one of its recipes
 * was edited after the list was made): "Actualizar lista" has something to do.
 */
export function useShoppingListOutdated(planUid: string): boolean {
  const { shoppingLists } = useWorkspace();
  return (
    useLiveValue<boolean>(
      (onChange) => shoppingLists.observeOutdated(planUid, onChange),
      [shoppingLists, planUid],
    ) ?? false
  );
}

/** Bought and total products of every list, by plan uid. */
export function useShoppingProgress(): ReadonlyMap<string, ShoppingProgress> | undefined {
  const { shoppingLists } = useWorkspace();
  return useLiveValue<Map<string, ShoppingProgress>>(
    (onChange) => shoppingLists.observeProgress(onChange),
    [shoppingLists],
  );
}

/**
 * The plan whose list this device shares with `token`, when the user is its
 * owner: where "Ir a Compras" leads from the shared page. null when no list
 * here has that link, `undefined` while loading.
 */
export function usePlanUidForShareToken(token: string): string | null | undefined {
  const { shoppingLists } = useWorkspace();
  return useLiveValue<string | null>(
    (onChange) =>
      shoppingLists.observe({}, (lists) => {
        onChange(lists.find((list) => list.share?.token === token)?.planUid ?? null);
      }),
    [shoppingLists, token],
  );
}
