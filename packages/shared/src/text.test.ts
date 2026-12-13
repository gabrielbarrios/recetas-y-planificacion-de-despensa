import { describe, expect, it } from 'vitest';
import { cleanText, normalizeName } from './text';

describe('normalizeName', () => {
  it('trims, collapses whitespace, lowercases and strips accents', () => {
    expect(normalizeName('  Súper   Mercado ')).toBe('super mercado');
  });

  it('treats names that differ only in case or accents as equal', () => {
    expect(normalizeName('CARNICERÍA')).toBe(normalizeName('carniceria'));
    expect(normalizeName('Jitomate')).toBe(normalizeName('jitómate'));
  });

  it('removes the tilde of ñ and the diaeresis of ü like any other diacritic', () => {
    expect(normalizeName('Piña')).toBe('pina');
    expect(normalizeName('Pingüino')).toBe('pinguino');
  });

  it('handles tabs, new lines and precomposed or decomposed input alike', () => {
    expect(normalizeName('La\tComer\n ')).toBe('la comer');
    expect(normalizeName('Café')).toBe(normalizeName('Café'));
  });

  it('returns an empty string for blank input', () => {
    expect(normalizeName('   ')).toBe('');
  });
});

describe('cleanText', () => {
  it('trims and collapses whitespace but keeps case and accents', () => {
    expect(cleanText('  Súper   Mercado ')).toBe('Súper Mercado');
  });
});
