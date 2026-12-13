import { z } from 'zod';
import { SYNC_CHANGES_MAX_LIMIT } from '@despensa/shared';

/** Client-generated identifier of a resource or an operation. */
/**
 * UUIDs are compared as text in the database, so they are stored and matched
 * in lower case: the same identifier in another case is the same record.
 */
export const uidSchema = z
  .uuid('Identificador inválido.')
  .transform((value) => value.toLowerCase());

/**
 * Integer from a query string. Only plain decimal digits: `Number()` would
 * also take '', '0x10' and '1e2'.
 */
export function queryInteger(message: string) {
  return z.preprocess(
    (value) => (typeof value === 'string' && /^\d{1,16}$/.test(value) ? Number(value) : value),
    z.number({ error: message }).int(message),
  );
}

const BASE_VERSION_MESSAGE = 'baseVersion debe ser un entero mayor o igual a 0.';

export const baseVersionSchema = z
  .number({ error: BASE_VERSION_MESSAGE })
  .int(BASE_VERSION_MESSAGE)
  .min(0, BASE_VERSION_MESSAGE);

/** Wraps a resource schema into the body of an idempotent PUT. */
export function writeEnvelopeSchema<T extends z.ZodType>(data: T) {
  return z.object({ baseVersion: baseVersionSchema, data });
}

export const deleteQuerySchema = z.object({
  baseVersion: queryInteger(BASE_VERSION_MESSAGE).pipe(z.number().min(0, BASE_VERSION_MESSAGE)),
});

const CURSOR_MESSAGE = 'cursor debe ser un entero mayor o igual a 0.';
const LIMIT_MESSAGE = `limit debe ser un entero entre 1 y ${SYNC_CHANGES_MAX_LIMIT}.`;

export const syncChangesQuerySchema = z.object({
  cursor: queryInteger(CURSOR_MESSAGE).pipe(z.number().min(0, CURSOR_MESSAGE)).default(0),
  limit: queryInteger(LIMIT_MESSAGE)
    .pipe(z.number().min(1, LIMIT_MESSAGE).max(SYNC_CHANGES_MAX_LIMIT, LIMIT_MESSAGE))
    .default(SYNC_CHANGES_MAX_LIMIT),
});

/** Fields every syncable resource carries in responses. */
export const syncedResourceSchema = z.object({
  uid: uidSchema,
  version: z.number().int().min(1),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});
