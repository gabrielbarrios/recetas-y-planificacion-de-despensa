import { describe, expect, it } from 'vitest';
import {
  formatDayName,
  formatLongDate,
  formatPlanDate,
  formatPlanLength,
  formatPlanRange,
  formatShortDay,
  proposePlanName,
} from './plan-format';

describe('plan dates as text', () => {
  it('writes the card date as «Sep 6, 2026»', () => {
    expect(formatPlanDate('2026-09-06')).toBe('Sep 6, 2026');
    expect(formatPlanDate('2026-12-07')).toBe('Dic 7, 2026');
  });

  it('names the weekday from the calendar date, whatever the time zone', () => {
    expect(formatLongDate('2026-09-06')).toBe('domingo 6 de septiembre de 2026');
    expect(formatDayName('2026-12-07')).toBe('lunes 7 de diciembre');
    expect(formatShortDay('2026-12-09')).toBe('mié 9 dic');
  });

  it('writes a range without repeating what both ends share', () => {
    expect(formatPlanRange('2026-09-06', '2026-09-12')).toBe('del 6 al 12 de septiembre de 2026');
    expect(formatPlanRange('2026-11-28', '2026-12-03')).toBe(
      'del 28 de noviembre al 3 de diciembre de 2026',
    );
    expect(formatPlanRange('2026-12-28', '2027-01-03')).toBe(
      'del 28 de diciembre de 2026 al 3 de enero de 2027',
    );
    expect(formatPlanRange('2026-09-06', '2026-09-06')).toBe('del 6 de septiembre de 2026');
  });

  it('proposes a name by type of plan', () => {
    expect(proposePlanName('day', '2026-12-07', '2026-12-07')).toBe('Día 7 dic 2026');
    expect(proposePlanName('week', '2026-12-07', '2026-12-13')).toBe('Semana del 7 dic 2026');
    expect(proposePlanName('custom', '2026-12-07', '2026-12-20')).toBe('Del 7 al 20 dic 2026');
    expect(proposePlanName('custom', '2026-11-28', '2026-12-03')).toBe('Del 28 nov al 3 dic 2026');
    expect(proposePlanName('custom', '2026-12-07', '2026-12-07')).toBe('Día 7 dic 2026');
  });

  it('counts the days of a plan', () => {
    expect(formatPlanLength('2026-12-07', '2026-12-07')).toBe('1 día');
    expect(formatPlanLength('2026-12-07', '2026-12-13')).toBe('7 días');
  });

  it('rejects something that is not a date', () => {
    expect(() => formatPlanDate('2026-02-30')).toThrow(RangeError);
  });
});
