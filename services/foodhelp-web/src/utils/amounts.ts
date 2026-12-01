const commonDenominators = ['2', '3', '4', '8'];

export function amountForDisplay(value: string): string {
  const [numerator, denominator] = value.split('/');
  if (!denominator) return value;
  if (commonDenominators.includes(denominator)) return `${numerator} / ${denominator}`;
  return String(Math.round((Number(numerator) / Number(denominator)) * 10) / 10);
}
