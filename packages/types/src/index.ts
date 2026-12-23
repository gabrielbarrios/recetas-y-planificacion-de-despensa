import type { z } from 'zod';
import type { CatalogIngredient, CatalogUnit } from '@despensa/shared';
import type {
  authResponseSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshResponseSchema,
  registerSchema,
  resetPasswordSchema,
  sessionUserSchema,
  storeDataSchema,
  storeSchema,
  catalogResolutionMetaSchema,
  catalogSchema,
  customIngredientSchema,
  customUnitSchema,
  ingredientDataSchema,
  recipeDataSchema,
  recipeImageSchema,
  recipeIngredientSchema,
  recipeSchema,
  unitDataSchema,
  pageMetaSchema,
  publicRecipeSummarySchema,
  publicRecipesPageSchema,
  publicRecipesQuerySchema,
  savedRecipeDataSchema,
  savedRecipeSchema,
  savedRecipesCheckResponseSchema,
  savedRecipesCheckSchema,
  planDataSchema,
  planFiltersSchema,
  planMealDataSchema,
  planMealSchema,
  planSchema,
  shoppingListDataSchema,
  shoppingListItemCheckSchema,
  shoppingListItemDataSchema,
  shoppingListItemSchema,
  shoppingListSchema,
  shoppingListSourceSchema,
  shoppingListWithItemsSchema,
  recipeCopySchema,
  shoppingListShareSchema,
  sharedListItemSchema,
  sharedListSchema,
  sharedListItemCheckSchema,
  sharedListsIndexSchema,
  recipeShareResponseSchema,
  sharedRecipeSchema,
  sharedRecipeCopySchema,
} from '@despensa/validation';

export type {
  ApiErrorBody,
  ApiErrorCode,
  ApiErrorDetail,
  EntityName,
  SyncChange,
  SyncChangesPage,
  SyncStatus,
  SyncedResource,
  WriteEnvelope,
} from '@despensa/shared';

// Auth
export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type ForgotPasswordInput = z.input<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.input<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.input<typeof changePasswordSchema>;
export type SessionUser = z.infer<typeof sessionUserSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type RefreshResponse = z.infer<typeof refreshResponseSchema>;

// Stores
export type StoreInput = z.input<typeof storeDataSchema>;
export type StoreData = z.output<typeof storeDataSchema>;
export type Store = z.infer<typeof storeSchema>;

/** Envelope of successful responses. */
export interface ApiItem<T> {
  data: T;
}
/** A complete, unpaginated list (e.g. GET /stores). */
export interface ApiCollection<T> {
  data: T[];
}
/** A paginated list (e.g. GET /recipes/public). */
export interface ApiList<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; hasMore: boolean };
}

// Catalog
export type Catalog = z.infer<typeof catalogSchema>;
export type IngredientInput = z.input<typeof ingredientDataSchema>;
export type IngredientData = z.output<typeof ingredientDataSchema>;
export type CustomIngredient = z.infer<typeof customIngredientSchema>;
export type UnitInput = z.input<typeof unitDataSchema>;
export type UnitData = z.output<typeof unitDataSchema>;
export type CustomUnit = z.infer<typeof customUnitSchema>;
/** `meta` of a custom ingredient or unit write that was answered with the global entry. */
export type CatalogResolutionMeta = z.infer<typeof catalogResolutionMetaSchema>;
/**
 * Body of `PUT /ingredients/:uid`: the custom ingredient, or (with `meta`) the
 * global one its name already belongs to. Nothing was stored in that case.
 */
export type IngredientWriteResponse =
  | { data: CustomIngredient; meta?: undefined }
  | { data: CatalogIngredient; meta: CatalogResolutionMeta };
/** Body of `PUT /units/:uid`; see IngredientWriteResponse. */
export type UnitWriteResponse =
  { data: CustomUnit; meta?: undefined } | { data: CatalogUnit; meta: CatalogResolutionMeta };
export type {
  CatalogIngredient,
  CatalogUnit,
  Fraction,
  MealTypeKey,
  Quantity,
  RecipeCost,
  RecipeDifficulty,
  RecipeVisibility,
  UnitDimension,
} from '@despensa/shared';

// Recipes
export type RecipeInput = z.input<typeof recipeDataSchema>;
export type RecipeData = z.output<typeof recipeDataSchema>;
export type Recipe = z.infer<typeof recipeSchema>;
export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;
export type RecipeImage = z.infer<typeof recipeImageSchema>;

// Public recipes and saved recipes (Phase 3)
export type PublicRecipesQueryInput = z.input<typeof publicRecipesQuerySchema>;
export type PublicRecipesQuery = z.output<typeof publicRecipesQuerySchema>;
export type PublicRecipeSummary = z.infer<typeof publicRecipeSummarySchema>;
export type PublicRecipesPage = z.infer<typeof publicRecipesPageSchema>;
export type PageMeta = z.infer<typeof pageMetaSchema>;
export type SavedRecipeData = z.output<typeof savedRecipeDataSchema>;
export type SavedRecipe = z.infer<typeof savedRecipeSchema>;
export type SavedRecipesCheckInput = z.input<typeof savedRecipesCheckSchema>;
export type SavedRecipesCheckResponse = z.infer<typeof savedRecipesCheckResponseSchema>;

// Pantry plans (Phase 4)
export type PlanInput = z.input<typeof planDataSchema>;
export type PlanData = z.output<typeof planDataSchema>;
export type PlanFilters = z.output<typeof planFiltersSchema>;
export type PlanMealData = z.output<typeof planMealDataSchema>;
export type PlanMeal = z.infer<typeof planMealSchema>;
export type Plan = z.infer<typeof planSchema>;

// Shopping lists (Phase 5)
export type ShoppingListInput = z.input<typeof shoppingListDataSchema>;
export type ShoppingListData = z.output<typeof shoppingListDataSchema>;
export type ShoppingListItemData = z.output<typeof shoppingListItemDataSchema>;
export type ShoppingListSource = z.output<typeof shoppingListSourceSchema>;
export type ShoppingListItemCheck = z.output<typeof shoppingListItemCheckSchema>;
export type ShoppingListItem = z.infer<typeof shoppingListItemSchema>;
export type ShoppingList = z.infer<typeof shoppingListSchema>;
export type ShoppingListWithItems = z.infer<typeof shoppingListWithItemsSchema>;

// Copies of recipes and shared shopping lists (14 Dec 2026)
export type RecipeCopyInput = z.input<typeof recipeCopySchema>;
export type ShoppingListShare = z.infer<typeof shoppingListShareSchema>;
export type SharedListItem = z.infer<typeof sharedListItemSchema>;
export type SharedList = z.infer<typeof sharedListSchema>['data'];
export type SharedListItemCheck = z.output<typeof sharedListItemCheckSchema>;
export type SharedListSummary = z.infer<typeof sharedListsIndexSchema>['data'][number];
export type RecipeShare = z.infer<typeof recipeShareResponseSchema>['data'];
export type SharedRecipe = z.infer<typeof sharedRecipeSchema>['data'];
export type SharedRecipeCopyInput = z.input<typeof sharedRecipeCopySchema>;
