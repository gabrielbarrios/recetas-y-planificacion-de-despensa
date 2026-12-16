/** Pantry plan vocabulary and calendar-date helpers shared by validation, the API and the UI. */

export const PLAN_TYPES = ['day', 'week', 'custom'] as const;
export type PlanType = (typeof PLAN_TYPES)[number];

export const PLAN_TYPE_LABELS: Record<PlanType, string> = {
  day: 'Día',
  week: 'Semana',
  custom: 'Personalizado',
};

export const PLAN_LIMITS = {
  nameMax: 80,
  /** Days of a `week` plan. */
  weekDays: 7,
  /** Longest `custom` plan, both ends included. */
  maxDays: 31,
  /** Most slots of a repeatable meal type on one day ("Complemento"). */
  maxRepeatsPerDay: 5,
} as const;

/**
 * Meal types a day may have more than once (USER_FLOWS §5): every other type
 * is at most one slot per day. Repeated slots of a day are told apart by
 * `seq` (0, 1, 2…; slots of other types always have seq 0).
 */
export const REPEATABLE_MEAL_TYPES: readonly string[] = ['complemento'];

export const isRepeatableMealType = (mealType: string): boolean =>
  REPEATABLE_MEAL_TYPES.includes(mealType);

/** A calendar date without time or zone: `YYYY-MM-DD`. */
export type PlanDate = string;

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Milliseconds of that date at UTC midnight, or null when it is not a real date. */
function utcTime(date: string): number | null {
  const match = DATE_SHAPE.exec(date);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  // Rejects 2026-02-30 and the like, which Date would roll over.
  return back.getUTCFullYear() === year &&
    back.getUTCMonth() === month - 1 &&
    back.getUTCDate() === day
    ? time
    : null;
}

export function isPlanDate(value: unknown): value is PlanDate {
  return typeof value === 'string' && utcTime(value) !== null;
}

const DAY_MS = 86_400_000;

/** `date` moved by `days` (may be negative). Throws on an invalid date. */
export function addDays(date: PlanDate, days: number): PlanDate {
  const time = utcTime(date);
  if (time === null) throw new RangeError(`Invalid plan date: ${date}`);
  return new Date(time + days * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `start` to `end`, both included; 0 or less when `end` is before `start`. */
export function daysInRange(start: PlanDate, end: PlanDate): number {
  const from = utcTime(start);
  const to = utcTime(end);
  if (from === null || to === null) throw new RangeError('Invalid plan date range');
  return Math.round((to - from) / DAY_MS) + 1;
}

/** Every date from `start` to `end`, both included; empty when the range is inverted. */
export function listPlanDates(start: PlanDate, end: PlanDate): PlanDate[] {
  const count = daysInRange(start, end);
  return Array.from({ length: Math.max(0, count) }, (_, index) => addDays(start, index));
}

/** The end date a plan of that type must have; `custom` keeps the one given. */
export function planEndDate(planType: PlanType, start: PlanDate, customEnd?: PlanDate): PlanDate {
  if (planType === 'day') return start;
  if (planType === 'week') return addDays(start, PLAN_LIMITS.weekDays - 1);
  return customEnd ?? start;
}
