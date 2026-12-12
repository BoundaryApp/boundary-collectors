const AMOUNT = /^([+-])?(\d+)(?:\.(\d*))?$/;

/** The number of minor-unit digits ISO 4217 gives a currency: 2 for USD, 0 for JPY, 3 for BHD. */
export function minorDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency: currency.toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2;
}

/**
 * Converts a decimal amount string to integer minor units by string arithmetic. Trailing zeros
 * past the currency's digits are allowed (`"12.3400"`); any other digit there throws.
 */
export function toMinorUnits(amount: string, currency: string): number {
  const m = AMOUNT.exec(amount.trim());
  if (!m) throw new Error(`Not a decimal amount: ${JSON.stringify(amount)}`);
  const [, sign, whole, frac = ''] = m;
  const digits = minorDigits(currency);
  if (/[^0]/.test(frac.slice(digits))) throw new Error(`${amount} has more decimals than ${currency.toUpperCase()} allows`);
  const minor = Number(whole + frac.slice(0, digits).padEnd(digits, '0'));
  if (!Number.isSafeInteger(minor)) throw new Error(`${amount} is too large`);
  return sign === '-' && minor !== 0 ? -minor : minor;
}

/** Formats integer minor units as a decimal string with the currency's digits: -50000 USD is "-500.00". */
export function fromMinorUnits(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor)) throw new Error(`Not an integer amount: ${minor}`);
  const digits = minorDigits(currency);
  const abs = String(Math.abs(minor)).padStart(digits + 1, '0');
  const text = digits ? `${abs.slice(0, -digits)}.${abs.slice(-digits)}` : abs;
  return minor < 0 ? `-${text}` : text;
}
