import {
  UNASSIGNED_STORE_LABEL,
  describeShoppingItem,
  formatDayName,
  formatPlanDate,
  groupShoppingItemsByStore,
  normalizeName,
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

/** The products of a list as sections by store, "Sin asignar" last (USER_FLOWS §6). */
export function shoppingSections(items: readonly LocalShoppingItem[]): ShoppingSection[] {
  return groupShoppingItemsByStore(items).map((group) => ({
    key: group.storeUid ?? 'unassigned',
    title: group.storeName ?? UNASSIGNED_STORE_LABEL,
    isUnassigned: group.storeUid === null,
    rows: group.items.map((item) => ({
      uid: item.uid,
      text: describeShoppingItem(item),
      checked: item.checked,
      recipeNames: [...new Set(item.sources.map((source) => source.recipeName))],
      item,
    })),
  }));
}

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
