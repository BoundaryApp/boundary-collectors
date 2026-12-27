import { expect, it } from 'vitest';
import { tokenFingerprint } from '../accountId.ts';

it('matches boundary', () => {
  expect(tokenFingerprint('hetzner', 'abc')).toBe('hetzner:ba7816bf8f01');
});
