/**
 * Shopping list of a plan (USER_FLOWS §6, ARCHITECTURE D-06): pure aggregation
 * of the ingredients of every planned meal, and the rules that keep the marks
 * of a list when it is generated again. No storage, no clock, no randomness
 * other than the id generator the caller passes in.
 *
 * Amounts are exact fractions from start to end; nothing here uses floating
 * point except the last step of showing a metric total as a decimal.
 */
import { UNIT_SEED, type UnitDimension } from '../catalog/seed';
import type { PlanDate } from './plan';
import {
  addFractions,
  compareFractions,
  divideFractions,
  formatFraction,
  fractionsEqual,
  isValidFraction,
  multiplyFractions,
  reduceFraction,
  type Fraction,
} from './quantity';
import { SHOPPING_LIST_LIMITS, type ShoppingItemOrigin } from './shopping-list';
import { isConvertible, unitGroupKey, type ConvertibleUnit } from './units';

/** A unit as the device knows it: global or custom, with whatever fields it has. */
export interface ShoppingUnit {
  uid: string;
  name: string;
  namePlural?: string | null;
  abbreviation?: string | null;
  dimension?: UnitDimension;
  baseFactor?: Fraction | null;
}

export interface ShoppingStore {
  uid: string;
  name: string;
}

/** One ingredient line of a recipe, as recipes carry it. */
export interface ShoppingIngredientLine {
  ingredientUid: string;
  ingredientName: string;
  quantity: Fraction & { text?: string };
  unitUid: string;
  unitName: string;
  unitNamePlural?: string | null;
  storeUid?: string | null;
}

export interface ShoppingRecipe {
  uid: string;
  name: string;
  ingredients: readonly ShoppingIngredientLine[];
}

export interface ShoppingMeal {
  date: PlanDate;
  mealType: string;
  recipeUid: string | null;
}

/** Where part of a product comes from: one ingredient line of one planned meal. */
export interface ShoppingSource {
  recipeUid: string;
  recipeName: string;
  date: PlanDate;
  mealType: string;
  /** Amount as written in the recipe ("1 1/2"). */
  quantityText: string;
  /** Unit as written in the recipe, ready to read next to the amount ("tazas", "ml"). */
  unitName: string;
}

/** One row of the list: an ingredient, in one store, in one family of units. */
export interface ShoppingListLine {
  /** Identity of the product: ingredient + store + family of units. */
  key: string;
  ingredientUid: string;
  ingredientName: string;
  /** Total, in the unit below. */
  quantity: Fraction;
  unitUid: string;
  /** Ready to read next to the total: "kg", "piezas". */
  unitName: string;
  /** Null (with `storeName`): the product goes under "Sin asignar". */
  storeUid: string | null;
  storeName: string | null;
  sources: ShoppingSource[];
  sortOrder: number;
}

export interface BuildShoppingListInput {
  /** Every slot of the plan; empty ones are skipped. */
  meals: readonly ShoppingMeal[];
  /** Recipes available on the device. A meal whose recipe is not here is skipped. */
  recipes: readonly ShoppingRecipe[];
  /** Units the device knows (global catalog and custom ones). */
  units: readonly ShoppingUnit[];
  /** Live stores of the user. A line pointing at any other store is "Sin asignar". */
  stores: readonly ShoppingStore[];
}

const COLLATOR = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const ONE: Fraction = { num: 1, den: 1 };

function asConvertible(unit: ShoppingUnit | undefined, uid: string): ConvertibleUnit {
  const baseFactor = unit?.baseFactor && isValidFraction(unit.baseFactor) ? unit.baseFactor : null;
  const dimension = unit?.dimension ?? 'other';
  return { uid, dimension: baseFactor ? dimension : 'other', baseFactor };
}

function unitsByUid(units: readonly ShoppingUnit[]): Map<string, ShoppingUnit> {
  return new Map(units.map((unit) => [unit.uid, unit]));
}

/** True for 1, 1000, 1 000 000… and 1/1000, 1/1 000 000…: the steps of the metric scale. */
function isMetricStep(factor: Fraction): boolean {
  const { num, den } = reduceFraction(factor);
  let value = num === 1 ? den : den === 1 ? num : 0;
  if (value === 0) return false;
  while (value % 1000 === 0) value /= 1000;
  return value === 1;
}

function isMetricUnit(unit: ShoppingUnit): boolean {
  const convertible = asConvertible(unit, unit.uid);
  return (
    isConvertible(convertible) &&
    convertible.baseFactor !== null &&
    isMetricStep(convertible.baseFactor)
  );
}

/** Mass and volume units of the bundled catalog whose totals read as decimals (g, kg, mg, ml, l). */
const DECIMAL_UNIT_UIDS: ReadonlySet<string> = new Set(
  UNIT_SEED.filter((unit) => unit.dimension !== 'count' && isMetricUnit(unit)).map(
    (unit) => unit.uid,
  ),
);

/**
 * How a unit reads next to an amount: mass and volume units by their
 * abbreviation when they have one ("kg", "ml", "cda"); the rest by name in
 * lower case, plural unless the amount is exactly one ("1 pieza", "2 piezas",
 * "1/2 tazas").
 */
export function shoppingUnitLabel(
  unit: {
    name: string;
    namePlural?: string | null;
    abbreviation?: string | null;
    dimension?: UnitDimension;
  },
  amount: Fraction,
): string {
  const abbreviation = unit.abbreviation?.trim();
  if (abbreviation && (unit.dimension === 'mass' || unit.dimension === 'volume')) {
    return abbreviation;
  }
  const isOne = amount.num === amount.den;
  const name = isOne || !unit.namePlural ? unit.name : unit.namePlural;
  return name.trim().toLocaleLowerCase('es-MX');
}

/** Identity of a product: the same ingredient, in the same store, in units that add up. */
function productKey(ingredientUid: string, storeUid: string | null, unit: ConvertibleUnit): string {
  return `${ingredientUid}|${storeUid ?? ''}|${unitGroupKey(unit)}`;
}

/**
 * Key of a stored product or of a freshly built line. Two products with the
 * same key are "the same product" for the purposes of keeping a mark.
 */
export function shoppingProductKey(
  item: { ingredientUid: string; storeUid: string | null; unitUid: string },
  units: readonly ShoppingUnit[] | ReadonlyMap<string, ShoppingUnit>,
): string {
  const known = units instanceof Map ? units : unitsByUid(units as readonly ShoppingUnit[]);
  return productKey(
    item.ingredientUid,
    item.storeUid,
    asConvertible(known.get(item.unitUid), item.unitUid),
  );
}

/** Amount of a product in the base unit of its family, to compare two totals. */
function baseAmount(
  item: { quantity: Fraction; unitUid: string },
  known: ReadonlyMap<string, ShoppingUnit>,
): Fraction {
  const unit = asConvertible(known.get(item.unitUid), item.unitUid);
  return unit.baseFactor ? multiplyFractions(item.quantity, unit.baseFactor) : item.quantity;
}

/**
 * True when two products are the same amount of the same ingredient, in any
 * store and in any unit of one family (50 g and 1/20 kg): a mark made for
 * one still holds for the other.
 */
export function sameShoppingAmount(
  a: { ingredientUid: string; quantity: Fraction; unitUid: string },
  b: { ingredientUid: string; quantity: Fraction; unitUid: string },
  units: readonly ShoppingUnit[],
): boolean {
  const known = unitsByUid(units);
  return (
    shoppingProductKey({ ...a, storeUid: null }, known) ===
      shoppingProductKey({ ...b, storeUid: null }, known) &&
    fractionsEqual(baseAmount(a, known), baseAmount(b, known))
  );
}

interface Group {
  key: string;
  ingredientUid: string;
  ingredientName: string;
  storeUid: string | null;
  storeName: string | null;
  convertible: boolean;
  dimension: UnitDimension;
  /** In the base unit of the dimension when convertible; in the unit itself otherwise. */
  total: Fraction;
  /** Units the recipes wrote this product in, in order of appearance. */
  writtenUnits: string[];
  /** Label of a unit the device does not know, taken from the recipe line. */
  fallbackUnit: { name: string; namePlural: string | null };
  sources: ShoppingSource[];
}

interface DisplayUnit {
  unitUid: string;
  quantity: Fraction;
  unitName: string;
}

/**
 * The unit a total is shown in.
 *
 * - Units that do not convert (paquete, lata, custom units): the unit itself.
 * - Every line of the product was written in the same kitchen or counting
 *   unit (taza, cucharada, docena, unidad): that unit, so "2 tazas" + "1 taza"
 *   reads "3 tazas" and not "720 ml".
 * - Anything else (mixed units, or metric ones): the metric scale of the
 *   dimension (mg, g, kg · ml, l · pieza), taking the largest unit in which
 *   the total is at least 1. So 1500 g reads "1.5 kg", 740 ml stays "740 ml",
 *   1/2 g reads "500 mg" and 1 docena + 6 piezas reads "18 piezas".
 */
function pickDisplayUnit(
  group: Group,
  known: ReadonlyMap<string, ShoppingUnit>,
  catalog: readonly ShoppingUnit[],
): DisplayUnit {
  const first = group.writtenUnits[0] as string;
  const label = (uid: string, amount: Fraction): string =>
    shoppingUnitLabel(known.get(uid) ?? group.fallbackUnit, amount);

  if (!group.convertible) {
    return { unitUid: first, quantity: group.total, unitName: label(first, group.total) };
  }

  const inUnit = (uid: string): Fraction =>
    divideFractions(group.total, asConvertible(known.get(uid), uid).baseFactor ?? ONE);

  const firstUnit = known.get(first);
  const single = group.writtenUnits.length === 1;
  if (single && firstUnit && !isMetricUnit(firstUnit)) {
    const quantity = inUnit(first);
    return { unitUid: first, quantity, unitName: label(first, quantity) };
  }

  // One unit per step of the scale; of two with the same factor ("Pieza" and
  // "Unidad"), the one the recipes used, else the first of the catalog.
  const steps: ShoppingUnit[] = [];
  for (const unit of catalog) {
    if (asConvertible(unit, unit.uid).dimension !== group.dimension || !isMetricUnit(unit))
      continue;
    const factor = unit.baseFactor as Fraction;
    const at = steps.findIndex((step) => fractionsEqual(step.baseFactor as Fraction, factor));
    if (at === -1) steps.push(unit);
    else if (
      !group.writtenUnits.includes((steps[at] as ShoppingUnit).uid) &&
      group.writtenUnits.includes(unit.uid)
    ) {
      steps[at] = unit;
    }
  }
  if (steps.length === 0) {
    const quantity = inUnit(first);
    return { unitUid: first, quantity, unitName: label(first, quantity) };
  }
  steps.sort((a, b) => compareFractions(a.baseFactor as Fraction, b.baseFactor as Fraction));
  let chosen = steps[0] as ShoppingUnit;
  for (const step of steps) {
    if (compareFractions(group.total, step.baseFactor as Fraction) >= 0) chosen = step;
  }
  const quantity = inUnit(chosen.uid);
  return { unitUid: chosen.uid, quantity, unitName: label(chosen.uid, quantity) };
}

/**
 * Builds the shopping list of a plan (USER_FLOWS §6).
 *
 * - Every ingredient of every planned meal counts; a recipe in three meals
 *   counts three times. Amounts are the recipe's, not scaled by servings (Q-02).
 * - Lines are grouped by ingredient + store + family of units. Inside a
 *   convertible family (mass, volume, count) amounts are converted and added
 *   exactly; other units only add up with the very same unit.
 * - A line without a store, or whose store no longer exists, goes under
 *   "Sin asignar" (`storeUid` and `storeName` null).
 * - Empty slots and recipes that are not on the device are skipped.
 * - Order: stores alphabetically, "Sin asignar" last, products alphabetically
 *   inside each; `sortOrder` is the position in that order.
 *
 * A product keeps at most `SHOPPING_LIST_LIMITS.sourcesMax` origins: beyond
 * that the total still counts every line, only the detail is cut.
 */
export function buildShoppingList(input: BuildShoppingListInput): ShoppingListLine[] {
  const known = unitsByUid(input.units);
  const recipes = new Map(input.recipes.map((recipe) => [recipe.uid, recipe]));
  const stores = new Map(input.stores.map((store) => [store.uid, store]));
  const groups = new Map<string, Group>();

  // Day by day; inside a day, the order the plan gives its meals.
  const meals = input.meals
    .map((meal, index) => ({ meal, index }))
    .sort(
      (a, b) =>
        (a.meal.date < b.meal.date ? -1 : a.meal.date > b.meal.date ? 1 : 0) || a.index - b.index,
    );

  for (const { meal } of meals) {
    const recipe = meal.recipeUid ? recipes.get(meal.recipeUid) : undefined;
    if (!recipe) continue;

    for (const line of recipe.ingredients) {
      if (!line || !isValidFraction(line.quantity)) continue;
      const amount = reduceFraction(line.quantity);
      const unit = asConvertible(known.get(line.unitUid), line.unitUid);
      const store = line.storeUid ? stores.get(line.storeUid) : undefined;
      const storeUid = store?.uid ?? null;
      const key = productKey(line.ingredientUid, storeUid, unit);
      const convertible = isConvertible(unit);
      const inBase =
        convertible && unit.baseFactor ? multiplyFractions(amount, unit.baseFactor) : amount;

      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          ingredientUid: line.ingredientUid,
          ingredientName: line.ingredientName,
          storeUid,
          storeName: store?.name ?? null,
          convertible,
          dimension: unit.dimension,
          total: inBase,
          writtenUnits: [line.unitUid],
          fallbackUnit: { name: line.unitName, namePlural: line.unitNamePlural ?? null },
          sources: [],
        };
        groups.set(key, group);
      } else {
        group.total = addFractions(group.total, inBase);
        if (!group.writtenUnits.includes(line.unitUid)) group.writtenUnits.push(line.unitUid);
      }

      if (group.sources.length < SHOPPING_LIST_LIMITS.sourcesMax) {
        group.sources.push({
          recipeUid: recipe.uid,
          recipeName: recipe.name,
          date: meal.date,
          mealType: meal.mealType,
          quantityText: line.quantity.text?.trim() || formatFraction(amount),
          unitName: shoppingUnitLabel(
            known.get(line.unitUid) ?? {
              name: line.unitName,
              namePlural: line.unitNamePlural ?? null,
            },
            amount,
          ),
        });
      }
    }
  }

  const lines = [...groups.values()].map((group): ShoppingListLine => {
    const display = pickDisplayUnit(group, known, input.units);
    return {
      key: group.key,
      ingredientUid: group.ingredientUid,
      ingredientName: group.ingredientName,
      quantity: display.quantity,
      unitUid: display.unitUid,
      unitName: display.unitName,
      storeUid: group.storeUid,
      storeName: group.storeName,
      sources: group.sources,
      sortOrder: 0,
    };
  });

  lines.sort(
    (a, b) =>
      // "Sin asignar" after every store.
      Number(a.storeName === null) - Number(b.storeName === null) ||
      COLLATOR.compare(a.storeName ?? '', b.storeName ?? '') ||
      (a.storeUid ?? '').localeCompare(b.storeUid ?? '') ||
      COLLATOR.compare(a.ingredientName, b.ingredientName) ||
      COLLATOR.compare(a.unitName, b.unitName) ||
      a.key.localeCompare(b.key),
  );
  return lines.map((line, index) => ({ ...line, sortOrder: index }));
}

// ---------------------------------------------------------------------------
// Regeneration
// ---------------------------------------------------------------------------

/** A product of a stored list: a line plus its identity and its mark. */
export interface ShoppingListItemState extends Omit<ShoppingListLine, 'key'> {
  uid: string;
  /**
   * `recipes`: computed from the plan. `manual`: added by hand while
   * reviewing the pantry; it has no sources and no regeneration touches it.
   */
  origin: ShoppingItemOrigin;
  /** Already at home: kept in the list but not bought, counted or printed. */
  excluded: boolean;
  checked: boolean;
  /** When the mark last changed; null if it never did. */
  checkedAt: string | null;
}

/** Stored products may predate `origin` and `excluded`: these read them with their defaults. */
export function shoppingItemOrigin(item: {
  origin?: ShoppingItemOrigin | null;
}): ShoppingItemOrigin {
  return item.origin === 'manual' ? 'manual' : 'recipes';
}

export function isShoppingItemExcluded(item: { excluded?: boolean | null }): boolean {
  return item.excluded === true;
}

const isManual = (item: { origin?: ShoppingItemOrigin | null }): boolean =>
  shoppingItemOrigin(item) === 'manual';

/**
 * Puts the products of a list in list order and numbers them again: stores
 * alphabetically with "Sin asignar" last, then the ingredient, and a product
 * added by hand after the one of the recipes with the same name. Products of
 * one store stay together, which is what grouping by store relies on.
 */
export function orderShoppingItems<
  T extends {
    uid: string;
    ingredientName: string;
    unitName: string;
    storeUid: string | null;
    storeName: string | null;
    sortOrder: number;
    origin?: ShoppingItemOrigin | null;
  },
>(items: readonly T[]): T[] {
  return items
    .slice()
    .sort(
      (a, b) =>
        Number(a.storeUid === null) - Number(b.storeUid === null) ||
        COLLATOR.compare(a.storeName ?? '', b.storeName ?? '') ||
        (a.storeUid ?? '').localeCompare(b.storeUid ?? '') ||
        COLLATOR.compare(a.ingredientName, b.ingredientName) ||
        Number(isManual(a)) - Number(isManual(b)) ||
        a.sortOrder - b.sortOrder ||
        COLLATOR.compare(a.unitName, b.unitName) ||
        a.uid.localeCompare(b.uid),
    )
    .map((item, index) => (item.sortOrder === index ? item : { ...item, sortOrder: index }));
}

export interface ReconcileShoppingListInput {
  /** Products of the list as it is stored. */
  previous: readonly ShoppingListItemState[];
  /** The list as it comes out of `buildShoppingList` now. */
  lines: readonly ShoppingListLine[];
  units: readonly ShoppingUnit[];
  newId: () => string;
}

/**
 * Generates a list again without losing what was already bought, nor what
 * the user decided while reviewing the pantry.
 *
 * A product is "the same" when its ingredient, store and family of units are
 * the same. If its amount did not change either, it keeps its `uid` and its
 * mark (whatever else changed: names, origins, position, even the unit the
 * total reads in). If the amount changed it comes back unmarked and with a
 * NEW `uid`: a mark says "I bought this much", so one made for the old amount
 * (here, or on another device that has not synced yet) must not land on the
 * new one. Marks still on their way for the old `uid` find nothing and are
 * dropped. Products that are no longer needed disappear.
 *
 * "Ya lo tengo" (`excluded`) belongs to the product, not to its amount: it
 * stays even when the amount changes (having oil at home does not depend on
 * how much the recipes ask for). Products added by hand (`origin: manual`)
 * come back exactly as they were, also when one names the same ingredient as
 * a product of the recipes: they are separate rows and never merge.
 */
export function reconcileShoppingList(input: ReconcileShoppingListInput): ShoppingListItemState[] {
  const known = unitsByUid(input.units);
  const previous = new Map<string, ShoppingListItemState>();
  const manual: ShoppingListItemState[] = [];
  for (const item of input.previous) {
    if (isManual(item)) {
      manual.push({ ...item, origin: 'manual', excluded: isShoppingItemExcluded(item) });
      continue;
    }
    const key = shoppingProductKey(item, known);
    if (!previous.has(key)) previous.set(key, item);
  }

  const fromRecipes = input.lines.map((line): ShoppingListItemState => {
    const { key, ...content } = line;
    const before = previous.get(key);
    const excluded = before !== undefined && isShoppingItemExcluded(before);
    const same =
      before !== undefined && fractionsEqual(baseAmount(before, known), baseAmount(line, known));
    return same
      ? {
          ...content,
          uid: before.uid,
          origin: 'recipes',
          excluded,
          checked: before.checked,
          checkedAt: before.checkedAt,
        }
      : {
          ...content,
          uid: input.newId(),
          origin: 'recipes',
          excluded,
          checked: false,
          checkedAt: null,
        };
  });
  return manual.length === 0 ? fromRecipes : orderShoppingItems([...fromRecipes, ...manual]);
}

function sameSources(a: readonly ShoppingSource[], b: readonly ShoppingSource[]): boolean {
  return (
    a.length === b.length &&
    a.every((source, index) => {
      const other = b[index] as ShoppingSource;
      return (
        source.recipeUid === other.recipeUid &&
        source.recipeName === other.recipeName &&
        source.date === other.date &&
        source.mealType === other.mealType &&
        source.quantityText === other.quantityText &&
        source.unitName === other.unitName
      );
    })
  );
}

/**
 * True when a stored list says exactly what the plan would generate now,
 * marks aside. False means "Actualizar lista" has something to do. Products
 * added by hand and "Ya lo tengo" are the user's, not the recipes': they
 * never make a list out of date.
 */
export function shoppingListIsCurrent(
  stored: readonly (Omit<
    ShoppingListItemState,
    'uid' | 'checked' | 'checkedAt' | 'origin' | 'excluded'
  > & {
    origin?: ShoppingItemOrigin | null;
  })[],
  lines: readonly ShoppingListLine[],
  units: readonly ShoppingUnit[],
): boolean {
  const fromRecipes = stored
    .filter((item) => !isManual(item))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (fromRecipes.length !== lines.length) return false;
  const known = unitsByUid(units);
  // Same products, in the same order (manual products in between shift the
  // numbers, not the order).
  return lines.every((line, index) => {
    const item = fromRecipes[index];
    return (
      item !== undefined &&
      shoppingProductKey(item, known) === line.key &&
      fractionsEqual(item.quantity, line.quantity) &&
      item.unitUid === line.unitUid &&
      item.unitName === line.unitName &&
      item.ingredientName === line.ingredientName &&
      item.storeName === line.storeName &&
      sameSources(item.sources, line.sources)
    );
  });
}

function markTime(checkedAt: string | null): number {
  if (checkedAt === null) return Number.NEGATIVE_INFINITY;
  const time = Date.parse(checkedAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/**
 * Two copies of the same list (this device's and the server's) made into one
 * set of marks: `base` with, for each product, the more recent of its mark
 * and the mark `other` has for the same product and amount. The same rule the
 * server applies to two marks of one product (API_SPECIFICATION §7).
 */
export function mergeShoppingMarks<T extends ShoppingListItemState>(
  base: readonly T[],
  other: readonly ShoppingListItemState[],
  units: readonly ShoppingUnit[],
): T[] {
  const known = unitsByUid(units);
  const byUid = new Map(other.map((item) => [item.uid, item]));
  const byKey = new Map<string, ShoppingListItemState>();
  for (const item of other) {
    if (isManual(item)) continue;
    const key = shoppingProductKey(item, known);
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return base.map((item) => {
    // A product added by hand is only ever itself: it is matched by uid.
    const twin =
      byUid.get(item.uid) ??
      (isManual(item) ? undefined : byKey.get(shoppingProductKey(item, known)));
    if (!twin || !fractionsEqual(baseAmount(twin, known), baseAmount(item, known))) return item;
    return markTime(twin.checkedAt) > markTime(item.checkedAt)
      ? { ...item, checked: twin.checked, checkedAt: twin.checkedAt }
      : item;
  });
}

/**
 * Two copies of one list (the server's `base` and this device's `local`)
 * made into one set of the user's choices, before generating it again:
 * "Ya lo tengo" as this device says for every product it has (it is what the
 * user sees here), and the products added by hand on either side, this
 * device's version first. Marks are not touched: see `mergeShoppingMarks`.
 */
export function combineShoppingChoices(
  base: readonly ShoppingListItemState[],
  local: readonly ShoppingListItemState[],
  units: readonly ShoppingUnit[],
): ShoppingListItemState[] {
  if (base === local) return local.slice();
  const known = unitsByUid(units);
  const excludedHere = new Map<string, boolean>();
  for (const item of local) {
    if (isManual(item)) continue;
    const key = shoppingProductKey(item, known);
    if (!excludedHere.has(key)) excludedHere.set(key, isShoppingItemExcluded(item));
  }
  const localManual = local.filter(isManual);
  const mine = new Set(localManual.map((item) => item.uid));
  const fromBase = base.flatMap((item): ShoppingListItemState[] => {
    if (isManual(item)) return mine.has(item.uid) ? [] : [item];
    const here = excludedHere.get(shoppingProductKey(item, known));
    return [here === undefined ? item : { ...item, excluded: here }];
  });
  return [...fromBase, ...localManual];
}

/** The products to buy: everything but what the user already has at home. */
export function shoppingItemsToBuy<T extends { excluded?: boolean | null }>(
  items: readonly T[],
): T[] {
  return items.filter((item) => !isShoppingItemExcluded(item));
}

// ---------------------------------------------------------------------------
// Reading a product
// ---------------------------------------------------------------------------

const DECIMALS = 3;

/** Decimal form with up to three places, rounded half up, without trailing zeros. */
function formatDecimal(value: Fraction): string {
  const scale = 10n ** BigInt(DECIMALS);
  const num = BigInt(value.num) * scale;
  const den = BigInt(value.den);
  const rounded = (num * 2n + den) / (den * 2n);
  const whole = rounded / scale;
  const rest = (rounded % scale).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return rest === '' ? whole.toString() : `${whole}.${rest}`;
}

/** Largest denominator still read as a kitchen fraction ("1 3/8"). */
const FRACTION_MAX_DENOMINATOR = 16;

/**
 * How a total reads. Whole numbers as they are; metric totals (g, kg, mg, ml,
 * l) as decimals, "1.5"; everything else as a kitchen fraction, "1 1/2",
 * unless the fraction is too odd to read, which becomes a decimal too.
 */
export function formatShoppingQuantity(quantity: Fraction, unitUid?: string): string {
  const reduced = reduceFraction(quantity);
  if (reduced.den === 1) return String(reduced.num);
  if (unitUid !== undefined && DECIMAL_UNIT_UIDS.has(unitUid)) return formatDecimal(reduced);
  return reduced.den <= FRACTION_MAX_DENOMINATOR ? formatFraction(reduced) : formatDecimal(reduced);
}

export interface ShoppingItemText {
  /** "2 kg": amount and unit. */
  amount: string;
  /** "de pollo". */
  ingredient: string;
  /** "2 kg de pollo": the accessible name of the product. */
  full: string;
}

/** «2 kg de pollo», in the pieces the interface, the print view and the PDF draw. */
export function describeShoppingItem(item: {
  quantity: Fraction;
  unitUid: string;
  unitName: string;
  ingredientName: string;
}): ShoppingItemText {
  const amount = `${formatShoppingQuantity(item.quantity, item.unitUid)} ${item.unitName}`.trim();
  const ingredient = `de ${item.ingredientName.trim().toLocaleLowerCase('es-MX')}`;
  return { amount, ingredient, full: `${amount} ${ingredient}` };
}

export interface ShoppingStoreGroup<T> {
  /** Null for "Sin asignar". */
  storeUid: string | null;
  storeName: string | null;
  items: T[];
}

/** Products in list order, split into one group per store; "Sin asignar" comes last. */
export function groupShoppingItemsByStore<
  T extends { storeUid: string | null; storeName: string | null; sortOrder: number },
>(items: readonly T[]): ShoppingStoreGroup<T>[] {
  const groups: ShoppingStoreGroup<T>[] = [];
  const sorted = items
    .slice()
    .sort(
      (a, b) =>
        Number(a.storeUid === null) - Number(b.storeUid === null) || a.sortOrder - b.sortOrder,
    );
  for (const item of sorted) {
    const last = groups.at(-1);
    if (last && last.storeUid === item.storeUid) last.items.push(item);
    else groups.push({ storeUid: item.storeUid, storeName: item.storeName, items: [item] });
  }
  return groups;
}
