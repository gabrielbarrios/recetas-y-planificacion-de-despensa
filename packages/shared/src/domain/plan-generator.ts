/**
 * Random generation of a pantry plan (USER_FLOWS §5, "Paso 2 · Generar").
 * Pure and framework-free: it runs on the device, with or without connection,
 * and takes its randomness from the caller so tests are repeatable.
 *
 * Rules:
 * - Only the candidates given are used (the caller passes the user's own
 *   recipes, copies of other people's recipes included; never others).
 * - A recipe fills a slot only if it has that slot's meal type and passes the
 *   filters; a recipe without the datum a filter looks at is left out.
 * - No recipe repeats inside the plan while there are enough. A recipe with
 *   several meal types still counts once.
 * - When they are not enough, the shortage says how many are missing and for
 *   which meal types. The caller then either asks again allowing repetitions
 *   or sends the user back to the filters.
 * - A meal type without any recipe leaves its slots empty and is reported.
 */
import { PLAN_LIMITS, addDays, isRepeatableMealType, type PlanDate } from './plan';
import type { RecipeCost, RecipeDifficulty } from './recipe';
import { EMPTY_RECIPE_FILTERS, createRecipeMatcher, type FilterableRecipe } from './recipe-filters';

/** Returns a number in [0, 1), like `Math.random`. */
export type RandomSource = () => number;

/** What the generator needs to know about a recipe. */
export type PlanCandidate = FilterableRecipe & { uid: string };

/** The optional filters of a plan (same shape as `PlanFilters` of the API). */
export interface PlanGeneratorFilters {
  durationMin: number | null;
  durationMax: number | null;
  difficulties: readonly RecipeDifficulty[];
  costs: readonly RecipeCost[];
}

export const EMPTY_PLAN_FILTERS: PlanGeneratorFilters = {
  durationMin: null,
  durationMax: null,
  difficulties: [],
  costs: [],
};

export interface PlanSlot {
  date: PlanDate;
  mealType: string;
  /**
   * Which slot of that day and meal type. Only repeatable meal types
   * (`REPEATABLE_MEAL_TYPES`, "Complemento") use more than 0; missing means 0.
   * A slot is identified by date + meal type + seq (see `planSlotKey`).
   */
  seq?: number;
}

/** The seq of a slot: missing reads as 0 (plans and drafts from before it existed). */
export const planSlotSeq = (slot: PlanSlot): number => slot.seq ?? 0;

/** Identity of a slot: `date|mealType|seq`. */
export const planSlotKey = (slot: PlanSlot): string =>
  `${slot.date}|${slot.mealType}|${planSlotSeq(slot)}`;

/** Whether two slots are the same one (seq included). */
export const isSamePlanSlot = (a: PlanSlot, b: PlanSlot): boolean =>
  a.date === b.date && a.mealType === b.mealType && planSlotSeq(a) === planSlotSeq(b);

/** A slot with what was chosen for it; null when it is empty. */
export interface GeneratedMeal extends PlanSlot {
  recipeUid: string | null;
}

export interface MealTypeShortage {
  mealType: string;
  /** Slots of this meal type in the plan. */
  slots: number;
  /** Slots that could not get a recipe of their own. */
  missing: number;
}

export interface PlanShortage {
  /** Recipes missing to fill the plan without repeating any. */
  missing: number;
  /** Only the meal types that are short, in the order of the plan. */
  mealTypes: MealTypeShortage[];
}

export interface GeneratePlanInput {
  dates: readonly PlanDate[];
  mealTypes: readonly string[];
  candidates: readonly PlanCandidate[];
  filters?: PlanGeneratorFilters | null;
  /** Fill what is left with recipes already in the plan. */
  allowRepeats?: boolean;
  random?: RandomSource;
}

export interface GeneratePlanResult {
  /** One per slot, day by day and, inside a day, in the order of `mealTypes`. */
  meals: GeneratedMeal[];
  /**
   * Set when there were not enough different recipes, also when the gaps were
   * then filled with repetitions. Meal types without any recipe are not part
   * of it: see `emptyMealTypes`.
   */
  shortage: PlanShortage | null;
  /** Meal types no candidate can fill: their slots stay empty. */
  emptyMealTypes: string[];
  /** True when at least one recipe appears more than once. */
  hasRepeats: boolean;
}

/** Every slot of a plan: day by day and, inside a day, in the order of `mealTypes`. */
export function planSlots(dates: readonly PlanDate[], mealTypes: readonly string[]): PlanSlot[] {
  const types = Array.from(new Set(mealTypes));
  return dates.flatMap((date) => types.map((mealType) => ({ date, mealType })));
}

/** The candidates that pass the filters of the plan. */
export function eligibleCandidates<T extends PlanCandidate>(
  candidates: readonly T[],
  filters?: PlanGeneratorFilters | null,
): T[] {
  const active = filters ?? EMPTY_PLAN_FILTERS;
  const matches = createRecipeMatcher({
    ...EMPTY_RECIPE_FILTERS,
    durationMin: active.durationMin,
    durationMax: active.durationMax,
    difficulties: [...active.difficulties],
    costs: [...active.costs],
  });
  const seen = new Set<string>();
  return candidates.filter((recipe) => {
    if (seen.has(recipe.uid) || !matches(recipe)) return false;
    seen.add(recipe.uid);
    return true;
  });
}

function randomIndex(length: number, random: RandomSource): number {
  return Math.min(length - 1, Math.max(0, Math.floor(random() * length)));
}

function shuffled<T>(items: readonly T[], random: RandomSource): T[] {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = randomIndex(index + 1, random);
    [result[index], result[other]] = [result[other] as T, result[index] as T];
  }
  return result;
}

function pickOne<T>(items: readonly T[], random: RandomSource): T | undefined {
  return items.length === 0 ? undefined : items[randomIndex(items.length, random)];
}

/** Uids of the eligible recipes of each meal type. */
function byMealType(
  eligible: readonly PlanCandidate[],
  mealTypes: readonly string[],
): Map<string, string[]> {
  const map = new Map<string, string[]>(mealTypes.map((mealType) => [mealType, []]));
  for (const recipe of eligible) {
    for (const mealType of new Set(recipe.mealTypes)) map.get(mealType)?.push(recipe.uid);
  }
  return map;
}

/**
 * Indexes of the slots next to `index`: the meals right before and after it,
 * and the same meal type on the day before and the day after. Those are the
 * places where the same recipe twice reads as "again?".
 */
function neighbours(index: number, slotCount: number, typesPerDay: number): number[] {
  return [index - 1, index + 1, index - typesPerDay, index + typesPerDay].filter(
    (other, position, all) =>
      other >= 0 && other < slotCount && other !== index && all.indexOf(other) === position,
  );
}

/**
 * The recipe to repeat in a slot: among `options`, one that is not next to
 * itself when that can be avoided, and then the least used so far.
 */
function pickRepeat(
  options: readonly string[],
  assigned: ReadonlyArray<string | null>,
  near: readonly number[],
  usage: ReadonlyMap<string, number>,
  random: RandomSource,
): string | undefined {
  if (options.length === 0) return undefined;
  const adjacent = new Set(near.map((index) => assigned[index]).filter((uid) => uid !== null));
  const apart = options.filter((uid) => !adjacent.has(uid));
  const pool = apart.length > 0 ? apart : options;
  const least = Math.min(...pool.map((uid) => usage.get(uid) ?? 0));
  return pickOne(
    pool.filter((uid) => (usage.get(uid) ?? 0) === least),
    random,
  );
}

/**
 * Orders the recipes of one meal type over its days so that equal ones are
 * as far apart as they can be: the most repeated recipe takes every other
 * day first, the rest fill what is left. No recipe lands on consecutive days
 * unless it takes more than half of them.
 */
function spreadOverDays(recipes: readonly string[], random: RandomSource): string[] {
  const counts = new Map<string, number>();
  for (const uid of shuffled(recipes, random)) counts.set(uid, (counts.get(uid) ?? 0) + 1);
  // Stable sort over a shuffled list: ties between equally used recipes are random.
  const ordered = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .flatMap(([uid, count]) => Array.from({ length: count }, () => uid));
  const result: string[] = new Array<string>(ordered.length);
  let position = 0;
  for (const uid of ordered) {
    result[position] = uid;
    position += 2;
    if (position >= ordered.length) position = 1;
  }
  return random() < 0.5 ? result : result.reverse();
}

/**
 * The same recipe may still be next to itself across meal types (lunch and
 * dinner of one day). This swaps such a meal with another one of the same
 * meal type whenever that leaves fewer recipes next to themselves. Swapping
 * keeps how many times each recipe is used.
 */
function separateRepeats(
  slots: readonly PlanSlot[],
  assigned: Array<string | null>,
  typesPerDay: number,
): void {
  const near = slots.map((_, index) => neighbours(index, slots.length, typesPerDay));
  const clashes = (index: number): boolean =>
    assigned[index] !== null &&
    (near[index] as number[]).some((other) => assigned[other] === assigned[index]);
  const clashesAround = (first: number, second: number): number =>
    Array.from(
      new Set([first, second, ...(near[first] as number[]), ...(near[second] as number[])]),
    ).filter(clashes).length;

  for (let pass = 0; pass < 3; pass += 1) {
    let improved = false;
    for (let index = 0; index < slots.length; index += 1) {
      if (!clashes(index)) continue;
      for (let other = 0; other < slots.length; other += 1) {
        if (
          other === index ||
          (slots[other] as PlanSlot).mealType !== (slots[index] as PlanSlot).mealType ||
          assigned[other] === null ||
          assigned[other] === assigned[index]
        ) {
          continue;
        }
        const before = clashesAround(index, other);
        [assigned[index], assigned[other]] = [assigned[other] ?? null, assigned[index] ?? null];
        if (clashesAround(index, other) < before) {
          improved = true;
          break;
        }
        [assigned[index], assigned[other]] = [assigned[other] ?? null, assigned[index] ?? null];
      }
    }
    if (!improved) break;
  }
}

/**
 * Generates a plan. Without `allowRepeats` the slots that could not get a
 * recipe of their own come back empty, with `shortage` saying how many and of
 * which meal types; with it they are filled with recipes already used, spread
 * as evenly as possible and, when it can be avoided, not next to themselves.
 */
export function generatePlan(input: GeneratePlanInput): GeneratePlanResult {
  const random = input.random ?? Math.random;
  const mealTypes = Array.from(new Set(input.mealTypes));
  const slots = planSlots(input.dates, mealTypes);
  const options = byMealType(eligibleCandidates(input.candidates, input.filters), mealTypes);
  const emptyMealTypes = mealTypes.filter((mealType) => options.get(mealType)?.length === 0);

  // Maximum matching between slots and recipes (each recipe at most once), so
  // the shortage is exactly what cannot be avoided: a recipe that serves two
  // meal types is given to the one that needs it. Visiting slots and recipes
  // in random order is what makes each generation different.
  const assigned: Array<string | null> = slots.map(() => null);
  const slotOf = new Map<string, number>();
  const order = new Map<number, string[]>();
  const optionsOf = (index: number): string[] => {
    let list = order.get(index);
    if (!list) {
      list = shuffled(options.get((slots[index] as PlanSlot).mealType) ?? [], random);
      order.set(index, list);
    }
    return list;
  };
  const place = (index: number, visited: Set<string>): boolean => {
    for (const uid of optionsOf(index)) {
      if (visited.has(uid)) continue;
      visited.add(uid);
      const holder = slotOf.get(uid);
      if (holder === undefined || place(holder, visited)) {
        assigned[index] = uid;
        slotOf.set(uid, index);
        return true;
      }
    }
    return false;
  };
  for (const index of shuffled(
    slots.map((_, position) => position),
    random,
  )) {
    place(index, new Set());
  }

  const short = mealTypes
    .filter((mealType) => !emptyMealTypes.includes(mealType))
    .map((mealType) => ({
      mealType,
      slots: input.dates.length,
      missing: slots.filter((slot, index) => slot.mealType === mealType && assigned[index] === null)
        .length,
    }))
    .filter((item) => item.missing > 0);
  const shortage: PlanShortage | null =
    short.length > 0
      ? { missing: short.reduce((total, item) => total + item.missing, 0), mealTypes: short }
      : null;

  let hasRepeats = false;
  if (shortage && input.allowRepeats) {
    // First how many times each recipe is used: always the least used so far,
    // so the repeats are spread evenly. Where each one goes is decided after.
    const usage = new Map<string, number>();
    for (const uid of assigned) if (uid !== null) usage.set(uid, (usage.get(uid) ?? 0) + 1);
    for (const { mealType } of shortage.mealTypes) {
      const own = slots.flatMap((slot, index) => (slot.mealType === mealType ? index : []));
      const chosen = own.flatMap((index) => assigned[index] ?? []);
      const choices = options.get(mealType) ?? [];
      while (chosen.length < own.length) {
        const least = Math.min(...choices.map((uid) => usage.get(uid) ?? 0));
        const uid = pickOne(
          choices.filter((option) => (usage.get(option) ?? 0) === least),
          random,
        ) as string;
        chosen.push(uid);
        usage.set(uid, (usage.get(uid) ?? 0) + 1);
        hasRepeats = true;
      }
      spreadOverDays(chosen, random).forEach((uid, position) => {
        assigned[own[position] as number] = uid;
      });
    }
    if (hasRepeats) separateRepeats(slots, assigned, mealTypes.length);
  }

  return {
    meals: slots.map((slot, index) => ({ ...slot, recipeUid: assigned[index] ?? null })),
    shortage,
    emptyMealTypes,
    hasRepeats,
  };
}

export interface ReplaceSlotInput {
  /** The plan as it is; only the slot asked for changes. */
  meals: readonly GeneratedMeal[];
  slot: PlanSlot;
  candidates: readonly PlanCandidate[];
  filters?: PlanGeneratorFilters | null;
  random?: RandomSource;
}

export interface ReplaceSlotResult {
  /** A new list; every other meal is the same object as before. */
  meals: GeneratedMeal[];
  /** What the slot holds now. */
  recipeUid: string | null;
  /** False when there was no other recipe to put there. */
  changed: boolean;
  /** The new recipe is also somewhere else in the plan (there was no unused one). */
  repeated: boolean;
}

/** Recipes that could take the place of the one in `slot`, unused ones first. */
function slotAlternatives(input: Omit<ReplaceSlotInput, 'random'>): {
  index: number;
  unused: string[];
  used: string[];
  /** Part of `used`: recipes another slot of the same day and meal type has (a repeated "Complemento"). */
  sameDay: Set<string>;
} {
  const index = input.meals.findIndex((meal) => isSamePlanSlot(meal, input.slot));
  if (index < 0) return { index, unused: [], used: [], sameDay: new Set() };
  const current = (input.meals[index] as GeneratedMeal).recipeUid;
  const others = input.meals.filter((_, position) => position !== index);
  const elsewhere = new Set(others.map((meal) => meal.recipeUid));
  const sameDay = new Set(
    others.flatMap((meal) =>
      meal.date === input.slot.date && meal.mealType === input.slot.mealType && meal.recipeUid
        ? meal.recipeUid
        : [],
    ),
  );
  const options = eligibleCandidates(input.candidates, input.filters)
    .filter((recipe) => recipe.mealTypes.includes(input.slot.mealType) && recipe.uid !== current)
    .map((recipe) => recipe.uid);
  return {
    index,
    unused: options.filter((uid) => !elsewhere.has(uid)),
    used: options.filter((uid) => elsewhere.has(uid)),
    sameDay,
  };
}

/** Whether "generate another" would change the slot. */
export function hasSlotAlternative(input: Omit<ReplaceSlotInput, 'random'>): boolean {
  const { unused, used } = slotAlternatives(input);
  return unused.length + used.length > 0;
}

/**
 * Picks another recipe for ONE slot: of its meal type, passing the filters,
 * different from the one it has and, while there is one, not used anywhere
 * else in the plan. When it has to repeat, it prefers a recipe that is not
 * already in another slot of the same day and meal type (two "Complemento"
 * of a day with the same recipe). The rest of the plan is not touched.
 */
export function replacePlanSlot(input: ReplaceSlotInput): ReplaceSlotResult {
  const random = input.random ?? Math.random;
  const { index, unused, used, sameDay } = slotAlternatives(input);
  const meals = input.meals.slice();
  const current = index < 0 ? null : (meals[index] as GeneratedMeal).recipeUid;
  if (index < 0 || unused.length + used.length === 0) {
    return { meals, recipeUid: current, changed: false, repeated: false };
  }

  let recipeUid = pickOne(unused, random);
  const repeated = recipeUid === undefined;
  if (recipeUid === undefined) {
    const usage = new Map<string, number>();
    meals.forEach((meal, position) => {
      if (position !== index && meal.recipeUid !== null) {
        usage.set(meal.recipeUid, (usage.get(meal.recipeUid) ?? 0) + 1);
      }
    });
    const notSameDay = used.filter((uid) => !sameDay.has(uid));
    recipeUid = pickRepeat(
      notSameDay.length > 0 ? notSameDay : used,
      meals.map((meal) => meal.recipeUid),
      mealNeighbours(meals, index),
      usage,
      random,
    );
  }
  if (recipeUid === undefined) {
    return { meals, recipeUid: current, changed: false, repeated: false };
  }
  meals[index] = { ...(meals[index] as GeneratedMeal), recipeUid };
  return { meals, recipeUid, changed: true, repeated };
}

// ---------------------------------------------------------------------------
// Slots added and removed by hand
// ---------------------------------------------------------------------------

/**
 * Indexes of the meals next to `meals[index]` in a plan whose days may have
 * different meals: the meal right before and after it on the same day, and
 * the same meal type on the day before and the day after.
 */
function mealNeighbours(meals: readonly PlanSlot[], index: number): number[] {
  const meal = meals[index];
  if (!meal) return [];
  const previousDay = addDays(meal.date, -1);
  const nextDay = addDays(meal.date, 1);
  const sameDay = meals.flatMap((other, position) => (other.date === meal.date ? position : []));
  const at = sameDay.indexOf(index);
  const result = [sameDay[at - 1], sameDay[at + 1]].filter(
    (position): position is number => position !== undefined,
  );
  meals.forEach((other, position) => {
    if (
      other.mealType === meal.mealType &&
      (other.date === previousDay || other.date === nextDay)
    ) {
      result.push(position);
    }
  });
  return result;
}

const slotId = planSlotKey;

/**
 * Meals day by day and, inside a day, in the order of `mealTypeOrder` (the
 * catalog's). Meal types the order does not know go last, by key. Slots of
 * the same day and meal type (repeated "Complemento") go by seq.
 */
export function sortPlanMeals<T extends PlanSlot>(
  meals: readonly T[],
  mealTypeOrder: readonly string[],
): T[] {
  const position = new Map(mealTypeOrder.map((mealType, index) => [mealType, index]));
  const rank = (mealType: string) => position.get(mealType) ?? Number.MAX_SAFE_INTEGER;
  return meals
    .slice()
    .sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        rank(a.mealType) - rank(b.mealType) ||
        (a.mealType < b.mealType ? -1 : a.mealType > b.mealType ? 1 : 0) ||
        planSlotSeq(a) - planSlotSeq(b),
    );
}

/**
 * The meal types of a plan whose slots are its meals: the ones at least one
 * day has, in the order of `mealTypeOrder`. A plan always keeps one (see
 * `removePlanSlot`), so the result is never empty for a valid plan.
 */
export function planMealTypesOf(
  meals: readonly PlanSlot[],
  mealTypeOrder: readonly string[],
): string[] {
  const used = new Set(meals.map((meal) => meal.mealType));
  const known = mealTypeOrder.filter((mealType) => used.has(mealType));
  const unknown = [...used].filter((mealType) => !mealTypeOrder.includes(mealType)).sort();
  return [...known, ...unknown];
}

/**
 * Meal types of `mealTypeOrder` that `date` can still take: what "Agregar
 * comida" offers. The ones it does not have yet and, for a repeatable type
 * ("Complemento"), also while the day has fewer than `maxRepeatsPerDay`.
 */
export function missingMealTypes(
  meals: readonly PlanSlot[],
  date: PlanDate,
  mealTypeOrder: readonly string[],
): string[] {
  return mealTypeOrder.filter((mealType) => nextPlanSlotSeq(meals, date, mealType) !== null);
}

/**
 * The seq a new slot of that day and meal type would get, or null when the
 * day cannot take another one. A non-repeatable type: 0 while the day does
 * not have it. A repeatable type: one after the highest the day has (so a new
 * "Complemento" goes last), or the lowest free one when that would pass the
 * limit; null with `maxRepeatsPerDay` of them.
 *
 * Seqs are never renumbered: removing "Complemento 1" leaves a gap that the
 * others keep. That way a slot keeps its identity while it exists, and
 * "Deshacer" can put a removed slot back where it was (see `restorablePlanSlot`).
 */
export function nextPlanSlotSeq(
  meals: readonly PlanSlot[],
  date: PlanDate,
  mealType: string,
): number | null {
  const taken = new Set(
    meals.flatMap((meal) =>
      meal.date === date && meal.mealType === mealType ? planSlotSeq(meal) : [],
    ),
  );
  if (!isRepeatableMealType(mealType)) return taken.size === 0 ? 0 : null;
  const max = PLAN_LIMITS.maxRepeatsPerDay;
  if (taken.size >= max) return null;
  const next = taken.size === 0 ? 0 : Math.max(...taken) + 1;
  if (next < max) return next;
  for (let seq = 0; seq < max; seq += 1) if (!taken.has(seq)) return seq;
  return null;
}

/**
 * Where "Deshacer" puts a removed slot back: the same slot when it is free.
 * When a repeatable slot's seq was taken meanwhile (another "Complemento"
 * was added), the next free one of that day; null when the day is full. A
 * non-repeatable slot always comes back as itself, replacing whatever the day
 * got meanwhile (as before seq existed).
 */
export function restorablePlanSlot(meals: readonly PlanSlot[], slot: PlanSlot): PlanSlot | null {
  const base = { date: slot.date, mealType: slot.mealType };
  if (!isRepeatableMealType(slot.mealType)) return base;
  if (!meals.some((meal) => isSamePlanSlot(meal, slot))) return { ...base, seq: planSlotSeq(slot) };
  const seq = nextPlanSlotSeq(meals, slot.date, slot.mealType);
  return seq === null ? null : { ...base, seq };
}

/** Meal types for which no candidate passes the filters: their slots can only stay empty. */
export function mealTypesWithoutCandidates(
  mealTypes: readonly string[],
  candidates: readonly PlanCandidate[],
  filters?: PlanGeneratorFilters | null,
): string[] {
  const eligible = eligibleCandidates(candidates, filters);
  return Array.from(new Set(mealTypes)).filter(
    (mealType) => !eligible.some((recipe) => recipe.mealTypes.includes(mealType)),
  );
}

export interface AddSlotInput {
  meals: readonly GeneratedMeal[];
  /**
   * The day and meal type to add; nothing changes if the plan already has
   * it. For a repeatable type without `seq`, a new slot after the ones the
   * day has (see `nextPlanSlotSeq`); with `seq`, exactly that one.
   */
  slot: PlanSlot;
  /** Catalog order of meal types, to place the new meal inside its day. */
  mealTypeOrder: readonly string[];
  candidates: readonly PlanCandidate[];
  filters?: PlanGeneratorFilters | null;
  random?: RandomSource;
}

export interface AddSlotResult {
  /** A new list in plan order; the other meals are the same objects as before. */
  meals: GeneratedMeal[];
  /** False when the plan already had that slot (or the day has every repeat it can). */
  added: boolean;
  /** The slot added, seq included; null when nothing was added. */
  slot: PlanSlot | null;
  /** Recipe chosen for the new slot; null when no recipe of that meal type passes the filters. */
  recipeUid: string | null;
  /** The recipe is also somewhere else in the plan (there was no unused one). */
  repeated: boolean;
}

/**
 * Adds one slot to a plan ("Agregar comida": a dessert on Tuesday) and fills
 * it the way "Generar otra" would: a recipe of that meal type that passes the
 * filters and, while there is one, is not used anywhere else in the plan.
 * Without any, the slot is added empty. The rest of the plan is not touched.
 */
export function addPlanSlot(input: AddSlotInput): AddSlotResult {
  const { date, mealType } = input.slot;
  const repeatable = isRepeatableMealType(mealType);
  const seq =
    repeatable && input.slot.seq === undefined
      ? nextPlanSlotSeq(input.meals, date, mealType)
      : planSlotSeq(input.slot);
  const invalid =
    seq === null || (!repeatable && seq !== 0) || seq < 0 || seq >= PLAN_LIMITS.maxRepeatsPerDay;
  if (invalid || input.meals.some((meal) => isSamePlanSlot(meal, { date, mealType, seq }))) {
    return {
      meals: input.meals.slice(),
      added: false,
      slot: null,
      recipeUid: null,
      repeated: false,
    };
  }
  // Only repeatable slots carry their seq; any other is 0 and keeps its old shape.
  const slot: PlanSlot = repeatable ? { date, mealType, seq } : { date, mealType };
  const meals = sortPlanMeals([...input.meals, { ...slot, recipeUid: null }], input.mealTypeOrder);
  const filled = replacePlanSlot({
    meals,
    slot,
    candidates: input.candidates,
    filters: input.filters,
    random: input.random,
  });
  return {
    meals: filled.meals,
    added: true,
    slot,
    recipeUid: filled.recipeUid,
    repeated: filled.repeated,
  };
}

/** Whether a slot can be removed: it exists and it is not the last one of the plan. */
export function canRemovePlanSlot(meals: readonly PlanSlot[], slot: PlanSlot): boolean {
  const key = slotId(slot);
  return meals.length > 1 && meals.some((meal) => slotId(meal) === key);
}

export interface RemoveSlotResult<T extends PlanSlot> {
  /** The plan without the slot; the same list content when nothing was removed. */
  meals: T[];
  /** The slot as it was, to undo; null when nothing was removed. */
  removed: T | null;
}

/**
 * Takes one slot out of a plan ("no dessert on Friday"). A day may end up
 * without meals, but the plan keeps at least one slot: removing the last one
 * does nothing (the API needs at least one meal type, and a plan without
 * meals has nothing to plan).
 */
export function removePlanSlot<T extends PlanSlot>(
  meals: readonly T[],
  slot: PlanSlot,
): RemoveSlotResult<T> {
  if (!canRemovePlanSlot(meals, slot)) return { meals: meals.slice(), removed: null };
  const key = slotId(slot);
  return {
    meals: meals.filter((meal) => slotId(meal) !== key),
    removed: meals.find((meal) => slotId(meal) === key) ?? null,
  };
}
