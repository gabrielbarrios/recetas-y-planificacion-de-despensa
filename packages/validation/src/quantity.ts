import { z } from 'zod';
import {
  QUANTITY_ERROR_MESSAGES,
  QUANTITY_TEXT_MAX_LENGTH,
  parseQuantity,
  reduceFraction,
} from '@despensa/shared';

const POSITIVE = 'La cantidad debe ser mayor que cero.';
/** PostgreSQL integer column. */
const INT_MAX = 2_147_483_647;

/**
 * Quantity as it travels in the API: `{ num, den, text }`. The fraction is
 * stored reduced; `text` is what the user typed and must read as that fraction.
 */
export const quantitySchema = z
  .object({
    num: z.number({ error: POSITIVE }).int(POSITIVE).min(1, POSITIVE).max(INT_MAX),
    den: z.number({ error: POSITIVE }).int(POSITIVE).min(1, POSITIVE).max(INT_MAX),
    text: z.string().trim().min(1).max(QUANTITY_TEXT_MAX_LENGTH),
  })
  .transform((value, ctx) => {
    const reduced = reduceFraction(value);
    const parsed = parseQuantity(value.text);
    if (!parsed.ok) {
      ctx.addIssue({
        code: 'custom',
        message: QUANTITY_ERROR_MESSAGES[parsed.error],
        path: ['text'],
      });
      return z.NEVER;
    }
    if (parsed.value.num !== reduced.num || parsed.value.den !== reduced.den) {
      ctx.addIssue({
        code: 'custom',
        message: 'La cantidad no coincide con el texto.',
        path: ['text'],
      });
      return z.NEVER;
    }
    return { num: reduced.num, den: reduced.den, text: parsed.value.text };
  });

/** Form field: the text a person types, parsed into a quantity. */
export const quantityInputSchema = z
  .string({ error: QUANTITY_ERROR_MESSAGES.empty })
  .transform((value, ctx) => {
    const parsed = parseQuantity(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: QUANTITY_ERROR_MESSAGES[parsed.error] });
      return z.NEVER;
    }
    return parsed.value;
  });
