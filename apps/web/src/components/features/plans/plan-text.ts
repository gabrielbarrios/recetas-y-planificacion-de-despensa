import {
  COST_LABELS,
  DIFFICULTY_LABELS,
  formatDayName,
  formatDuration,
  type PlanGeneratorFilters,
  type PlanSlot,
} from '@despensa/shared';

export type MealTypeNames = ReadonlyMap<string, string>;

export function mealTypeName(names: MealTypeNames, key: string): string {
  return names.get(key) ?? key;
}

/** «Comida del lunes 7 de diciembre»: how a slot is named to the user and to screen readers. */
export function slotLabel(slot: PlanSlot, names: MealTypeNames): string {
  return `${mealTypeName(names, slot.mealType)} del ${formatDayName(slot.date)}`;
}

/** «Quitar postre del viernes 11 de diciembre»: the name of "Quitar" in a slot. */
export function removeSlotLabel(slot: PlanSlot, names: MealTypeNames): string {
  return `Quitar ${mealTypeName(names, slot.mealType).toLocaleLowerCase('es-MX')} del ${formatDayName(slot.date)}`;
}

/**
 * «Agregar espacio: Postre del viernes 11 de diciembre»: a missing slot of the
 * plan table. Not «Agregar comida al…», which is the action of the whole day
 * (and would read the same for the meal type "Comida").
 */
export function addSlotLabel(slot: PlanSlot, names: MealTypeNames): string {
  return `Agregar espacio: ${slotLabel(slot, names)}`;
}

/** «Agregar comida al martes 8 de diciembre»: "Agregar comida" of a day. */
export function addMealLabel(date: string): string {
  return `Agregar comida al ${formatDayName(date)}`;
}

/** «Comida, Cena y Postre». */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`;
}

export function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase('es-MX') + text.slice(1);
}

/** The filters of a plan, one line each; empty when it has none. */
export function describeFilters(filters: PlanGeneratorFilters): string[] {
  const lines: string[] = [];
  const { durationMin, durationMax } = filters;
  if (durationMin !== null && durationMax !== null) {
    lines.push(`Duración: de ${formatDuration(durationMin)} a ${formatDuration(durationMax)}`);
  } else if (durationMin !== null) {
    lines.push(`Duración: desde ${formatDuration(durationMin)}`);
  } else if (durationMax !== null) {
    lines.push(`Duración: hasta ${formatDuration(durationMax)}`);
  }
  if (filters.difficulties.length > 0) {
    lines.push(
      `Dificultad: ${listText(filters.difficulties.map((value) => DIFFICULTY_LABELS[value].toLocaleLowerCase('es-MX')))}`,
    );
  }
  if (filters.costs.length > 0) {
    lines.push(
      `Costo: ${listText(filters.costs.map((value) => COST_LABELS[value].name.toLocaleLowerCase('es-MX')))}`,
    );
  }
  return lines;
}

export function hasPlanFilters(filters: PlanGeneratorFilters): boolean {
  return describeFilters(filters).length > 0;
}
