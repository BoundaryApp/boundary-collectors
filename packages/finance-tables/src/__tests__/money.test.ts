import { expect, it } from 'vitest';
import { fromMinorUnits, toMinorUnits } from '../index.ts';

it('converts exactly for 2, 0 and 3 minor digits', () => {
  expect(toMinorUnits('12.3400', 'USD')).toBe(1234);
  expect(toMinorUnits('1500', 'JPY')).toBe(1500);
  expect(toMinorUnits('1.234', 'BHD')).toBe(1234);
  expect(toMinorUnits('-7.5', 'USD')).toBe(-750);
  expect(toMinorUnits('0.10', 'usd')).toBe(10);
});

it('never returns negative zero', () => {
  const r = toMinorUnits('-0.00', 'USD');
  expect(r).toBe(0);
  expect(Object.is(r, -0)).toBe(false);
});

it('throws on significant digits past the exponent, or a malformed amount', () => {
  expect(() => toMinorUnits('1.235', 'USD')).toThrow();
  expect(() => toMinorUnits('1.5', 'JPY')).toThrow();
  expect(() => toMinorUnits('abc', 'USD')).toThrow();
});

it('formats minor units', () => {
  expect(fromMinorUnits(-50000, 'USD')).toBe('-500.00');
  expect(fromMinorUnits(5, 'USD')).toBe('0.05');
  expect(fromMinorUnits(-5, 'USD')).toBe('-0.05');
  expect(fromMinorUnits(1500, 'JPY')).toBe('1500');
  expect(fromMinorUnits(1234, 'BHD')).toBe('1.234');
});
