import { describe, expect, it } from 'vitest';
import { UNIT_SEED, type CatalogUnit } from '../catalog/seed';
import { addFractions, formatFraction, parseQuantity, type Fraction } from './quantity';
import {
  canCombineUnits,
  convertAmount,
  isConvertible,
  toBaseAmount,
  unitGroupKey,
  unitLabel,
  type ConvertibleUnit,
} from './units';

function unit(name: string): CatalogUnit {
  const found = UNIT_SEED.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`No unit named ${name} in the seed`);
  return found;
}

function amount(text: string): Fraction {
  const result = parseQuantity(text);
  if (!result.ok) throw new Error(text);
  return result.value;
}

/** Adds two amounts and expresses the total in `target`. */
function addIn(
  [a, unitA]: [string, ConvertibleUnit],
  [b, unitB]: [string, ConvertibleUnit],
  target: ConvertibleUnit,
): string | null {
  const left = convertAmount(amount(a), unitA, target);
  const right = convertAmount(amount(b), unitB, target);
  return left && right ? formatFraction(addFractions(left, right)) : null;
}

const custom = (uid: string): ConvertibleUnit => ({ uid, dimension: 'other', baseFactor: null });

describe('unit conversion', () => {
  it('500 g + 1.5 kg = 2 kg', () => {
    expect(canCombineUnits(unit('Gramo'), unit('Kilogramo'))).toBe(true);
    expect(addIn(['500', unit('Gramo')], ['1.5', unit('Kilogramo')], unit('Kilogramo'))).toBe('2');
    expect(addIn(['500', unit('Gramo')], ['1.5', unit('Kilogramo')], unit('Gramo'))).toBe('2000');
  });

  it('grams and pieces do not combine', () => {
    expect(canCombineUnits(unit('Gramo'), unit('Pieza'))).toBe(false);
    expect(convertAmount(amount('500'), unit('Gramo'), unit('Pieza'))).toBeNull();
    expect(unitGroupKey(unit('Gramo'))).not.toBe(unitGroupKey(unit('Pieza')));
  });

  it('1 dozen + 6 pieces = 18 pieces', () => {
    expect(addIn(['1', unit('Docena')], ['6', unit('Pieza')], unit('Pieza'))).toBe('18');
    expect(canCombineUnits(unit('Unidad'), unit('Docena'))).toBe(true);
  });

  it('kitchen measures convert to millilitres (Q-04)', () => {
    const ml = unit('Mililitro');
    expect(toBaseAmount(amount('1'), unit('Taza'))).toEqual({ num: 240, den: 1 });
    expect(toBaseAmount(amount('1'), unit('Taza medidora'))).toEqual({ num: 240, den: 1 });
    expect(toBaseAmount(amount('1'), unit('Media taza'))).toEqual({ num: 120, den: 1 });
    expect(toBaseAmount(amount('1'), unit('Cucharada'))).toEqual({ num: 15, den: 1 });
    expect(toBaseAmount(amount('1'), unit('Cucharadita'))).toEqual({ num: 5, den: 1 });
    expect(addIn(['1 1/2', unit('Taza')], ['2', unit('Cucharada')], ml)).toBe('390');
    expect(addIn(['1', unit('Litro')], ['1', unit('Taza')], unit('Litro'))).toBe('1 6/25');
    expect(canCombineUnits(unit('Taza'), unit('Litro'))).toBe(true);
    expect(canCombineUnits(unit('Taza'), unit('Gramo'))).toBe(false);
  });

  it('a milligram is a thousandth of a gram, exactly', () => {
    expect(convertAmount(amount('250'), unit('Miligramo'), unit('Gramo'))).toEqual({
      num: 1,
      den: 4,
    });
  });

  it('units without a factor only add up with themselves', () => {
    const can = unit('Lata');
    const pack = unit('Paquete');
    expect(isConvertible(can)).toBe(false);
    expect(canCombineUnits(can, can)).toBe(true);
    expect(canCombineUnits(can, pack)).toBe(false);
    expect(convertAmount(amount('2'), can, can)).toMatchObject({ num: 2, den: 1 });
    expect(convertAmount(amount('2'), can, pack)).toBeNull();
    expect(toBaseAmount(amount('2'), can)).toMatchObject({ num: 2, den: 1 });
  });

  it('custom units only combine with themselves', () => {
    const mine = custom('custom-1');
    const other = custom('custom-2');
    expect(canCombineUnits(mine, mine)).toBe(true);
    expect(canCombineUnits(mine, other)).toBe(false);
    expect(canCombineUnits(mine, unit('Pieza'))).toBe(false);
    expect(canCombineUnits(mine, unit('Lata'))).toBe(false);
    expect(convertAmount(amount('3'), mine, unit('Gramo'))).toBeNull();
    expect(unitGroupKey(mine)).toBe('unit:custom-1');
  });
});

describe('unitLabel', () => {
  it('uses the singular only for exactly one', () => {
    const cup = unit('Taza');
    expect(unitLabel(cup, amount('1'))).toBe('Taza');
    expect(unitLabel(cup, amount('2/2'))).toBe('Taza');
    expect(unitLabel(cup, amount('2'))).toBe('Tazas');
    expect(unitLabel(cup, amount('1/2'))).toBe('Tazas');
    expect(unitLabel(cup, amount('1 1/2'))).toBe('Tazas');
  });

  it('falls back to the name when there is no plural', () => {
    expect(unitLabel({ name: 'Chorrito', namePlural: null }, amount('3'))).toBe('Chorrito');
    expect(unitLabel({ name: 'Chorrito' }, amount('3'))).toBe('Chorrito');
  });
});
