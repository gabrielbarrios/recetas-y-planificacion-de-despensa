/**
 * Content types and real table names of the catalogs and of recipes
 * (docs/DATABASE.md §5). Raw SQL uses these constants; bootstrap checks them
 * against Strapi's metadata so a rename fails at start, not at the first write.
 */
export const MEAL_TYPE_UID = 'api::meal-type.meal-type';
export const INGREDIENT_UID = 'api::ingredient.ingredient';
export const UNIT_UID = 'api::measurement-unit.measurement-unit';
export const RECIPE_UID = 'api::recipe.recipe';
export const SAVED_RECIPE_UID = 'api::saved-recipe.saved-recipe';
export const RECIPE_INGREDIENT_COMPONENT = 'recipe.ingredient';
export const RECIPE_STEP_COMPONENT = 'recipe.step';

export const MEAL_TYPES_TABLE = 'meal_types';
export const INGREDIENTS_TABLE = 'ingredients';
export const UNITS_TABLE = 'measurement_units';
export const RECIPES_TABLE = 'recipes';
/** N:N link of a recipe to its meal types: (recipe_id, meal_type_id). */
export const RECIPE_MEAL_TYPES_TABLE = 'recipes_meal_types_lnk';
/** `owner_id` and `recipe_id` are real columns (useJoinTable: false). */
export const SAVED_RECIPES_TABLE = 'saved_recipes';
/** One row per ingredient line; `ingredient_id`, `unit_id` and `store_id` are real columns. */
export const RECIPE_INGREDIENTS_TABLE = 'components_recipe_ingredients';
export const RECIPE_STEPS_TABLE = 'components_recipe_steps';
/** Links a recipe to its component rows: (entity_id, cmp_id, component_type, field, order). */
export const RECIPE_COMPONENTS_TABLE = 'recipes_cmps';

export type CatalogKind = 'ingredient' | 'unit';

export const CATALOG_KINDS: Record<CatalogKind, { contentType: string; table: string }> = {
  ingredient: { contentType: INGREDIENT_UID, table: INGREDIENTS_TABLE },
  unit: { contentType: UNIT_UID, table: UNITS_TABLE },
};
