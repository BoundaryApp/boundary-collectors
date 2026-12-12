import { expect, it } from 'vitest';
import { monthsToFetch } from '../months.ts';

it('fetches every month from since without a cursor, or when full', () => {
  expect(monthsToFetch({ since: '2024-11', today: '2025-02-10', cursor: null, full: false })).toEqual(['2024-11', '2024-12', '2025-01', '2025-02']);
  expect(monthsToFetch({ since: '2024-11', today: '2025-02-10', cursor: '2025-02', full: true })).toEqual(['2024-11', '2024-12', '2025-01', '2025-02']);
});

it('refetches from the month 60 days before the end of the cursor month', () => {
  expect(monthsToFetch({ since: '2024-11', today: '2025-02-10', cursor: '2025-01', full: false })).toEqual(['2024-12', '2025-01', '2025-02']);
  expect(monthsToFetch({ since: '2025-01', today: '2025-02-10', cursor: '2025-02', full: false })).toEqual(['2025-01', '2025-02']);
});

it('crosses year ends', () => {
  expect(monthsToFetch({ since: '2000-01', today: '2025-01-03', cursor: '2025-01', full: false })).toEqual(['2024-12', '2025-01']);
});
