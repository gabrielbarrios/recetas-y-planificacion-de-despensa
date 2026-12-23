import type { Recipe, RecipeImage } from '@despensa/types';
import type { MealTypeKey, RecipeCost, RecipeDifficulty, RecipeVisibility } from '@despensa/shared';
import { commonFields, toIso, type SyncedRow } from '../sync/synced-resource';
import { toAbsoluteUrl } from '../utils/public-url';

interface NamedRef {
  id: number;
  uid: string;
  name: string;
  namePlural?: string | null;
  deletedAt?: string | Date | null;
}

interface IngredientLine {
  quantityNum: number;
  quantityDen: number;
  quantityText: string;
  ingredient?: NamedRef | null;
  unit?: NamedRef | null;
  store?: NamedRef | null;
}

interface FileFormat {
  url?: string;
}

export interface ImageFile {
  id: number;
  url: string;
  width?: number | null;
  height?: number | null;
  formats?: Record<string, FileFormat | undefined> | null;
  provider?: string;
  [attribute: string]: unknown;
}

/** A recipe row loaded with RECIPE_POPULATE. */
export interface RecipeRow extends SyncedRow {
  name: string;
  visibility: RecipeVisibility;
  servings: number;
  durationMinutes: number | null;
  difficulty: RecipeDifficulty | null;
  cost: RecipeCost | null;
  mealTypes?: { key: MealTypeKey; sortOrder: number }[] | null;
  ingredients?: IngredientLine[] | null;
  steps?: { text: string }[] | null;
  image?: ImageFile | null;
  /** Canonical YouTube watch URL (TASKS O.4), or null. */
  videoUrl?: string | null;
  owner?: { id: number; username?: string } | null;
  /** Set on copies of someone else's public recipe (./copy.ts). */
  copiedFromUid?: string | null;
  copiedFromAuthor?: string | null;
  /** Secret of the link while the recipe is shared (./share.ts); null otherwise. */
  shareToken?: string | null;
  shareTokenHash?: string | null;
  sharedAt?: string | Date | null;
}

/**
 * Everything a recipe response needs, in a fixed number of queries whatever
 * the number of recipes: Strapi loads each relation with one `IN (…)` query
 * per level, never one per row.
 */
export const RECIPE_POPULATE = {
  owner: { select: ['id', 'username'] },
  mealTypes: { select: ['key', 'sortOrder'] },
  ingredients: {
    populate: {
      ingredient: { select: ['uid', 'name'] },
      unit: { select: ['uid', 'name', 'namePlural'] },
      store: { select: ['uid', 'name', 'deletedAt'] },
    },
  },
  steps: true,
  image: true,
} as const;

/** Format used as thumbnail, best first (config/plugins.ts → upload.breakpoints). */
const THUMBNAIL_FORMATS = ['small', 'thumbnail'] as const;

export function serializeImage(file: ImageFile | null | undefined): RecipeImage | null {
  if (!file || typeof file.url !== 'string') return null;
  // An image smaller than a format's size has no such format: fall back to the original.
  const thumbnail = THUMBNAIL_FORMATS.map((key) => file.formats?.[key]?.url).find(
    (url): url is string => typeof url === 'string' && url !== '',
  );
  return {
    url: toAbsoluteUrl(file.url),
    thumbnailUrl: toAbsoluteUrl(thumbnail ?? file.url),
    width: file.width ?? null,
    height: file.height ?? null,
  };
}

export interface RecipeViewer {
  /** User the response is for. */
  userId: number;
  /** Whether that user holds a live copy of the recipe (see ./saved.ts). */
  isSaved: boolean;
}

/**
 * Public representation of a recipe (docs/API_SPECIFICATION.md §5) for a
 * given reader. Ingredients and steps keep the order they were saved in.
 * Stores are private to their owner: any other reader gets `storeUid` and
 * `storeName` as null, and so does the owner once the store is deleted.
 */
export function serializeRecipe(row: RecipeRow, viewer: RecipeViewer): Recipe {
  const isOwner = row.owner?.id === viewer.userId;

  const ingredients = (row.ingredients ?? []).flatMap((line) => {
    // Both are required and their targets are never physically deleted; a
    // line without them could not be shown, so it is left out.
    if (!line.ingredient || !line.unit) return [];
    const store = isOwner && line.store && !line.store.deletedAt ? line.store : null;
    return [
      {
        ingredientUid: line.ingredient.uid,
        ingredientName: line.ingredient.name,
        quantity: { num: line.quantityNum, den: line.quantityDen, text: line.quantityText },
        unitUid: line.unit.uid,
        unitName: line.unit.name,
        unitNamePlural: line.unit.namePlural || null,
        storeUid: store?.uid ?? null,
        storeName: store?.name ?? null,
      },
    ];
  });

  return {
    ...commonFields(row),
    name: row.name,
    visibility: row.visibility,
    servings: row.servings,
    mealTypes: [...(row.mealTypes ?? [])]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((mealType) => mealType.key),
    durationMinutes: row.durationMinutes ?? null,
    difficulty: row.difficulty ?? null,
    cost: row.cost ?? null,
    ingredients,
    steps: (row.steps ?? []).map((step) => ({ text: step.text })),
    image: serializeImage(row.image),
    videoUrl: typeof row.videoUrl === 'string' && row.videoUrl !== '' ? row.videoUrl : null,
    owner: { username: String(row.owner?.username ?? '') },
    isOwner,
    isSaved: viewer.isSaved,
    copiedFrom: copiedFromOf(row),
    // The link is a secret of the owner: nobody else ever gets it.
    share: isOwner ? shareOf(row) : null,
  };
}

/** How a recipe is shared, as its owner sees it; null when it is not (or it is deleted). */
export function shareOf(row: RecipeRow): Recipe['share'] {
  if (row.deletedAt || !row.shareToken || !row.sharedAt) return null;
  return { token: row.shareToken, createdAt: toIso(row.sharedAt) };
}

/** Credit of a copy: the recipe it was copied from and its author, as copied then. */
export function copiedFromOf(row: RecipeRow): Recipe['copiedFrom'] {
  if (typeof row.copiedFromUid !== 'string' || row.copiedFromUid === '') return null;
  return { recipeUid: row.copiedFromUid, authorName: String(row.copiedFromAuthor ?? '') };
}

/** A recipe as its owner sees it: the form the change feed and the writes return. */
export function serializeOwnRecipe(row: SyncedRow): Recipe {
  const recipe = row as RecipeRow;
  // Nobody copies their own recipes (docs/API_SPECIFICATION.md §6).
  return serializeRecipe(recipe, { userId: recipe.owner?.id ?? -1, isSaved: false });
}
