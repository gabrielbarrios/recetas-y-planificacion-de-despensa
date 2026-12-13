/** Bounds of a shopping list, shared by the generator, the forms and the API. */
export const SHOPPING_LIST_LIMITS = {
  /** Products in one list. */
  itemsMax: 1000,
  /** Recipes and meals one product can come from. */
  sourcesMax: 500,
  /** Copies of catalog names carried by a product. */
  nameMax: 120,
} as const;

/** Section title for products without a store (USER_FLOWS §6). */
export const UNASSIGNED_STORE_LABEL = 'Sin asignar';
