import { z } from 'zod';
import {
  PLAN_LIMITS,
  PLAN_TYPES,
  RECIPE_COSTS,
  RECIPE_DIFFICULTIES,
  RECIPE_LIMITS,
  daysInRange,
  isPlanDate,
  isRepeatableMealType,
  planEndDate,
} from '@despensa/shared';
import { mealTypeKeySchema } from './recipe';
import { syncedResourceSchema, uidSchema, writeEnvelopeSchema } from './sync';
import { lineSchema } from './text';

const P = PLAN_LIMITS;
const R = RECIPE_LIMITS;

const DATE = 'La fecha debe tener el formato AAAA-MM-DD.';
export const planDateSchema = z.string({ error: DATE }).refine(isPlanDate, DATE);

const DURATION = `La duración debe ser un entero entre ${R.durationMin} y ${R.durationMax} minutos.`;
const durationBound = z
  .number({ error: DURATION })
  .int(DURATION)
  .min(R.durationMin, DURATION)
  .max(R.durationMax, DURATION)
  .nullish()
  .transform((value) => value ?? null);

const uniqueList = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((values) => Array.from(new Set(values ?? [])));

/** The optional filters the plan was generated with (kept to regenerate a slot later). */
export const planFiltersSchema = z
  .object({
    durationMin: durationBound,
    durationMax: durationBound,
    difficulties: uniqueList(z.enum(RECIPE_DIFFICULTIES)),
    costs: uniqueList(z.enum(RECIPE_COSTS)),
  })
  .refine(
    (filters) =>
      filters.durationMin === null ||
      filters.durationMax === null ||
      filters.durationMin <= filters.durationMax,
    { path: ['durationMax'], message: 'La duración máxima no puede ser menor que la mínima.' },
  );

const EMPTY_FILTERS = { durationMin: null, durationMax: null, difficulties: [], costs: [] };

/** One slot of the plan: a day and a meal type, with or without a recipe. */
export const planMealDataSchema = z.object({
  date: planDateSchema,
  mealType: mealTypeKeySchema,
  /**
   * Which slot of that day and meal type: 0, or 0..maxRepeatsPerDay-1 for a
   * repeatable type (REPEATABLE_MEAL_TYPES). Missing means 0 (older clients).
   */
  seq: z
    .number()
    .int()
    .min(0)
    .max(P.maxRepeatsPerDay - 1)
    .nullish()
    .transform((value) => value ?? 0),
  /** Null: the slot was left empty. */
  recipeUid: uidSchema.nullish().transform((value) => value ?? null),
});

/** `data` of PUT /pantry-plans/:uid (API_SPECIFICATION §7). */
export const planDataSchema = z
  .object({
    name: lineSchema({
      required: 'Escribe el nombre del plan.',
      max: P.nameMax,
      tooLong: `El nombre debe tener máximo ${P.nameMax} caracteres.`,
    }),
    planType: z.enum(PLAN_TYPES, 'Tipo de plan no válido.'),
    startDate: planDateSchema,
    endDate: planDateSchema,
    mealTypes: z
      .array(mealTypeKeySchema, { error: 'Elige al menos un tipo de comida.' })
      .min(1, 'Elige al menos un tipo de comida.')
      .transform((keys) => Array.from(new Set(keys))),
    filters: planFiltersSchema.nullish().transform((value) => value ?? EMPTY_FILTERS),
    meals: z.array(planMealDataSchema, { error: 'El plan necesita sus comidas.' }),
  })
  .superRefine((plan, context) => {
    // An invalid date was already reported by its own field, and this check
    // still runs after it: the date helpers throw on such a value.
    if (!isPlanDate(plan.startDate) || !isPlanDate(plan.endDate)) return;
    const days = daysInRange(plan.startDate, plan.endDate);
    if (days < 1) {
      context.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'La fecha de fin no puede ser anterior a la de inicio.',
      });
      return;
    }
    if (plan.planType !== 'custom' && plan.endDate !== planEndDate(plan.planType, plan.startDate)) {
      context.addIssue({
        code: 'custom',
        path: ['endDate'],
        message:
          plan.planType === 'day'
            ? 'Un plan de un día termina el mismo día que empieza.'
            : 'Un plan de una semana dura siete días.',
      });
      return;
    }
    if (days > P.maxDays) {
      context.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: `Un plan puede durar máximo ${P.maxDays} días.`,
      });
      return;
    }

    const allowed = new Set<string>(plan.mealTypes);
    const seen = new Set<string>();
    plan.meals.forEach((meal, index) => {
      if (meal.date < plan.startDate || meal.date > plan.endDate) {
        context.addIssue({
          code: 'custom',
          path: ['meals', index, 'date'],
          message: 'La comida está fuera de las fechas del plan.',
        });
      }
      if (!allowed.has(meal.mealType)) {
        context.addIssue({
          code: 'custom',
          path: ['meals', index, 'mealType'],
          message: 'Ese tipo de comida no es parte del plan.',
        });
      }
      if (meal.seq > 0 && !isRepeatableMealType(meal.mealType)) {
        context.addIssue({
          code: 'custom',
          path: ['meals', index, 'seq'],
          message: 'Ese tipo de comida solo puede ir una vez por día.',
        });
      }
      const slot = `${meal.date}|${meal.mealType}|${meal.seq}`;
      if (seen.has(slot)) {
        context.addIssue({
          code: 'custom',
          path: ['meals', index],
          message: 'Hay dos comidas para el mismo día y tipo de comida.',
        });
      }
      seen.add(slot);
    });
  });

export const planWriteSchema = writeEnvelopeSchema(planDataSchema);

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export const planMealSchema = z.object({
  date: z.string(),
  mealType: z.string(),
  seq: z.number().int().min(0).default(0),
  recipeUid: uidSchema.nullable(),
  /** Copy of the name when it was assigned: survives the recipe being deleted. */
  recipeName: z.string().nullable(),
});

/** Plan as returned by the API and carried by the change feed. */
export const planSchema = syncedResourceSchema.extend({
  name: z.string(),
  planType: z.enum(PLAN_TYPES),
  startDate: z.string(),
  endDate: z.string(),
  mealTypes: z.array(z.string()),
  filters: z.object({
    durationMin: z.number().int().nullable(),
    durationMax: z.number().int().nullable(),
    difficulties: z.array(z.enum(RECIPE_DIFFICULTIES)),
    costs: z.array(z.enum(RECIPE_COSTS)),
  }),
  meals: z.array(planMealSchema),
});
