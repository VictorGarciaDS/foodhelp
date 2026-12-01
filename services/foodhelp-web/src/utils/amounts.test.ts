import { describe, expect, it } from 'vitest';
import { amountForDisplay } from './amounts';

describe('amountForDisplay', () => {
  it('keeps common fractions and converts uncommon rationals to decimals', () => {
    expect(amountForDisplay('1/2')).toBe('1 / 2');
    expect(amountForDisplay('1332/5')).toBe('266.4');
    expect(amountForDisplay('5')).toBe('5');
  });
});
