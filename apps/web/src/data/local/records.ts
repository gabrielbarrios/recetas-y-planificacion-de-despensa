import type {
  CatalogUnit,
  Fraction,
  LocalImage,
  LocalRecord,
  LocalSyncState,
  PlanDate,
  PlanType,
  UnitDimension,
} from '@despensa/shared';
import type {
  Plan,
  PlanFilters,
  Recipe,
  SavedRecipeData,
  ShoppingList,
  ShoppingListItem,
} from '@despensa/types';

/**
 * Shapes of the rows this app keeps in the local database, beyond the ones
 * that are exactly an API resource.
 *
 * `ingredients` and `units` hold two kinds of rows: the global catalog
 * (`scope: 'global'`, replaced as a whole by the catalog refresh, never
 * synced) and the user's own entries (`scope: 'custom'`, synced records).
 */

export interface LocalMealType {
  /** Same as `key`: every table is keyed by `uid`. */
  uid: string;
  key: string;
  name: string;
  sortOrder: number;
}

interface CatalogRowBase {
  uid: string;
  name: string;
  scope: 'global' | 'custom';
  deletedAt: string | null;
  /** Only custom rows are synced records. */
  version?: number;
  updatedAt?: string;
  syncState?: LocalSyncState;
}

export interface LocalIngredient extends CatalogRowBase {
  /** Normalized alternative names; empty for custom ingredients. */
  synonyms?: string[];
}

export interface LocalUnit extends CatalogRowBase {
  namePlural?: string | null;
  abbreviation?: string | null;
  dimension?: UnitDimension;
  baseFactor?: Fraction | null;
}

/** A unit with every field conversion needs, whatever its origin. */
export type UnitEntry = Omit<CatalogUnit, 'namePlural'> & {
  namePlural: string | null;
  scope: 'global' | 'custom';
};

export interface IngredientEntry {
  uid: string;
  name: string;
  synonyms: string[];
  scope: 'global' | 'custom';
}

/** A recipe as stored on the device: the API resource plus its sync state. */
export type LocalRecipe = LocalRecord<Omit<Recipe, 'uid' | 'version' | 'updatedAt' | 'deletedAt'>>;

/** Row of the `images` table on web: the picture is a Blob. */
export type LocalImageRow = Omit<LocalImage, 'blob'> & { blob: Blob };

/** Row of `savedRecipes`: the link between this account and a recipe of somebody else. */
export type LocalSavedLink = LocalRecord<SavedRecipeData>;

/**
 * Row of `savedRecipeCopies`: the full recipe of another user, keyed by the
 * recipe's own uid, as the API last sent it. Not a synced record.
 *
 * `unavailable`: its author deleted it or made it private (decision Q-05).
 * The link stays (API_SPECIFICATION §6) but the content leaves the device:
 * only what a card needs is kept, so the user can see what it was and take
 * it out of the saved ones. The mark goes away if the recipe is public again.
 */
export type SavedRecipeCopy = Recipe & { unavailable?: boolean };

/**
 * A saved recipe as the screens list it next to the user's own: the copy,
 * with the sync state of its link. `savedUid` is the uid of the link.
 */
export type SavedLocalRecipe = LocalRecipe & { savedUid: string; unavailable: boolean };

/** A saved recipe that stopped being available and the user has not been told about yet. */
export interface UnavailableSavedNotice {
  recipeUid: string;
  name: string;
}

/**
 * An accepted plan as stored on the device: the API resource plus its sync
 * state. Each meal keeps the name its recipe had when it was assigned, so the
 * plan still reads when the recipe is gone.
 */
export type LocalPlan = LocalRecord<Omit<Plan, 'uid' | 'version' | 'updatedAt' | 'deletedAt'>>;

/** One slot of a plan being put together. */
export interface PlanDraftMeal {
  date: PlanDate;
  mealType: string;
  recipeUid: string | null;
}

/** What the first step of "Nuevo plan" asks for. */
export interface PlanDraftConfig {
  name: string;
  /** The user wrote the name: it no longer follows the dates. */
  nameEdited: boolean;
  planType: PlanType;
  startDate: PlanDate;
  /** Only meaningful for `custom`; the other types derive it. */
  endDate: PlanDate;
  mealTypes: string[];
  filters: PlanFilters;
}

/**
 * Row of `planDrafts`: the plan in progress (USER_FLOWS §5, step 3). Local
 * only, never synced: it is what lets the user close the app and come back.
 */
export interface PlanDraft {
  uid: string;
  config: PlanDraftConfig;
  /** Null until the plan has been generated. */
  meals: PlanDraftMeal[] | null;
  /**
   * Dates the meals were generated for. Days may lose all their meals in the
   * review, so the meals alone do not say it. Missing in drafts saved before
   * slots could be added or removed.
   */
  mealsFor?: { startDate: PlanDate; endDate: PlanDate } | null;
  /** Where the user was: the review opens again only when there are meals. */
  step: 'configure' | 'review';
  updatedAt: string;
}

/** Header of the shopping list of a plan, as stored on the device. */
export type LocalShoppingList = LocalRecord<
  Omit<ShoppingList, 'uid' | 'version' | 'updatedAt' | 'deletedAt'>
>;

/** One product of a shopping list; `listUid` says which. */
export type LocalShoppingItem = LocalRecord<
  Omit<ShoppingListItem, 'uid' | 'version' | 'updatedAt' | 'deletedAt'>
>;

/** The shopping list of a plan with its products in list order. */
export interface PlanShoppingList {
  list: LocalShoppingList;
  items: LocalShoppingItem[];
}

/** How much of a list is bought: «8 de 23 comprados». */
export interface ShoppingProgress {
  checked: number;
  total: number;
}
