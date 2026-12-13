'use client';

import { useMemo } from 'react';
import type { LocalPlan, PlanDraft } from '../local/records';
import { useWorkspace } from './index';
import { useLiveValue } from './live';
import { useLibraryRecipes, type LibraryRecipe } from './public-recipes';

/** Every accepted plan, by start date. `undefined` while the first read is pending. */
export function usePlans(): LocalPlan[] | undefined {
  const { plans } = useWorkspace();
  return useLiveValue<LocalPlan[]>((onChange) => plans.observeAll(onChange), [plans]);
}

export type PlanLookup =
  { status: 'loading' } | { status: 'missing' } | { status: 'found'; plan: LocalPlan };

/** One plan by uid, live. `missing` covers both "never existed" and "deleted". */
export function usePlan(uid: string | null): PlanLookup {
  const all = usePlans();
  return useMemo(() => {
    if (!uid) return { status: 'missing' };
    if (!all) return { status: 'loading' };
    const plan = all.find((item) => item.uid === uid);
    return plan ? { status: 'found', plan } : { status: 'missing' };
  }, [all, uid]);
}

/** The plan in progress: `undefined` while loading, null when there is none. */
export function usePlanDraft(): PlanDraft | null | undefined {
  const { planDrafts } = useWorkspace();
  return useLiveValue<PlanDraft | null>((onChange) => planDrafts.observe(onChange), [planDrafts]);
}

/**
 * The recipes a plan may use (USER_FLOWS §5, step 2): the user's own and the
 * ones saved from other people that are still available. Never others.
 */
export function usePlanRecipes(): LibraryRecipe[] | undefined {
  const library = useLibraryRecipes();
  return useMemo(() => library?.filter((recipe) => recipe.unavailable !== true), [library]);
}
