import { z } from 'zod';
import { SHARE_TOKEN_PATTERN, SHOPPING_ITEM_ORIGINS } from '@despensa/shared';
import { uidSchema } from './sync';

export const shareTokenSchema = z
  .string({ error: 'Enlace no válido.' })
  .regex(SHARE_TOKEN_PATTERN, 'Enlace no válido.');

/** How the owner's list is shared, as carried by the `shopping-list` record. */
export const shoppingListShareSchema = z.object({
  token: shareTokenSchema,
  createdAt: z.string(),
  /** Users who opened the link and joined the list, by username. */
  members: z.array(z.object({ username: z.string() })).default([]),
});

/** Response of PUT /shopping-lists/:uid/share (create, or the existing one). */
export const shoppingListShareResponseSchema = z.object({
  data: shoppingListShareSchema,
});

/** A product as the shared page sees it: no recipe origins, no excluded ones. */
export const sharedListItemSchema = z.object({
  uid: uidSchema,
  ingredientName: z.string(),
  quantity: z.object({ num: z.number().int().min(1), den: z.number().int().min(1) }),
  unitUid: uidSchema,
  unitName: z.string(),
  storeName: z.string().nullable(),
  origin: z.enum(SHOPPING_ITEM_ORIGINS),
  checked: z.boolean(),
  checkedAt: z.string().nullable(),
  /** Username of whoever made the latest mark (owner or member). */
  checkedBy: z.string().nullable(),
  sortOrder: z.number().int(),
});

/**
 * Response of GET /shared-lists/:token (signed in). The first visit of a user
 * other than the owner makes them a member.
 */
export const sharedListSchema = z.object({
  data: z.object({
    planName: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    /** Username of who made the list. */
    ownerName: z.string(),
    /** True when the signed-in user is the owner of the list. */
    isOwner: z.boolean(),
    generatedAt: z.string(),
    items: z.array(sharedListItemSchema),
  }),
});

/** Response of GET /shared-lists: the lists shared with the signed-in user. */
export const sharedListsIndexSchema = z.object({
  data: z.array(
    z.object({
      token: shareTokenSchema,
      planName: z.string(),
      startDate: z.string(),
      endDate: z.string(),
      ownerName: z.string(),
      total: z.number().int(),
      checked: z.number().int(),
    }),
  ),
});

/**
 * Body of PATCH /shared-lists/:token/items/:itemUid (signed in, owner or member).
 * Same rule as the owner's marks: the latest `checkedAt` wins.
 */
export const sharedListItemCheckSchema = z.object({
  data: z.object({
    checked: z.boolean({ error: 'Indica si el producto está comprado.' }),
    checkedAt: z.iso.datetime({ offset: true, error: 'La fecha debe ser ISO 8601.' }),
  }),
});
