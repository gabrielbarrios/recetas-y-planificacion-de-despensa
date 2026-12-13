/**
 * Exact fractional quantities (ARCHITECTURE D-07). A quantity is a reduced
 * positive fraction; arithmetic uses BigInt internally so repeated sums never
 * lose precision, and results are returned as safe integers.
 */

export interface Fraction {
  num: number;
  den: number;
}

/** A fraction plus the text the user typed, as stored in a recipe. */
export interface Quantity extends Fraction {
  text: string;
}

export type QuantityErrorCode =
  'empty' | 'format' | 'zero' | 'negative' | 'zero-denominator' | 'too-large' | 'too-precise';

export type QuantityParseResult =
  { ok: true; value: Quantity } | { ok: false; error: QuantityErrorCode };

/** Largest whole part accepted from user input. */
export const QUANTITY_MAX_WHOLE = 99_999;
/** Largest denominator accepted from user input. */
export const QUANTITY_MAX_DENOMINATOR = 1_000;
/** Decimal places accepted from user input. */
export const QUANTITY_MAX_DECIMALS = 3;
/** Longest text kept as `quantity.text`. */
export const QUANTITY_TEXT_MAX_LENGTH = 20;

export const QUANTITY_ERROR_MESSAGES: Record<QuantityErrorCode, string> = {
  empty: 'Escribe una cantidad.',
  format: 'Escribe una cantidad como 2, 1/2, 1.5 o 1 1/4.',
  zero: 'La cantidad debe ser mayor que cero.',
  negative: 'La cantidad no puede ser negativa.',
  'zero-denominator': 'El denominador no puede ser cero.',
  'too-large': 'La cantidad es demasiado grande.',
  'too-precise': 'Usa máximo 3 decimales.',
};

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function toFraction(num: bigint, den: bigint): Fraction {
  const divisor = gcd(num, den) || 1n;
  const n = num / divisor;
  const d = den / divisor;
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || d > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Fraction out of the safe integer range');
  }
  return { num: Number(n), den: Number(d) };
}

/** True for a reduced-or-not fraction of positive safe integers. */
export function isValidFraction(value: Fraction): boolean {
  return (
    Number.isSafeInteger(value.num) &&
    Number.isSafeInteger(value.den) &&
    value.num > 0 &&
    value.den > 0
  );
}

/** Reduces a fraction to lowest terms. */
export function reduceFraction(value: Fraction): Fraction {
  return toFraction(BigInt(value.num), BigInt(value.den));
}

const WHOLE = /^\d+$/;
const DECIMAL = /^(\d+)[.,](\d+)$/;
const SIMPLE = /^(\d+)\/(\d+)$/;
const MIXED = /^(\d+) (\d+)\/(\d+)$/;

/**
 * Reads what a person types in a quantity field: `1`, `1/2`, `1.5`, `1,5`,
 * `5 2/3`, `1 1/4`. Never throws: invalid input comes back as an error code.
 */
export function parseQuantity(input: string): QuantityParseResult {
  const text = input.trim().replace(/\s+/g, ' ');
  if (text === '') return { ok: false, error: 'empty' };
  if (/^[-−–]/.test(text)) return { ok: false, error: 'negative' };
  // Spaces around the slash are tolerated: "1 / 2" reads as "1/2".
  const compact = text.replace(/ ?\/ ?/g, '/');

  let num: bigint;
  let den: bigint;
  let match: RegExpExecArray | null;

  if (WHOLE.test(compact)) {
    num = BigInt(compact);
    den = 1n;
  } else if ((match = DECIMAL.exec(compact))) {
    const [, whole = '0', decimals = ''] = match;
    if (decimals.length > QUANTITY_MAX_DECIMALS) return { ok: false, error: 'too-precise' };
    den = 10n ** BigInt(decimals.length);
    num = BigInt(whole) * den + BigInt(decimals);
  } else if ((match = SIMPLE.exec(compact))) {
    num = BigInt(match[1] ?? '0');
    den = BigInt(match[2] ?? '0');
  } else if ((match = MIXED.exec(compact))) {
    den = BigInt(match[3] ?? '0');
    num = BigInt(match[1] ?? '0') * den + BigInt(match[2] ?? '0');
  } else {
    return { ok: false, error: 'format' };
  }

  if (den === 0n) return { ok: false, error: 'zero-denominator' };
  if (num === 0n) return { ok: false, error: 'zero' };
  if (den > BigInt(QUANTITY_MAX_DENOMINATOR) || num / den > BigInt(QUANTITY_MAX_WHOLE)) {
    return { ok: false, error: 'too-large' };
  }
  if (compact.length > QUANTITY_TEXT_MAX_LENGTH) return { ok: false, error: 'too-large' };

  return { ok: true, value: { ...toFraction(num, den), text: compact } };
}

export function addFractions(a: Fraction, b: Fraction): Fraction {
  return toFraction(
    BigInt(a.num) * BigInt(b.den) + BigInt(b.num) * BigInt(a.den),
    BigInt(a.den) * BigInt(b.den),
  );
}

export function sumFractions(values: readonly Fraction[]): Fraction | null {
  if (values.length === 0) return null;
  return values.reduce((total, value) => addFractions(total, value));
}

export function multiplyFractions(a: Fraction, b: Fraction): Fraction {
  return toFraction(BigInt(a.num) * BigInt(b.num), BigInt(a.den) * BigInt(b.den));
}

export function divideFractions(a: Fraction, b: Fraction): Fraction {
  return toFraction(BigInt(a.num) * BigInt(b.den), BigInt(a.den) * BigInt(b.num));
}

/** Negative, zero or positive, like a sort comparator. */
export function compareFractions(a: Fraction, b: Fraction): number {
  const left = BigInt(a.num) * BigInt(b.den);
  const right = BigInt(b.num) * BigInt(a.den);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function fractionsEqual(a: Fraction, b: Fraction): boolean {
  return compareFractions(a, b) === 0;
}

/**
 * Readable form: `3/2` -> `1 1/2`, `17/3` -> `5 2/3`, `2/1` -> `2`, `7/8` -> `7/8`.
 */
export function formatFraction(value: Fraction): string {
  const { num, den } = reduceFraction(value);
  if (den === 1) return String(num);
  const whole = Math.floor(num / den);
  const rest = num - whole * den;
  return whole === 0 ? `${rest}/${den}` : `${whole} ${rest}/${den}`;
}

/** Builds a quantity whose text is the readable form of the fraction. */
export function quantityFromFraction(value: Fraction): Quantity {
  const reduced = reduceFraction(value);
  return { ...reduced, text: formatFraction(reduced) };
}

/** Decimal approximation, only for display hints and sorting; never for sums. */
export function fractionToNumber(value: Fraction): number {
  return value.num / value.den;
}
