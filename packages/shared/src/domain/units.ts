/**
 * Unit conversion rules (DATABASE.md "measurement-unit", Q-04). Two amounts can
 * be added when their units share a convertible dimension (mass, volume, count)
 * or are the very same unit. Custom units never convert.
 */
import type { CatalogUnit, UnitDimension } from '../catalog/seed';
import { multiplyFractions, type Fraction } from './quantity';

/** The fields conversion needs; global and custom units both satisfy it. */
export type ConvertibleUnit = Pick<CatalogUnit, 'uid' | 'dimension' | 'baseFactor'>;

export const BASE_UNIT_NAMES: Record<Exclude<UnitDimension, 'other'>, string> = {
  mass: 'gramo',
  volume: 'mililitro',
  count: 'pieza',
};

export function isConvertible(unit: ConvertibleUnit): boolean {
  return unit.dimension !== 'other' && unit.baseFactor !== null;
}

/**
 * Key that groups amounts which can be added together: the dimension for
 * convertible units, the unit itself otherwise.
 */
export function unitGroupKey(unit: ConvertibleUnit): string {
  return isConvertible(unit) ? `dimension:${unit.dimension}` : `unit:${unit.uid}`;
}

export function canCombineUnits(a: ConvertibleUnit, b: ConvertibleUnit): boolean {
  return unitGroupKey(a) === unitGroupKey(b);
}

/**
 * Amount expressed in the base unit of the dimension (gram, millilitre,
 * piece). For a non-convertible unit the amount is returned unchanged.
 */
export function toBaseAmount(amount: Fraction, unit: ConvertibleUnit): Fraction {
  return isConvertible(unit) && unit.baseFactor
    ? multiplyFractions(amount, unit.baseFactor)
    : amount;
}

/** Converts between two units of the same convertible dimension; null if they do not combine. */
export function convertAmount(
  amount: Fraction,
  from: ConvertibleUnit,
  to: ConvertibleUnit,
): Fraction | null {
  if (from.uid === to.uid) return amount;
  if (!isConvertible(from) || !isConvertible(to) || from.dimension !== to.dimension) return null;
  if (!from.baseFactor || !to.baseFactor) return null;
  const inBase = multiplyFractions(amount, from.baseFactor);
  return multiplyFractions(inBase, { num: to.baseFactor.den, den: to.baseFactor.num });
}

/** "1 Taza", "2 Tazas": plural for anything other than exactly one. */
export function unitLabel(
  unit: { name: string; namePlural?: string | null },
  amount: Fraction,
): string {
  const isOne = amount.num === amount.den;
  return isOne || !unit.namePlural ? unit.name : unit.namePlural;
}
