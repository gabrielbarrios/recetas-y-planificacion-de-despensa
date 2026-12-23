import { z } from 'zod';
import {
  MEAL_TYPE_KEYS,
  RECIPE_COSTS,
  RECIPE_DIFFICULTIES,
  RECIPE_LIMITS,
  RECIPE_VISIBILITIES,
  youtubeVideoId,
  youtubeWatchUrl,
} from '@despensa/shared';
import { quantitySchema } from './quantity';
import { shareTokenSchema } from './shared-list';
import { syncedResourceSchema, uidSchema, writeEnvelopeSchema } from './sync';
import { cleanMultiline, lineSchema } from './text';

const L = RECIPE_LIMITS;

export const mealTypeKeySchema = z.enum(MEAL_TYPE_KEYS, 'Tipo de comida no válido.');

export const recipeIngredientDataSchema = z.object({
  ingredientUid: uidSchema,
  quantity: quantitySchema,
  unitUid: uidSchema,
  storeUid: uidSchema.nullish().transform((value) => value ?? null),
});

export const recipeStepDataSchema = z.object({
  text: z
    .string({ error: 'Escribe el paso.' })
    .transform(cleanMultiline)
    .pipe(
      z
        .string()
        .min(1, 'Escribe el paso.')
        .max(L.stepTextMax, `Cada paso debe tener máximo ${L.stepTextMax} caracteres.`),
    ),
});

const SERVINGS = `Las raciones deben ser un número entero entre ${L.servingsMin} y ${L.servingsMax}.`;
const DURATION = 'La duración debe estar entre 1 minuto y 24 horas.';

/** `data` of PUT /recipes/:uid (API_SPECIFICATION §5). */
export const recipeDataSchema = z.object({
  name: lineSchema({
    required: 'Escribe el nombre de la receta.',
    max: L.nameMax,
    tooLong: `El nombre debe tener máximo ${L.nameMax} caracteres.`,
  }),
  visibility: z.enum(RECIPE_VISIBILITIES).default('private'),
  servings: z
    .number({ error: SERVINGS })
    .int(SERVINGS)
    .min(L.servingsMin, SERVINGS)
    .max(L.servingsMax, SERVINGS),
  mealTypes: z
    .array(mealTypeKeySchema, { error: 'Elige al menos un tipo de comida.' })
    .min(1, 'Elige al menos un tipo de comida.')
    .transform((keys) => Array.from(new Set(keys))),
  durationMinutes: z
    .number({ error: DURATION })
    .int(DURATION)
    .min(L.durationMin, DURATION)
    .max(L.durationMax, DURATION)
    .nullish()
    .transform((value) => value ?? null),
  difficulty: z
    .enum(RECIPE_DIFFICULTIES)
    .nullish()
    .transform((value) => value ?? null),
  cost: z
    .enum(RECIPE_COSTS)
    .nullish()
    .transform((value) => value ?? null),
  ingredients: z
    .array(recipeIngredientDataSchema, { error: 'Agrega al menos un ingrediente.' })
    .min(1, 'Agrega al menos un ingrediente.')
    .max(L.ingredientsMax, `Una receta admite máximo ${L.ingredientsMax} ingredientes.`),
  steps: z
    .array(recipeStepDataSchema, { error: 'Agrega al menos un paso.' })
    .min(1, 'Agrega al menos un paso.')
    .max(L.stepsMax, `Una receta admite máximo ${L.stepsMax} pasos.`),
  /**
   * Optional YouTube video (TASKS O.4). Any common link form is accepted and
   * stored as `https://www.youtube.com/watch?v=<id>`; empty means none.
   */
  videoUrl: z
    .string()
    .nullish()
    .transform((value, context) => {
      const text = value?.trim() ?? '';
      if (!text) return null;
      const id = youtubeVideoId(text);
      if (!id) {
        context.addIssue({
          code: 'custom',
          message: 'Pega un enlace de un video de YouTube (youtube.com o youtu.be).',
        });
        return z.NEVER;
      }
      return youtubeWatchUrl(id);
    }),
});

export const recipeWriteSchema = writeEnvelopeSchema(recipeDataSchema);

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export const recipeImageSchema = z.object({
  url: z.string(),
  thumbnailUrl: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});

export const recipeIngredientSchema = z.object({
  ingredientUid: uidSchema,
  ingredientName: z.string(),
  quantity: z.object({ num: z.number().int(), den: z.number().int(), text: z.string() }),
  unitUid: uidSchema,
  unitName: z.string(),
  unitNamePlural: z.string().nullable(),
  /** Always null in recipes of other users: stores are private. */
  storeUid: uidSchema.nullable(),
  storeName: z.string().nullable(),
});

/** Full recipe as returned by the API and carried by the change feed. */
export const recipeSchema = syncedResourceSchema.extend({
  name: z.string(),
  visibility: z.enum(RECIPE_VISIBILITIES),
  servings: z.number().int(),
  mealTypes: z.array(z.string()),
  durationMinutes: z.number().int().nullable(),
  difficulty: z.enum(RECIPE_DIFFICULTIES).nullable(),
  cost: z.enum(RECIPE_COSTS).nullable(),
  ingredients: z.array(recipeIngredientSchema),
  steps: z.array(z.object({ text: z.string() })),
  image: recipeImageSchema.nullable(),
  /** Canonical YouTube watch URL, or null. Copies keep it. */
  videoUrl: z.string().nullable().default(null),
  owner: z.object({ username: z.string() }),
  isOwner: z.boolean(),
  isSaved: z.boolean(),
  /**
   * Set when the recipe is a copy saved from someone else's public recipe:
   * the original's uid and its author's username, both copied at saving time.
   * The copy belongs to whoever saved it and is independent of the original.
   */
  copiedFrom: z.object({ recipeUid: uidSchema, authorName: z.string() }).nullable().default(null),
  /**
   * The link the owner shared this recipe by (PUT /recipes/:uid/share), or
   * null. Only the owner ever receives it.
   */
  share: z.object({ token: shareTokenSchema, createdAt: z.string() }).nullable().default(null),
});

/**
 * Body of POST /recipes/:sourceUid/copies: saves a copy of a public recipe of
 * another user as a new recipe of one's own, with the client's `uid`.
 */
export const recipeCopySchema = z.object({
  data: z.object({ uid: uidSchema }),
});
