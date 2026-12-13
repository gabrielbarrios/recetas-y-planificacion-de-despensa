/**
 * Recipe filters shared by Recetas (local data) and Buscar (same criteria as
 * query parameters, API_SPECIFICATION §5), and the daily selection of the
 * Recetas section (OFFLINE_STRATEGY §10).
 */
import { normalizeName } from '../text';
import type { RecipeCost, RecipeDifficulty } from './recipe';

export interface RecipeFilters {
  /** Text looked for in the name, ignoring case and accents. */
  name: string;
  /** Matches recipes that have any of them. */
  mealTypes: string[];
  servingsMin: number | null;
  servingsMax: number | null;
  /** Minutes. Using either bound leaves out recipes without a duration. */
  durationMin: number | null;
  durationMax: number | null;
  difficulties: RecipeDifficulty[];
  costs: RecipeCost[];
}

export const EMPTY_RECIPE_FILTERS: RecipeFilters = {
  name: '',
  mealTypes: [],
  servingsMin: null,
  servingsMax: null,
  durationMin: null,
  durationMax: null,
  difficulties: [],
  costs: [],
};

/** The fields of a recipe the filters look at. */
export interface FilterableRecipe {
  name: string;
  mealTypes: readonly string[];
  servings: number;
  durationMinutes: number | null;
  difficulty: RecipeDifficulty | null;
  cost: RecipeCost | null;
}

/** Number of criteria in use (each range counts once). */
export function countActiveFilters(filters: RecipeFilters): number {
  return [
    normalizeName(filters.name) !== '',
    filters.mealTypes.length > 0,
    filters.servingsMin !== null || filters.servingsMax !== null,
    filters.durationMin !== null || filters.durationMax !== null,
    filters.difficulties.length > 0,
    filters.costs.length > 0,
  ].filter(Boolean).length;
}

export function hasActiveFilters(filters: RecipeFilters): boolean {
  return countActiveFilters(filters) > 0;
}

/**
 * Builds the test for one set of filters. A recipe without duration,
 * difficulty or cost is left out when that criterion is in use.
 */
export function createRecipeMatcher(filters: RecipeFilters): (recipe: FilterableRecipe) => boolean {
  const name = normalizeName(filters.name);
  const mealTypes = new Set(filters.mealTypes);
  const difficulties = new Set<string>(filters.difficulties);
  const costs = new Set<string>(filters.costs);
  const { servingsMin, servingsMax, durationMin, durationMax } = filters;
  const usesDuration = durationMin !== null || durationMax !== null;

  return (recipe) => {
    if (name !== '' && !normalizeName(recipe.name).includes(name)) return false;
    if (mealTypes.size > 0 && !recipe.mealTypes.some((key) => mealTypes.has(key))) return false;
    if (servingsMin !== null && recipe.servings < servingsMin) return false;
    if (servingsMax !== null && recipe.servings > servingsMax) return false;
    if (usesDuration) {
      if (recipe.durationMinutes === null) return false;
      if (durationMin !== null && recipe.durationMinutes < durationMin) return false;
      if (durationMax !== null && recipe.durationMinutes > durationMax) return false;
    }
    if (difficulties.size > 0 && (!recipe.difficulty || !difficulties.has(recipe.difficulty)))
      return false;
    if (costs.size > 0 && (!recipe.cost || !costs.has(recipe.cost))) return false;
    return true;
  };
}

export function filterRecipes<T extends FilterableRecipe>(
  recipes: readonly T[],
  filters: RecipeFilters,
): T[] {
  if (!hasActiveFilters(filters)) return recipes.slice();
  return recipes.filter(createRecipeMatcher(filters));
}

// ---------------------------------------------------------------------------
// Buscar: the same criteria as query parameters
// ---------------------------------------------------------------------------

/** Query string of GET /recipes/public; absent keys are not sent. */
export interface PublicRecipesQueryParams {
  [key: string]: string | number | undefined;
  q?: string;
  mealTypes?: string;
  servingsMin?: number;
  servingsMax?: number;
  durationMin?: number;
  durationMax?: number;
  difficulty?: string;
  cost?: string;
  seed?: string;
  page: number;
  pageSize: number;
}

/**
 * Maps the filters of the panel to the parameters of GET /recipes/public
 * (API_SPECIFICATION §5). `seed` only travels when nothing narrows the
 * results: it is what makes the initial selection stable for a day.
 */
export function toPublicRecipesQuery(
  filters: RecipeFilters,
  options: { page: number; pageSize: number; seed: string },
): PublicRecipesQueryParams {
  const name = filters.name.trim().replace(/\s+/g, ' ');
  const list = (values: readonly string[]) => (values.length > 0 ? values.join(',') : undefined);
  const criteria = {
    q: name === '' ? undefined : name,
    mealTypes: list(filters.mealTypes),
    servingsMin: filters.servingsMin ?? undefined,
    servingsMax: filters.servingsMax ?? undefined,
    durationMin: filters.durationMin ?? undefined,
    durationMax: filters.durationMax ?? undefined,
    difficulty: list(filters.difficulties),
    cost: list(filters.costs),
  };
  const narrows = Object.values(criteria).some((value) => value !== undefined);
  return {
    ...criteria,
    seed: narrows ? undefined : options.seed,
    page: options.page,
    pageSize: options.pageSize,
  };
}

// ---------------------------------------------------------------------------
// Daily selection
// ---------------------------------------------------------------------------

export const DAILY_RECIPES_COUNT = 6;

/** Value of the `recipes.dailySelection` meta row. */
export interface DailySelection {
  /** Calendar day in the device's time zone, `YYYY-MM-DD`. */
  date: string;
  uids: string[];
}

/** Calendar day of `date` in the device's time zone (not UTC). */
export function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** `count` different items picked at random (all of them when there are not more). */
export function pickRandom<T>(
  items: readonly T[],
  count: number,
  random: () => number = Math.random,
): T[] {
  const pool = items.slice();
  const picked: T[] = [];
  while (picked.length < count && pool.length > 0) {
    const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    picked.push(...pool.splice(index, 1));
  }
  return picked;
}

/**
 * The selection to use today: the stored one while it is from today,
 * otherwise a new pick. A recipe of today's selection that no longer exists
 * is replaced by another one; the rest stay. `changed` tells the caller to
 * store the result.
 */
export function resolveDailySelection(
  stored: DailySelection | null | undefined,
  candidateUids: readonly string[],
  now: Date,
  random: () => number = Math.random,
): { selection: DailySelection; changed: boolean } {
  const date = localDateKey(now);
  if (stored && stored.date === date && Array.isArray(stored.uids)) {
    const candidates = new Set(candidateUids);
    const kept = stored.uids.filter((uid) => candidates.has(uid));
    const wanted = Math.min(DAILY_RECIPES_COUNT, candidateUids.length);
    if (kept.length === stored.uids.length && kept.length >= wanted) {
      return { selection: stored, changed: false };
    }
    const rest = candidateUids.filter((uid) => !kept.includes(uid));
    return {
      selection: { date, uids: [...kept, ...pickRandom(rest, wanted - kept.length, random)] },
      changed: true,
    };
  }
  return {
    selection: { date, uids: pickRandom(candidateUids, DAILY_RECIPES_COUNT, random) },
    changed: true,
  };
}
