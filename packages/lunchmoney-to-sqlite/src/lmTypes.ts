/**
 * The fields of Lunch Money's v1 API responses that the mapping reads. Everything else LM returns
 * is kept as well, in the raw table and in each row's `extra`.
 */

export interface LmUser {
  user_id: number;
  user_name: string;
  primary_currency: string;
  [key: string]: unknown;
}

export interface LmAsset {
  id: number;
  type_name: string;
  subtype_name: string | null;
  name: string;
  display_name: string | null;
  balance: string;
  balance_as_of: string | null;
  closed_on: string | null;
  currency: string;
  institution_name: string | null;
  exclude_transactions: boolean;
  created_at: string | null;
  [key: string]: unknown;
}

export interface LmPlaidAccount {
  id: number;
  date_linked: string | null;
  name: string;
  display_name: string | null;
  type: string;
  subtype: string | null;
  mask: string | null;
  institution_name: string | null;
  status: string;
  balance: string;
  currency: string;
  balance_last_update: string | null;
  [key: string]: unknown;
}

export interface LmCategory {
  id: number;
  name: string;
  is_income: boolean;
  archived: boolean;
  is_group: boolean;
  group_id: number | null;
  children?: { id: number; name: string }[];
  [key: string]: unknown;
}

export interface LmTag {
  id: number;
  name: string;
  [key: string]: unknown;
}

export interface LmRecurringItem {
  id: number;
  start_date: string | null;
  end_date: string | null;
  payee: string;
  currency: string;
  amount: string;
  granularity: string;
  quantity: number;
  billing_date?: string | null;
  plaid_account_id: number | null;
  asset_id: number | null;
  category_id: number | null;
  [key: string]: unknown;
}

export interface LmTransaction {
  id: number;
  date: string;
  payee: string | null;
  amount: string;
  currency: string;
  to_base?: number | null;
  category_id?: number | null;
  status?: string | null;
  is_pending?: boolean;
  notes?: string | null;
  original_name?: string | null;
  parent_id?: number | null;
  has_children?: boolean;
  group_id?: number | null;
  is_group?: boolean;
  asset_id?: number | null;
  plaid_account_id?: number | null;
  tags?: { id: number; name: string }[] | null;
  children?: Partial<LmTransaction>[];
  [key: string]: unknown;
}
