import { z } from 'zod';

// Soft hyphen, zero-width characters, bidi controls and the BOM: invisible on
// screen, so a text made only of them would look empty.
const INVISIBLE = /[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g;

/**
 * Display value of a one-line text: control characters become spaces,
 * invisible format characters are removed, whitespace is collapsed.
 */
export const collapseLine = (value: string): string =>
  value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(INVISIBLE, '')
    .trim()
    .replace(/\s+/g, ' ');

/** Multi-line plain text: keeps line breaks, drops other control and invisible characters. */
export const cleanMultiline = (value: string): string =>
  value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(INVISIBLE, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Required one-line text with a maximum length, validated after cleaning. */
export function lineSchema(options: { required: string; max: number; tooLong: string }) {
  return z
    .string({ error: options.required })
    .transform(collapseLine)
    .pipe(z.string().min(1, options.required).max(options.max, options.tooLong));
}
