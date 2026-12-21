import { expect, it } from 'vitest';
import { addDecimals, compareDecimals, multiplyDecimals, parseDecimal, subtractDecimals } from '../index.ts';

it('writes whole units with at least two places', () => {
  expect(parseDecimal(55)).toBe('55.00');
  expect(parseDecimal('1.15')).toBe('1.15');
  expect(parseDecimal('2192.84855')).toBe('2192.84855');
  expect(parseDecimal('-0.5')).toBe('-0.50');
  expect(parseDecimal(0)).toBe('0.00');
});

it('drops floating point noise and reads exponents', () => {
  expect(parseDecimal(0.1 + 0.2)).toBe('0.30');
  expect(parseDecimal(1e-7)).toBe('0.0000001');
  expect(parseDecimal('1.5e3')).toBe('1500.00');
  expect(parseDecimal('0.00000000005')).toBe('0.0000000001');
});

it('returns null for anything that is not a number', () => {
  for (const v of [null, undefined, '', 'abc', '1,000', NaN, Infinity, {}, true]) expect(parseDecimal(v)).toBeNull();
});

it('adds, subtracts, multiplies and compares exactly', () => {
  expect(addDecimals('0.10', '0.20', '-0.05')).toBe('0.25');
  expect(subtractDecimals('100.10', '99.95')).toBe('0.15');
  expect(multiplyDecimals('18.40', '0.055')).toBe('1.012');
  expect(multiplyDecimals('-1.00', '0.055')).toBe('-0.055');
  expect(compareDecimals('2.00', '10.00')).toBe(-1);
  expect(compareDecimals('2.0', '2.00')).toBe(0);
});
