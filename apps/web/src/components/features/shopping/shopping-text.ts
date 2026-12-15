import type { SharedListItem } from '@despensa/types';
import {
  UNASSIGNED_STORE_LABEL,
  describeShoppingItem,
  formatDayName,
  formatPlanDate,
  groupShoppingItemsByStore,
  isShoppingItemExcluded,
  normalizeName,
  shoppingItemOrigin,
  shoppingItemsToBuy,
  type ShoppingItemText,
} from '@despensa/shared';
import type { LocalShoppingItem } from '@/data';
import { mealTypeName, type MealTypeNames } from '../plans/plan-text';

/** What the screen, the print view and the PDF need to draw one product. */
export interface ShoppingRow {
  uid: string;
  text: ShoppingItemText;
  checked: boolean;
  /** Names of the recipes it comes from, each once, in plan order. */
  recipeNames: string[];
  /** Added by hand while reviewing the pantry: it has no recipes of origin. */
  isManual: boolean;
  item: LocalShoppingItem;
}

export interface ShoppingSection {
  /** Stable key: the store uid, or `unassigned`. */
  key: string;
  /** Store name, or «Sin asignar». */
  title: string;
  isUnassigned: boolean;
  rows: ShoppingRow[];
}

function shoppingRow(item: LocalShoppingItem): ShoppingRow {
  const isManual = shoppingItemOrigin(item) === 'manual';
  return {
    uid: item.uid,
    text: describeShoppingItem(item),
    checked: item.checked,
    recipeNames: isManual ? [] : [...new Set(item.sources.map((source) => source.recipeName))],
    isManual,
    item,
  };
}

/**
 * The products to buy as sections by store, "Sin asignar" last (USER_FLOWS
 * §6). What the user already has ("Ya lo tengo") is left out: it is not
 * bought, counted, printed nor put in the PDF.
 */
export function shoppingSections(items: readonly LocalShoppingItem[]): ShoppingSection[] {
  return groupShoppingItemsByStore(shoppingItemsToBuy(items)).map((group) => ({
    key: group.storeUid ?? 'unassigned',
    title: group.storeName ?? UNASSIGNED_STORE_LABEL,
    isUnassigned: group.storeUid === null,
    rows: group.items.map(shoppingRow),
  }));
}

/** What the user already has at home, in list order. */
export function excludedRows(items: readonly LocalShoppingItem[]): ShoppingRow[] {
  return items
    .filter((item) => isShoppingItemExcluded(item))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(shoppingRow);
}

/** Bought and total of the products to buy: «8 de 23 comprados». */
export function shoppingProgress(items: readonly LocalShoppingItem[]): {
  checked: number;
  total: number;
} {
  const toBuy = shoppingItemsToBuy(items);
  return { checked: toBuy.filter((item) => item.checked).length, total: toBuy.length };
}

/**
 * «/despensa/revisar/?id=…»: "Revisa tu despensa" of a plan. `fromNewPlan`
 * is set right after accepting a plan, so the screen can say so.
 */
export function pantryReviewHref(planUid: string, options: { fromNewPlan?: boolean } = {}): string {
  const query = new URLSearchParams({ id: planUid });
  if (options.fromNewPlan) query.set('nuevo', '1');
  return `/despensa/revisar/?${query.toString()}`;
}

/** «/despensa/plan/?id=…&tab=compras»: the shopping list of a plan. */
export function shoppingListHref(planUid: string): string {
  return `/despensa/plan/?${new URLSearchParams({ id: planUid, tab: 'compras' }).toString()}`;
}

/** Label of a product added by hand, where the others say where they come from. */
export const MANUAL_ITEM_LABEL = 'Agregado por ti';

/** «8 de 23 comprados». */
export function progressText(checked: number, total: number): string {
  return `${checked} de ${total} ${total === 1 ? 'comprado' : 'comprados'}`;
}

/** «Comida del lunes 7 de diciembre · 1 taza»: one origin of a product. */
export function sourceText(
  source: LocalShoppingItem['sources'][number],
  names: MealTypeNames,
): string {
  return `${mealTypeName(names, source.mealType)} del ${formatDayName(source.date)} · ${source.quantityText} ${source.unitName}`;
}

/** «Dic 7, 2026 – Dic 13, 2026», or one date for a plan of one day. */
export function planDatesText(startDate: string, endDate: string): string {
  return startDate === endDate
    ? formatPlanDate(startDate)
    : `${formatPlanDate(startDate)} – ${formatPlanDate(endDate)}`;
}

const SHORT_MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

/** «Despensa · generado el 7 dic 2026», from a local date `YYYY-MM-DD`. */
export function generatedText(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `Despensa · generado el ${day} ${SHORT_MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** `lista-de-compras-semana-del-7-dic-2026.pdf`. */
export function shoppingPdfFileName(planName: string): string {
  const slug = normalizeName(planName)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug ? `lista-de-compras-${slug}.pdf` : 'lista-de-compras.pdf';
}

/** «740 ml de leche» for a product of a shared list, the same as in Compras. */
export function describeSharedItem(item: SharedListItem): ShoppingItemText {
  // Catalog units decide decimal or fraction by their uid; custom units read as fractions.
  return describeShoppingItem(item);
}

export interface SharedSection {
  key: string;
  title: string;
  isUnassigned: boolean;
  items: SharedListItem[];
}

/** The products of a shared list by store, "Sin asignar" last, in list order. */
export function sharedSections(items: readonly SharedListItem[]): SharedSection[] {
  return groupShoppingItemsByStore(
    items.map((item) => ({ ...item, storeUid: item.storeName })),
  ).map((group) => ({
    key: group.storeName ?? 'unassigned',
    title: group.storeName ?? UNASSIGNED_STORE_LABEL,
    isUnassigned: group.storeName === null,
    items: group.items,
  }));
}
