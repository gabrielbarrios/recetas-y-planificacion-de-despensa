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
  PlanMeal,
  Recipe,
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

/**
 * A recipe as stored on the device: the API resource plus its sync state.
 * Every recipe here is the user's own, including the copies saved from
 * somebody else's public recipes (`copiedFrom` set).
 */
export type LocalRecipe = LocalRecord<
  Omit<Recipe, 'uid' | 'version' | 'updatedAt' | 'deletedAt' | 'videoUrl'> & {
    /** Recipes stored before videos (TASKS O.4) lack it: missing reads as null. */
    videoUrl?: string | null;
  }
>;

/** Row of the `images` table on web: the picture is a Blob. */
export type LocalImageRow = Omit<LocalImage, 'blob'> & { blob: Blob };

/**
 * An accepted plan as stored on the device: the API resource plus its sync
 * state. Each meal keeps the name its recipe had when it was assigned, so the
 * plan still reads when the recipe is gone.
 */
export type LocalPlan = LocalRecord<
  Omit<Plan, 'uid' | 'version' | 'updatedAt' | 'deletedAt' | 'meals'> & {
    /**
     * Plans stored before slots had `seq` (repeated "Complemento") lack it:
     * missing reads as 0.
     */
    meals: Array<Omit<PlanMeal, 'seq'> & { seq?: number }>;
  }
>;

/** One slot of a plan being put together. */
export interface PlanDraftMeal {
  date: PlanDate;
  mealType: string;
  /** Which slot of that day and meal type (repeated "Complemento"); missing reads as 0. */
  seq?: number;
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
