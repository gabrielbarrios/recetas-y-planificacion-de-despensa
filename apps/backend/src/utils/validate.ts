import type { z } from 'zod';
import type { ApiErrorDetail } from '@despensa/shared';
import { validationError } from './api-error';

/**
 * Converts Zod issues to the `details[]` of a VALIDATION_ERROR. `prefix`
 * names the field when the schema validated a single value.
 */
export function zodIssuesToDetails(error: z.ZodError, prefix = ''): ApiErrorDetail[] {
  return error.issues.map((issue) => ({
    path: [prefix, ...issue.path.map(String)].filter((part) => part !== '').join('.'),
    message: issue.message,
  }));
}

/**
 * Parses `input` with a schema from @despensa/validation and returns the
 * parsed (trimmed, defaulted) value, or throws 422 VALIDATION_ERROR.
 */
export function parseOrThrow<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw validationError(zodIssuesToDetails(result.error));
  }
  return result.data;
}
