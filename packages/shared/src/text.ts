/**
 * Normalizes a user-entered name for comparisons and uniqueness checks:
 * trims, collapses inner whitespace, lowercases and strips diacritics.
 * "  Súper   Mercado " -> "super mercado"
 */
export function normalizeName(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Trims and collapses whitespace but keeps case and accents (display value). */
export function cleanText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}
