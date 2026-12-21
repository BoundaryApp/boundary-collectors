/** Answers for all five vendors, made from each package's `synthetic-data/` and dated as asked. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FakeRequest } from '../../packages/service-cost-tables/src/testing.ts';

const read = (path: string) => JSON.parse(readFileSync(join(import.meta.dirname, '../../packages', path), 'utf8'));
const openrouter = read('openrouter-to-sqlite/synthetic-data/key.json');
const twilio = read('twilio-to-sqlite/synthetic-data/usage-records.json');
const vapi = read('vapi-to-sqlite/synthetic-data/analytics.json');
const hunter = read('hunter-to-sqlite/synthetic-data/account.json');
const unipile = read('unipile-to-sqlite/synthetic-data/accounts.json');

export const SYNTHETIC_ENV = {
  OPENROUTER_API_KEY: 'made-up-openrouter-key',
  TWILIO_ACCOUNT_SID: `AC${'0123456789abcdef'.repeat(2)}`,
  TWILIO_BILLING_KEY_SID: 'SKmadeup',
  TWILIO_BILLING_KEY_SECRET: 'made-up-twilio-secret',
  VAPI_API_KEY: 'made-up-vapi-key',
  HUNTER_API_KEY: 'made-up-hunter-key',
  UNIPILE_API_KEY: 'made-up-unipile-key',
  UNIPILE_API_URL: 'https://api.unipile.com/v2',
};

export function syntheticAnswer({ url, body }: FakeRequest): unknown {
  switch (url.hostname) {
    case 'openrouter.ai': return openrouter;
    case 'api.hunter.io': return hunter;
    case 'api.unipile.com': return unipile;
    case 'api.twilio.com': {
      const dates = { start_date: url.searchParams.get('StartDate'), end_date: url.searchParams.get('EndDate'), as_of: null };
      return { ...twilio, usage_records: twilio.usage_records.map((r: object) => ({ ...r, ...dates })) };
    }
    case 'api.vapi.ai':
      return (body as { queries: { name: string }[] }).queries.map(({ name }) => ({ ...vapi[0], name, result: [{ ...vapi[0].result[0], date: `${name}-01` }] }));
    default: throw new Error('No such vendor');
  }
}
