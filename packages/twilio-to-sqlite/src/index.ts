import {
  addDecimals, applyServiceCostSchema, compareDecimals, firstDay, lastDay, lastFullDay, lateChargesPossible, monthsBefore, monthState,
  parseDecimal, replaceMonthCosts, requestJson, serviceAccount, subtractDecimals, unexpectedAnswer, utcDay, utcMonth,
} from '@boundarylabs/service-cost-tables';
import type { MonthCosts, ServiceAccount } from '@boundarylabs/service-cost-tables';
import { requiredEnv, writeRawObjects } from '@boundarylabs/sqlite-source';
import type { DataSource, DataSourceManifest } from '@boundarylabs/sqlite-source';
import type Database from 'better-sqlite3';
import manifest from '../datasource.json' with { type: 'json' };

const API = 'https://api.twilio.com';
const HISTORY_MONTHS = 12;
const MAX_PAGES = 20;

/**
 * The usage categories each part adds up. Twilio's categories overlap (`calls` holds
 * `calls-inbound`), so only categories that don't contain one another are listed. What they leave
 * out of `totalprice` is the part `other`.
 */
export const PART_CATEGORIES: Record<string, string[]> = {
  numbers: ['phonenumbers'],
  calls: ['calls'],
  texts: ['sms', 'mms'],
  lookups: ['lookups'],
  registration: ['a2p-registration-fees'],
};

export interface TwilioCredentials {
  accountSid: string;
  keySid: string;
  keySecret: string;
}

export function credentialsFrom(env: NodeJS.ProcessEnv): TwilioCredentials {
  const credentials = {
    accountSid: requiredEnv(env, 'TWILIO_ACCOUNT_SID'),
    keySid: requiredEnv(env, 'TWILIO_BILLING_KEY_SID'),
    keySecret: requiredEnv(env, 'TWILIO_BILLING_KEY_SECRET'),
  };
  if (!/^AC[0-9a-f]{32}$/i.test(credentials.accountSid)) throw new Error('TWILIO_ACCOUNT_SID must be AC followed by 32 hex characters.');
  return credentials;
}

interface UsageRecord {
  category?: string;
  price?: string | number | null;
  price_unit?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  as_of?: string | null;
}

interface UsagePage {
  usage_records?: UsageRecord[];
  next_page_uri?: string | null;
}

async function readMonth(fetchFn: typeof fetch, credentials: TwilioCredentials, month: string, now: Date): Promise<UsageRecord[]> {
  const path = `/2010-04-01/Accounts/${credentials.accountSid}/Usage/Records.json`;
  const today = utcDay(now);
  const end = today < lastDay(month) ? today : lastDay(month);
  const headers = { Authorization: `Basic ${Buffer.from(`${credentials.keySid}:${credentials.keySecret}`).toString('base64')}` };
  const records: UsageRecord[] = [];
  let url: URL | null = new URL(`${path}?StartDate=${firstDay(month)}&EndDate=${end}&PageSize=1000`, API);
  for (let page = 0; url; page++) {
    if (page === MAX_PAGES) throw unexpectedAnswer('Twilio', `runs past ${MAX_PAGES} pages`);
    const body = (await requestJson(fetchFn, 'Twilio', { url: url.href, headers })) as UsagePage | null;
    if (!Array.isArray(body?.usage_records)) throw unexpectedAnswer('Twilio', 'has no usage records');
    records.push(...body.usage_records);
    url = body.next_page_uri ? new URL(body.next_page_uri, API) : null;
    // The key goes only to the one path this source reads.
    if (url && (url.origin !== API || url.pathname !== path)) throw unexpectedAnswer('Twilio', 'points its next page somewhere else');
  }
  return records;
}

function price(record: UsageRecord | undefined): string {
  const amount = parseDecimal(record?.price ?? 0);
  if (amount === null) throw unexpectedAnswer('Twilio', 'has a price that is not a number');
  return amount;
}

function monthCosts(account: string, month: string, records: UsageRecord[], now: Date): MonthCosts {
  const byCategory = new Map(records.map((r) => [r.category, r]));
  const total = byCategory.get('totalprice');
  // A null total is no usage, as long as no category has a price. A total that isn't there is an error.
  if (!total || total.price === undefined) throw unexpectedAnswer('Twilio', 'has no total price');
  if (total.price === null && records.some((r) => compareDecimals(price(r), '0') !== 0)) throw unexpectedAnswer('Twilio', 'has no total price');
  if ((total.start_date && total.start_date < firstDay(month)) || (total.end_date && total.end_date > lastDay(month))) {
    throw unexpectedAnswer('Twilio', 'covers other dates than the ones asked for');
  }
  const currency = total.price_unit?.toUpperCase() ?? '';
  if (!/^[A-Z]{3}$/.test(currency)) throw unexpectedAnswer('Twilio', 'has no currency');
  const parts = Object.entries(PART_CATEGORIES).map(([part, categories]) => {
    const used = categories.map((c) => byCategory.get(c)).filter((r) => r !== undefined);
    if (used.some((r) => compareDecimals(price(r), '0') !== 0 && r.price_unit?.toUpperCase() !== currency)) throw unexpectedAnswer('Twilio', 'mixes currencies');
    return { part, amount: addDecimals('0', ...used.map(price)) };
  });
  parts.push({ part: 'other', amount: subtractDecimals(price(total), addDecimals(...parts.map((p) => p.amount))) });
  const asOf = total.as_of ? new Date(total.as_of) : now;
  if (Number.isNaN(asOf.getTime())) throw unexpectedAnswer('Twilio', 'has a date that could not be read');
  return {
    source: 'twilio', account, month, partial: false, through: lastFullDay(month, asOf < now ? asOf : now),
    parts: parts.map((p) => ({ ...p, currency, moneySource: 'billed' as const })),
  };
}

/** Replaces the raw records of the months that were read and leaves the others. */
function writeRaw(db: Database.Database, account: string, months: Map<string, UsageRecord[]>, now: Date): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'twilio_raw'").get();
  const stored = exists ? (db.prepare('SELECT DISTINCT substr(remote_id, 1, 7) FROM twilio_raw WHERE account = ?').pluck().all(account) as string[]) : [];
  const objects = [...months].flatMap(([month, records]) =>
    records
      .filter((r) => r.category === 'totalprice' || compareDecimals(price(r), '0') !== 0)
      .map((r) => ({ kind: 'usage_record', remoteId: `${month}:${r.category}`, body: r }))
  );
  writeRawObjects(db, 'twilio_raw', account, objects, now, stored.filter((m) => !months.has(m)).map((m) => `${m}:`));
}

const twilio: DataSource<TwilioCredentials, Record<string, never>, ServiceAccount> = {
  manifest: manifest as DataSourceManifest,

  async sync({ db, credentials, fetch: fetchFn = fetch, now = () => new Date() }) {
    applyServiceCostSchema(db);
    const at = now();
    const current = utcMonth(at);
    const key = { source: 'twilio', account: `twilio:${credentials.accountSid}` };
    // Any of the last twelve months without a final figure: all of them on the first sync.
    const earlier = Array.from({ length: HISTORY_MONTHS }, (_, i) => monthsBefore(current, i + 1))
      .filter((month, i) => (i === 0 && lateChargesPossible(at)) || monthState(db, key, month) !== 'complete');

    const months = new Map<string, UsageRecord[]>();
    for (const month of [current, ...earlier]) months.set(month, await readMonth(fetchFn, credentials, month, at));
    const costs = [...months].map(([month, records]) => monthCosts(key.account, month, records, at));

    db.transaction(() => {
      writeRaw(db, key.account, months, at);
      for (const c of costs) replaceMonthCosts(db, c, at);
    })();
    return { accounts: [serviceAccount(db, key, 'Twilio', current)], gaps: [] };
  },
};

export default twilio;
