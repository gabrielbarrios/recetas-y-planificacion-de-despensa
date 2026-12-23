/**
 * A shopping list shared by link (WhatsApp). Whoever opens the link must be
 * signed in: the first visit makes them a member of the list, who can see it
 * and check its products until the owner stops sharing it (which removes every
 * member) or deletes the plan. Each mark records who made it.
 */

/** 32 random bytes in base64url: unguessable, safe in a URL. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isShareToken(value: string): boolean {
  return SHARE_TOKEN_PATTERN.test(value);
}

/** Public page of a shared list: a static route, the token in the query. */
export const SHARED_LIST_PATH = '/compartida/';

/**
 * Page of a recipe shared by link (any own recipe, private ones included).
 * Anyone with the link sees it without stores; saving a copy needs an account.
 */
export const SHARED_RECIPE_PATH = '/receta-compartida/';
