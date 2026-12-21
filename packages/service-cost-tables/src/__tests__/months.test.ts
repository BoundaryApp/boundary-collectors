import { expect, it } from 'vitest';
import { lastDay, lastFullDay, lateChargesPossible, monthsBefore } from '../index.ts';

it('steps back over a year', () => {
  expect(monthsBefore('2026-01', 1)).toBe('2025-12');
  expect(monthsBefore('2026-12', 12)).toBe('2025-12');
  expect(lastDay('2028-02')).toBe('2028-02-29');
});

it('gives the last day that was over', () => {
  expect(lastFullDay('2026-12', new Date('2026-12-21T13:10:00Z'))).toBe('2026-12-20');
  expect(lastFullDay('2026-12', new Date('2026-12-01T13:10:00Z'))).toBeNull();
  expect(lastFullDay('2026-12', new Date('2027-01-01T00:00:00Z'))).toBe('2026-12-31');
  expect(lastFullDay('2026-12', new Date('2027-03-09T00:00:00Z'))).toBe('2026-12-31');
});

it('expects late charges through the 5th', () => {
  expect(lateChargesPossible(new Date('2027-01-05T23:59:59Z'))).toBe(true);
  expect(lateChargesPossible(new Date('2027-01-06T00:00:00Z'))).toBe(false);
});
