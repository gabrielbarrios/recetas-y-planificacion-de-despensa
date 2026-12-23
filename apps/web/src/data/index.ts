/** Public surface of the data layer for screens and feature components. */
export { ApiError, NetworkError, isApiError, isNetworkError } from './api/errors';
export { resolveMediaUrl } from './media';
export { getServices } from './services';
export type {
  DownloadProgress,
  SessionState,
  SignInResult,
  Workspace,
} from './session/session-manager';
export type { SyncStatus } from './sync/sync-controller';
export {
  useNetwork,
  useSessionManager,
  useSessionState,
  useSyncStatus,
  useWorkspace,
} from './hooks';
export {
  useConflicts,
  useDailySelection,
  useIngredientOptions,
  useMealTypes,
  useRecipe,
  useRecipeImageSources,
  useRecipes,
  useStores,
  useSyncProblems,
  useUnitOptions,
  type RecipeLookup,
} from './hooks/recipes';
export {
  usePublicRecipe,
  usePublicRecipeSearch,
  useRecipeCopies,
  type PublicRecipeLookup,
} from './hooks/public-recipes';
export {
  useSharedList,
  useSharedListsIndex,
  type SharedListState,
  type SharedListsIndexState,
  type ToggleOutcome,
} from './hooks/shared-list';
export { useSharedRecipe, type SharedRecipeLookup } from './hooks/shared-recipe';
export { usePlan, usePlanDraft, usePlanRecipes, usePlans, type PlanLookup } from './hooks/plans';
export {
  useShoppingList,
  useShoppingListOutdated,
  useShoppingProgress,
  usePlanUidForShareToken,
} from './hooks/shopping-lists';
export type {
  LocalImageRow,
  LocalMealType,
  LocalPlan,
  LocalRecipe,
  LocalShoppingItem,
  LocalShoppingList,
  PlanDraft,
  PlanDraftConfig,
  PlanDraftMeal,
  PlanShoppingList,
  ShoppingProgress,
} from './local/records';
export { OwnRecipeError } from './recipes/recipe-copies';
export { RecipeNotSyncedError, sharedRecipeUrl } from './recipes/recipe-sharing';
export { ListNotSyncedError, sharedListUrl } from './shopping/list-sharing';
export {
  LastPlanMealError,
  PlanNotFoundError,
  PlanRecipesUnavailableError,
} from './repositories/plans-repository';
export {
  ShoppingListNotFoundError,
  type ManualShoppingItemInput,
} from './repositories/shopping-lists-repository';
export type {
  PublicRecipeSearch,
  PublicSearchState,
  RemoteError,
} from './search/public-recipe-search';
export type { CatalogRef } from './repositories/catalog-repository';
export type { IngredientOption } from './repositories/ingredients-repository';
export {
  RecipeNotFoundError,
  type ImageChange,
  type ProcessedImage,
  type RecipeDraft,
  type RecipeDraftIngredient,
} from './repositories/recipes-repository';
export { DuplicateStoreNameError, type LocalStoreRecord } from './repositories/stores-repository';
export type { UnitOption } from './repositories/units-repository';
export type { SyncProblem } from './sync/sync-problems';
export { ConflictChoiceError, ConflictNotFoundError, type SyncConflict } from './sync/conflicts';
