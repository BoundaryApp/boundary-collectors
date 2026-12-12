import { expect, it } from 'vitest';
import { similarity } from '../similarity.ts';

it('scores shared tokens', () => {
  expect(similarity('Chase Sapphire', 'Chase Sapphire Preferred')).toBeGreaterThanOrEqual(0.7);
  expect(similarity('Checking', 'Savings')).toBe(0);
  expect(similarity('Everyday  Checking!', 'everyday checking')).toBe(1);
  expect(similarity('', '')).toBe(0);
});
