/** How plan dates and names read in the interface (es-MX). Pure: no locale data needed. */
import { daysInRange, isPlanDate, type PlanDate, type PlanType } from './plan';

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

const WEEKDAYS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
] as const;

interface DateParts {
  year: number;
  /** 0–11. */
  month: number;
  day: number;
  /** 0 = Sunday. */
  weekday: number;
}

function parts(date: PlanDate): DateParts {
  if (!isPlanDate(date)) throw new RangeError(`Invalid plan date: ${date}`);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return {
    year,
    month: month - 1,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

const monthName = (month: number): string => MONTHS[month] as string;
const shortMonth = (month: number): string => monthName(month).slice(0, 3);
const weekdayName = (weekday: number): string => WEEKDAYS[weekday] as string;
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** «Sep 6, 2026»: the format of the plan card (DESIGN_SYSTEM §6.2). */
export function formatPlanDate(date: PlanDate): string {
  const { year, month, day } = parts(date);
  return `${capitalize(shortMonth(month))} ${day}, ${year}`;
}

/** «lunes 7 de septiembre de 2026». */
export function formatLongDate(date: PlanDate): string {
  const { year, month, day, weekday } = parts(date);
  return `${weekdayName(weekday)} ${day} de ${monthName(month)} de ${year}`;
}

/** «lunes 7 de septiembre»: how a slot names its day. */
export function formatDayName(date: PlanDate): string {
  const { month, day, weekday } = parts(date);
  return `${weekdayName(weekday)} ${day} de ${monthName(month)}`;
}

/** «lun 7 sep»: row header of the plan table. */
export function formatShortDay(date: PlanDate): string {
  const { month, day, weekday } = parts(date);
  return `${weekdayName(weekday).slice(0, 3)} ${day} ${shortMonth(month)}`;
}

/** «6 de septiembre de 2026». */
export function formatDayMonthYear(date: PlanDate): string {
  const { year, month, day } = parts(date);
  return `${day} de ${monthName(month)} de ${year}`;
}

/**
 * «del 6 al 12 de septiembre de 2026», «del 28 de noviembre al 3 de diciembre
 * de 2026», or «del 6 de septiembre de 2026» for a single day.
 */
export function formatPlanRange(start: PlanDate, end: PlanDate): string {
  const from = parts(start);
  const to = parts(end);
  if (start === end) return `del ${formatDayMonthYear(start)}`;
  if (from.year !== to.year)
    return `del ${formatDayMonthYear(start)} al ${formatDayMonthYear(end)}`;
  if (from.month !== to.month) {
    return `del ${from.day} de ${monthName(from.month)} al ${formatDayMonthYear(end)}`;
  }
  return `del ${from.day} al ${formatDayMonthYear(end)}`;
}

/** «7 dic 2026». */
function compactDate(date: PlanDate): string {
  const { year, month, day } = parts(date);
  return `${day} ${shortMonth(month)} ${year}`;
}

/**
 * The name proposed for a new plan: «Día 7 dic 2026», «Semana del 7 dic 2026»,
 * «Del 7 al 20 dic 2026». The user can change it.
 */
export function proposePlanName(planType: PlanType, start: PlanDate, end: PlanDate): string {
  if (planType === 'day' || start === end) return `Día ${compactDate(start)}`;
  if (planType === 'week') return `Semana del ${compactDate(start)}`;
  const from = parts(start);
  const to = parts(end);
  if (from.year !== to.year) return `Del ${compactDate(start)} al ${compactDate(end)}`;
  if (from.month !== to.month) {
    return `Del ${from.day} ${shortMonth(from.month)} al ${compactDate(end)}`;
  }
  return `Del ${from.day} al ${compactDate(end)}`;
}

/** «7 días», «1 día». */
export function formatPlanLength(start: PlanDate, end: PlanDate): string {
  const days = Math.max(1, daysInRange(start, end));
  return days === 1 ? '1 día' : `${days} días`;
}
