/** Recipe vocabulary shared by validation, the API and the UI. */

export const RECIPE_VISIBILITIES = ['private', 'public'] as const;
export type RecipeVisibility = (typeof RECIPE_VISIBILITIES)[number];

export const RECIPE_DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type RecipeDifficulty = (typeof RECIPE_DIFFICULTIES)[number];

export const RECIPE_COSTS = ['low', 'medium', 'high'] as const;
export type RecipeCost = (typeof RECIPE_COSTS)[number];

export const VISIBILITY_LABELS: Record<RecipeVisibility, string> = {
  private: 'Privada',
  public: 'Pública',
};

export const DIFFICULTY_LABELS: Record<RecipeDifficulty, string> = {
  easy: 'Fácil',
  medium: 'Media',
  hard: 'Difícil',
};

/** Q-10: $ Económico, $$ Medio, $$$ Alto. */
export const COST_LABELS: Record<RecipeCost, { symbol: string; name: string }> = {
  low: { symbol: '$', name: 'Económico' },
  medium: { symbol: '$$', name: 'Medio' },
  high: { symbol: '$$$', name: 'Alto' },
};

export const RECIPE_LIMITS = {
  nameMax: 120,
  servingsMin: 1,
  servingsMax: 100,
  durationMin: 1,
  durationMax: 1440,
  ingredientsMax: 100,
  stepsMax: 100,
  stepTextMax: 2000,
  ingredientNameMax: 80,
  unitNameMax: 40,
  imageMaxBytes: 5 * 1024 * 1024,
  /** Longest side of the image the client uploads, in pixels. */
  imageMaxSide: 1600,
} as const;

export const RECIPE_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** "1 h 30 min", "45 min", "2 h". */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
