import { describe, expect, it } from 'vitest';
import {
  QUANTITY_ERROR_MESSAGES,
  addFractions,
  compareFractions,
  divideFractions,
  formatFraction,
  fractionsEqual,
  isValidFraction,
  multiplyFractions,
  parseQuantity,
  quantityFromFraction,
  reduceFraction,
  sumFractions,
  type Fraction,
  type QuantityErrorCode,
} from './quantity';

function parsed(input: string): Fraction & { text: string } {
  const result = parseQuantity(input);
  if (!result.ok) throw new Error(`"${input}" should parse, got ${result.error}`);
  return result.value;
}

function errorOf(input: string): QuantityErrorCode | null {
  const result = parseQuantity(input);
  return result.ok ? null : result.error;
}

describe('parseQuantity', () => {
  it.each([
    ['1', 1, 1],
    ['3', 3, 1],
    ['1/2', 1, 2],
    ['1.5', 3, 2],
    ['1,5', 3, 2],
    ['5 2/3', 17, 3],
    ['1 1/4', 5, 4],
    [' 1  1/4 ', 5, 4],
    ['0.5', 1, 2],
    ['2/4', 1, 2],
    ['1 / 2', 1, 2],
    ['0 1/2', 1, 2],
    ['10/4', 5, 2],
    ['0.125', 1, 8],
  ])('reads "%s" as %i/%i', (input, num, den) => {
    expect(parsed(input)).toMatchObject({ num, den });
  });

  it('keeps what the person typed, with the spaces tidied, as the text', () => {
    expect(parsed(' 1  1/4 ').text).toBe('1 1/4');
    expect(parsed('1,5').text).toBe('1,5');
    expect(parsed('1 / 2').text).toBe('1/2');
  });

  it.each<[string, QuantityErrorCode]>([
    ['', 'empty'],
    ['   ', 'empty'],
    ['abc', 'format'],
    ['1/0', 'zero-denominator'],
    ['0', 'zero'],
    ['0/5', 'zero'],
    ['0.0', 'zero'],
    ['-1', 'negative'],
    ['−1/2', 'negative'],
    ['1/2/3', 'format'],
    ['1 2', 'format'],
    ['1.2.3', 'format'],
    ['1/', 'format'],
    ['/2', 'format'],
    ['1.5/2', 'format'],
    ['1e3', 'format'],
    ['½', 'format'],
    ['1.2345', 'too-precise'],
    ['100000', 'too-large'],
    ['1/1001', 'too-large'],
    ['99999999999999999999999999', 'too-large'],
  ])('rejects "%s" with the code %s, without throwing', (input, code) => {
    expect(() => parseQuantity(input)).not.toThrow();
    expect(errorOf(input)).toBe(code);
  });

  it('has a message in Spanish for every error code', () => {
    const codes: QuantityErrorCode[] = [
      'empty',
      'format',
      'zero',
      'negative',
      'zero-denominator',
      'too-large',
      'too-precise',
    ];
    for (const code of codes) expect(QUANTITY_ERROR_MESSAGES[code]).toMatch(/\.$/);
  });

  it('accepts the largest quantities allowed', () => {
    expect(parsed('9999 1/2')).toMatchObject({ num: 19999, den: 2 });
    expect(parsed('99999')).toMatchObject({ num: 99999, den: 1 });
    expect(parsed('99999 999/1000')).toMatchObject({ num: 99999999, den: 1000 });
  });
});

describe('fraction arithmetic', () => {
  it('adds the example of the requirement: 1/2 + 1.5 = 2', () => {
    expect(addFractions(parsed('1/2'), parsed('1.5'))).toEqual({ num: 2, den: 1 });
  });

  it('adds thirds exactly: 1/3 + 1/3 + 1/3 = 1', () => {
    const third = parsed('1/3');
    expect(sumFractions([third, third, third])).toEqual({ num: 1, den: 1 });
    expect(multiplyFractions(third, { num: 3, den: 1 })).toEqual({ num: 1, den: 1 });
  });

  it('returns null for an empty sum', () => {
    expect(sumFractions([])).toBeNull();
  });

  it('does not lose precision over thousands of sums', () => {
    // 0.1 added 10 000 times is 1000 exactly (floating point gives 1000.0000000001588).
    const tenth = parsed('0.1');
    expect(sumFractions(Array.from({ length: 10_000 }, () => tenth))).toEqual({
      num: 1000,
      den: 1,
    });

    const big = parsed('9999 1/2');
    expect(sumFractions(Array.from({ length: 1000 }, () => big))).toEqual({
      num: 9_999_500,
      den: 1,
    });

    // Mixed denominators: 1/3 + 1/7 + 1/11, a hundred times each.
    const mixed = [parsed('1/3'), parsed('1/7'), parsed('1/11')];
    const total = sumFractions(Array.from({ length: 300 }, (_, index) => mixed[index % 3]!));
    expect(total).toEqual({ num: 13100, den: 231 });
  });

  it('multiplies, divides and compares', () => {
    expect(multiplyFractions({ num: 3, den: 2 }, { num: 1000, den: 1 })).toEqual({
      num: 1500,
      den: 1,
    });
    expect(divideFractions({ num: 1500, den: 1 }, { num: 1000, den: 1 })).toEqual({
      num: 3,
      den: 2,
    });
    expect(compareFractions({ num: 1, den: 3 }, { num: 1, den: 2 })).toBeLessThan(0);
    expect(compareFractions({ num: 2, den: 4 }, { num: 1, den: 2 })).toBe(0);
    expect(fractionsEqual({ num: 2, den: 4 }, { num: 1, den: 2 })).toBe(true);
  });

  it('reduces and validates', () => {
    expect(reduceFraction({ num: 6, den: 4 })).toEqual({ num: 3, den: 2 });
    expect(isValidFraction({ num: 1, den: 2 })).toBe(true);
    expect(isValidFraction({ num: 0, den: 2 })).toBe(false);
    expect(isValidFraction({ num: 1, den: 0 })).toBe(false);
    expect(isValidFraction({ num: 1.5, den: 2 })).toBe(false);
    expect(isValidFraction({ num: -1, den: 2 })).toBe(false);
  });

  it('refuses a result outside the safe integer range instead of rounding it', () => {
    const huge = { num: Number.MAX_SAFE_INTEGER, den: 1 };
    expect(() => addFractions(huge, huge)).toThrow(RangeError);
  });
});

describe('formatFraction', () => {
  it.each([
    [3, 2, '1 1/2'],
    [17, 3, '5 2/3'],
    [2, 1, '2'],
    [7, 8, '7/8'],
    [6, 4, '1 1/2'],
    [4, 2, '2'],
    [19999, 2, '9999 1/2'],
  ])('%i/%i reads "%s"', (num, den, text) => {
    expect(formatFraction({ num, den })).toBe(text);
  });

  it('round-trips through parseQuantity', () => {
    for (const text of ['1 1/2', '5 2/3', '2', '7/8', '9999 1/2']) {
      expect(formatFraction(parsed(text))).toBe(text);
    }
    expect(quantityFromFraction({ num: 6, den: 4 })).toEqual({ num: 3, den: 2, text: '1 1/2' });
  });
});
