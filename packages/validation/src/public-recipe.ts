import { z } from 'zod';
import { MEAL_TYPE_KEYS, RECIPE_COSTS, RECIPE_DIFFICULTIES, RECIPE_LIMITS } from '@despensa/shared';
import { recipeImageSchema, recipeSchema } from './recipe';
import { queryInteger, syncedResourceSchema, uidSchema, writeEnvelopeSchema } from './sync';
import { collapseLine } from './text';

const L = RECIPE_LIMITS;

/** Page size of GET /recipes/public: both the default and the maximum. */
export const PUBLIC_RECIPES_PAGE_SIZE = 18;
/** Longest search text and seed accepted in the query string. */
export const PUBLIC_RECIPES_QUERY_MAX = 120;
export const PUBLIC_RECIPES_SEED_MAX = 40;
/** Most recipes one POST /saved-recipes/check may ask about. */
export const SAVED_RECIPES_CHECK_MAX = 500;

/** "a,b,c" (or a repeated parameter) into a list without blanks or repeats. */
function csvList<T extends z.ZodType>(item: T, message: string) {
  return z.preprocess(
    (value) => {
      const raw = Array.isArray(value) ? value.join(',') : value;
      if (typeof raw !== 'string') return raw === undefined ? [] : raw;
      return Array.from(
        new Set(
          raw
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part !== ''),
        ),
      );
    },
    z.array(item, { error: message }).max(20, message),
  );
}

const optionalInteger = (message: string, min: number, max: number) =>
  queryInteger(message).pipe(z.number().min(min, message).max(max, message)).optional();

const SERVINGS = `Las raciones deben ser un entero entre ${L.servingsMin} y ${L.servingsMax}.`;
const DURATION = `La duración debe ser un entero entre ${L.durationMin} y ${L.durationMax} minutos.`;
const PAGE = 'page debe ser un entero entre 1 y 10000.';
const PAGE_SIZE = `pageSize debe ser un entero entre 1 y ${PUBLIC_RECIPES_PAGE_SIZE}.`;

/** Query string of GET /recipes/public (API_SPECIFICATION §5). */
export const publicRecipesQuerySchema = z
  .object({
    q: z
      .string()
      .transform(collapseLine)
      .pipe(z.string().max(PUBLIC_RECIPES_QUERY_MAX, 'La búsqueda es demasiado larga.'))
      .optional()
      .transform((value) => value || undefined),
    mealTypes: csvList(z.enum(MEAL_TYPE_KEYS), 'Tipo de comida no válido.'),
    servingsMin: optionalInteger(SERVINGS, L.servingsMin, L.servingsMax),
    servingsMax: optionalInteger(SERVINGS, L.servingsMin, L.servingsMax),
    durationMin: optionalInteger(DURATION, L.durationMin, L.durationMax),
    durationMax: optionalInteger(DURATION, L.durationMin, L.durationMax),
    difficulty: csvList(z.enum(RECIPE_DIFFICULTIES), 'Dificultad no válida.'),
    cost: csvList(z.enum(RECIPE_COSTS), 'Costo no válido.'),
    /** Only used without filters: stable pseudo-random order for that seed. */
    seed: z
      .string()
      .trim()
      .max(PUBLIC_RECIPES_SEED_MAX, 'seed es demasiado largo.')
      // Free text, but control characters never: a NUL breaks the database driver.
      // eslint-disable-next-line no-control-regex
      .regex(/^[^\u0000-\u001f\u007f]*$/, 'seed tiene caracteres que no son válidos.')
      .optional()
      .transform((value) => value || undefined),
    page: queryInteger(PAGE).pipe(z.number().min(1, PAGE).max(10_000, PAGE)).default(1),
    pageSize: queryInteger(PAGE_SIZE)
      .pipe(z.number().min(1, PAGE_SIZE).max(PUBLIC_RECIPES_PAGE_SIZE, PAGE_SIZE))
      .default(PUBLIC_RECIPES_PAGE_SIZE),
  })
  .refine(
    (query) =>
      query.servingsMin === undefined ||
      query.servingsMax === undefined ||
      query.servingsMin <= query.servingsMax,
    { path: ['servingsMax'], message: 'El máximo de raciones no puede ser menor que el mínimo.' },
  )
  .refine(
    (query) =>
      query.durationMin === undefined ||
      query.durationMax === undefined ||
      query.durationMin <= query.durationMax,
    { path: ['durationMax'], message: 'La duración máxima no puede ser menor que la mínima.' },
  );

/** True when the query narrows the results (then `seed` is ignored). */
export function hasPublicRecipeFilters(query: z.output<typeof publicRecipesQuerySchema>): boolean {
  return (
    query.q !== undefined ||
    query.mealTypes.length > 0 ||
    query.servingsMin !== undefined ||
    query.servingsMax !== undefined ||
    query.durationMin !== undefined ||
    query.durationMax !== undefined ||
    query.difficulty.length > 0 ||
    query.cost.length > 0
  );
}

/** One result of GET /recipes/public: enough for a card. */
export const publicRecipeSummarySchema = z.object({
  uid: uidSchema,
  /** Lets the client know whether a saved copy is stale. */
  version: z.number().int().min(1),
  name: z.string(),
  mealTypes: z.array(z.string()),
  servings: z.number().int(),
  durationMinutes: z.number().int().nullable(),
  difficulty: z.enum(RECIPE_DIFFICULTIES).nullable(),
  cost: z.enum(RECIPE_COSTS).nullable(),
  image: recipeImageSchema.nullable(),
  owner: z.object({ username: z.string() }),
  isOwner: z.boolean(),
  isSaved: z.boolean(),
});

export const pageMetaSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  hasMore: z.boolean(),
});

export const publicRecipesPageSchema = z.object({
  data: z.array(publicRecipeSummarySchema),
  meta: pageMetaSchema,
});

// ---------------------------------------------------------------------------
// Saved recipes (API_SPECIFICATION §6)
// ---------------------------------------------------------------------------

/** `data` of PUT /saved-recipes/:uid. */
export const savedRecipeDataSchema = z.object({ recipeUid: uidSchema });
export const savedRecipeWriteSchema = writeEnvelopeSchema(savedRecipeDataSchema);

/** The link between a user and a recipe of somebody else. Travels in the change feed. */
export const savedRecipeSchema = syncedResourceSchema.extend({ recipeUid: uidSchema });

/** Body of POST /saved-recipes/check. `version: 0` asks for the recipe unconditionally. */
export const savedRecipesCheckSchema = z.object({
  items: z
    .array(
      z.object({
        recipeUid: uidSchema,
        version: z.number().int().min(0),
      }),
      { error: 'items debe ser una lista.' },
    )
    .max(SAVED_RECIPES_CHECK_MAX, `Máximo ${SAVED_RECIPES_CHECK_MAX} recetas por consulta.`),
});

export const savedRecipesCheckResponseSchema = z.object({
  /** Full recipes whose version differs from the one the client holds. */
  updated: z.array(recipeSchema),
  /** Recipes that stopped being visible: private again, deleted or unknown. */
  unavailable: z.array(uidSchema),
});
