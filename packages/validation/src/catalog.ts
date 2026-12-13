import { z } from 'zod';
import { RECIPE_LIMITS } from '@despensa/shared';
import { syncedResourceSchema, uidSchema, writeEnvelopeSchema } from './sync';
import { lineSchema } from './text';

const fractionSchema = z.object({ num: z.number().int().min(1), den: z.number().int().min(1) });

export const unitDimensionSchema = z.enum(['mass', 'volume', 'count', 'other']);

// ---------------------------------------------------------------------------
// Global catalog (GET /catalog)
// ---------------------------------------------------------------------------

export const catalogMealTypeSchema = z.object({
  key: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
});

export const catalogIngredientSchema = z.object({
  uid: uidSchema,
  name: z.string(),
  synonyms: z.array(z.string()),
});

export const catalogUnitSchema = z.object({
  uid: uidSchema,
  name: z.string(),
  namePlural: z.string(),
  abbreviation: z.string().nullable(),
  dimension: unitDimensionSchema,
  baseFactor: fractionSchema.nullable(),
});

export const catalogSchema = z.object({
  catalogVersion: z.number().int().min(0),
  mealTypes: z.array(catalogMealTypeSchema),
  ingredients: z.array(catalogIngredientSchema),
  units: z.array(catalogUnitSchema),
});

export const catalogQuerySchema = z.object({
  since: z
    .string()
    .regex(/^\d{1,9}$/, 'since debe ser un entero mayor o igual a 0.')
    .transform(Number)
    .optional(),
});

// ---------------------------------------------------------------------------
// Custom ingredients and units (synced, owned by the user)
// ---------------------------------------------------------------------------

export const ingredientDataSchema = z.object({
  name: lineSchema({
    required: 'Escribe el nombre del ingrediente.',
    max: RECIPE_LIMITS.ingredientNameMax,
    tooLong: `El nombre debe tener máximo ${RECIPE_LIMITS.ingredientNameMax} caracteres.`,
  }),
});
export const ingredientWriteSchema = writeEnvelopeSchema(ingredientDataSchema);

/** A custom ingredient in responses and in the change feed. */
export const customIngredientSchema = syncedResourceSchema.extend({
  name: z.string(),
  scope: z.literal('custom'),
  /**
   * uid of the global ingredient moderation merged this one into; null (or
   * absent in records created on the device) while it stands on its own.
   */
  mergedIntoUid: uidSchema.nullable().optional(),
});

export const unitDataSchema = z.object({
  name: lineSchema({
    required: 'Escribe el nombre de la unidad.',
    max: RECIPE_LIMITS.unitNameMax,
    tooLong: `El nombre debe tener máximo ${RECIPE_LIMITS.unitNameMax} caracteres.`,
  }),
  namePlural: z
    .string()
    .transform((value) => value.trim().replace(/\s+/g, ' '))
    .pipe(z.string().max(RECIPE_LIMITS.unitNameMax))
    .nullish()
    .transform((value) => (value ? value : null)),
});
export const unitWriteSchema = writeEnvelopeSchema(unitDataSchema);

/** A custom unit in responses and in the change feed. Never convertible. */
export const customUnitSchema = syncedResourceSchema.extend({
  name: z.string(),
  namePlural: z.string().nullable(),
  scope: z.literal('custom'),
  /** uid of the global unit moderation merged this one into, if any. */
  mergedIntoUid: uidSchema.nullable().optional(),
});

/**
 * `meta` of PUT /ingredients/:uid and PUT /units/:uid when the name already
 * exists in the global catalog: `data` is then the global entry and the client
 * replaces its local reference (API_SPECIFICATION §3).
 */
export const catalogResolutionMetaSchema = z.object({
  resolvedTo: z.literal('global'),
  globalUid: uidSchema,
});
