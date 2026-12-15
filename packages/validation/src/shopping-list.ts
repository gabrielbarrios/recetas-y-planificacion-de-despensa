import { z } from 'zod';
import {
  QUANTITY_TEXT_MAX_LENGTH,
  SHOPPING_ITEM_ORIGINS,
  SHOPPING_LIST_LIMITS,
  reduceFraction,
} from '@despensa/shared';
import { planDateSchema } from './plan';
import { shoppingListShareSchema } from './shared-list';
import { mealTypeKeySchema } from './recipe';
import { syncedResourceSchema, uidSchema, writeEnvelopeSchema } from './sync';

const L = SHOPPING_LIST_LIMITS;

const POSITIVE = 'La cantidad debe ser mayor que cero.';
/** PostgreSQL integer column. */
const INT_MAX = 2_147_483_647;

const name = (message: string) =>
  z.string({ error: message }).trim().min(1, message).max(L.nameMax);

const TIMESTAMP = 'La fecha debe ser una marca de tiempo ISO 8601.';
const timestampSchema = z.iso.datetime({ offset: true, error: TIMESTAMP });

/** Summed amount of a product: a reduced fraction, without the text a person typed. */
export const shoppingListQuantitySchema = z
  .object({
    num: z.number({ error: POSITIVE }).int(POSITIVE).min(1, POSITIVE).max(INT_MAX),
    den: z.number({ error: POSITIVE }).int(POSITIVE).min(1, POSITIVE).max(INT_MAX),
  })
  .transform((value) => reduceFraction(value));

/** Where part of a product comes from: one ingredient line of one planned meal. */
export const shoppingListSourceSchema = z.object({
  recipeUid: uidSchema,
  recipeName: name('Falta el nombre de la receta.'),
  date: planDateSchema,
  mealType: mealTypeKeySchema,
  /** Amount as written in the recipe ("1 1/2"). */
  quantityText: z.string().trim().min(1).max(QUANTITY_TEXT_MAX_LENGTH),
  unitName: name('Falta el nombre de la unidad.'),
});

/** One product of the list as the client sends it (API_SPECIFICATION §7). */
export const shoppingListItemDataSchema = z
  .object({
    uid: uidSchema,
    ingredientUid: uidSchema,
    ingredientName: name('Falta el nombre del ingrediente.'),
    quantity: shoppingListQuantitySchema,
    /** Unit the total is shown in. */
    unitUid: uidSchema,
    unitName: name('Falta el nombre de la unidad.'),
    /** Null: the product goes under "Sin asignar". */
    storeUid: uidSchema.nullish().transform((value) => value ?? null),
    storeName: z
      .string()
      .trim()
      .max(L.nameMax)
      .nullish()
      .transform((value) => value || null),
    /** `manual`: added by hand while reviewing the pantry; it has no sources. */
    origin: z.enum(SHOPPING_ITEM_ORIGINS).default('recipes'),
    /** Already at home: kept in the list, but not to be bought (nor printed). */
    excluded: z.boolean().default(false),
    sources: z
      .array(shoppingListSourceSchema, { error: 'El producto necesita su origen.' })
      .max(L.sourcesMax)
      .default([]),
    checked: z.boolean().default(false),
    /** When the mark last changed; decides between simultaneous marks. */
    checkedAt: timestampSchema.nullish().transform((value) => value ?? null),
    sortOrder: z.number().int().min(0).max(INT_MAX),
  })
  .refine((item) => (item.storeUid === null) === (item.storeName === null), {
    path: ['storeName'],
    message: 'La tienda necesita identificador y nombre, o ninguno de los dos.',
  })
  .refine((item) => (item.origin === 'manual') === (item.sources.length === 0), {
    path: ['sources'],
    message: 'Un producto de las recetas necesita su origen; uno agregado a mano no lleva.',
  });

/** `data` of PUT /shopping-lists/:uid: the whole list, replacing its products. */
export const shoppingListDataSchema = z
  .object({
    planUid: uidSchema,
    generatedAt: timestampSchema,
    items: z
      .array(shoppingListItemDataSchema, { error: 'La lista necesita sus productos.' })
      .max(L.itemsMax, `Una lista admite máximo ${L.itemsMax} productos.`),
  })
  .superRefine((list, context) => {
    const seen = new Set<string>();
    list.items.forEach((item, index) => {
      if (seen.has(item.uid)) {
        context.addIssue({
          code: 'custom',
          path: ['items', index, 'uid'],
          message: 'Hay dos productos con el mismo identificador.',
        });
      }
      seen.add(item.uid);
    });
  });

export const shoppingListWriteSchema = writeEnvelopeSchema(shoppingListDataSchema);

/**
 * Body of PATCH /shopping-list-items/:uid. The only write without
 * `baseVersion`: the mark with the latest `checkedAt` wins.
 */
export const shoppingListItemCheckSchema = z.object({
  data: z.object({
    checked: z.boolean({ error: 'Indica si el producto está comprado.' }),
    checkedAt: timestampSchema,
  }),
});

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export const shoppingListSourceResponseSchema = z.object({
  recipeUid: uidSchema,
  recipeName: z.string(),
  date: z.string(),
  mealType: z.string(),
  quantityText: z.string(),
  unitName: z.string(),
});

/** Product as returned by the API and carried by the change feed (`shopping-list-item`). */
export const shoppingListItemSchema = syncedResourceSchema.extend({
  listUid: uidSchema,
  ingredientUid: uidSchema,
  ingredientName: z.string(),
  quantity: z.object({ num: z.number().int().min(1), den: z.number().int().min(1) }),
  unitUid: uidSchema,
  unitName: z.string(),
  storeUid: uidSchema.nullable(),
  storeName: z.string().nullable(),
  origin: z.enum(SHOPPING_ITEM_ORIGINS),
  excluded: z.boolean(),
  sources: z.array(shoppingListSourceResponseSchema),
  checked: z.boolean(),
  checkedAt: z.string().nullable(),
  /** Username of whoever made the latest mark: the owner or a member of the shared list. */
  checkedBy: z.string().nullable().default(null),
  sortOrder: z.number().int(),
});

/** List header as carried by the change feed (`shopping-list`). */
export const shoppingListSchema = syncedResourceSchema.extend({
  planUid: uidSchema,
  generatedAt: z.string(),
  /** Null while not shared. Set and cleared by the share endpoints only. */
  share: shoppingListShareSchema.nullable().default(null),
});

/** Response of PUT /shopping-lists/:uid: the header with its current products. */
export const shoppingListWithItemsSchema = shoppingListSchema.extend({
  items: z.array(shoppingListItemSchema),
});
