import { z } from 'zod';
import { recipeSchema } from './recipe';
import { shareTokenSchema } from './shared-list';
import { uidSchema } from './sync';

/** Response of PUT /recipes/:uid/share (create, or the existing one). */
export const recipeShareResponseSchema = z.object({
  data: z.object({ token: shareTokenSchema, createdAt: z.string() }),
});

/**
 * Response of GET /shared-recipes/:token. Public: no session needed. The
 * recipe comes as other users see a public one (stores null, no `share`).
 * `isOwner` and `copyUid` are only meaningful with a session; without one
 * they are false and null.
 */
export const sharedRecipeSchema = z.object({
  data: z.object({
    recipe: recipeSchema,
    ownerName: z.string(),
    isOwner: z.boolean(),
    /** The signed-in user's live copy of this recipe, if they already saved one. */
    copyUid: uidSchema.nullable(),
  }),
});

/** Body of POST /shared-recipes/:token/copies (signed in): the new copy's uid. */
export const sharedRecipeCopySchema = z.object({
  data: z.object({ uid: uidSchema }),
});
