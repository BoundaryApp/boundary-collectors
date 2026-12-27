import { expect, it } from 'vitest';
import { tokenFingerprint } from '../accountId.ts';

it('is the provider and 12 hex characters of the SHA-256', () => {
  expect(tokenFingerprint('hetzner', 'abc')).toBe('hetzner:ba7816bf8f01');
});
