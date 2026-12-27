import { expect, it } from 'vitest';
import { upsertAccount } from '../accounts.ts';
import { memoryDb } from './helpers.ts';

it('upsertAccount inserts and renames', () => {
  const db = memoryDb();
  upsertAccount(db, { id: 'vultr:1', provider: 'vultr', displayName: 'A' });
  upsertAccount(db, { id: 'vultr:1', provider: 'vultr', displayName: 'B' });
  expect(db.prepare('SELECT id, provider, display_name FROM accounts').all()).toEqual([{ id: 'vultr:1', provider: 'vultr', display_name: 'B' }]);
});
