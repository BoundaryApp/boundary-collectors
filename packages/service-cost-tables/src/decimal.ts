const DECIMAL = /^([+-])?(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/;
const PLACES = 10;
const ONE = 10n ** BigInt(PLACES);

/** Integer division rounding half away from zero. */
function divide(n: bigint, d: bigint): bigint {
  const q = n / d;
  const r = n % d;
  return (r < 0n ? -r : r) * 2n >= d ? q + (n < 0n ? -1n : 1n) : q;
}

function toUnits(value: unknown): bigint | null {
  const m = typeof value === 'number' || typeof value === 'string' ? DECIMAL.exec(String(value).trim()) : null;
  if (!m) return null;
  const [, sign, whole, frac = '', exponent = '0'] = m;
  const shift = PLACES - frac.length + Number(exponent);
  const digits = BigInt(whole + frac);
  const units = shift >= 0 ? digits * 10n ** BigInt(shift) : divide(digits, 10n ** BigInt(-shift));
  return sign === '-' ? -units : units;
}

function units(value: string): bigint {
  const n = toUnits(value);
  if (n === null) throw new Error('Not a decimal amount');
  return n;
}

function format(n: bigint): string {
  const abs = (n < 0n ? -n : n).toString().padStart(PLACES + 1, '0');
  const frac = abs.slice(-PLACES).replace(/0+$/, '').padEnd(2, '0');
  return `${n < 0n ? '-' : ''}${abs.slice(0, -PLACES)}.${frac}`;
}

/**
 * A vendor's amount as decimal text with 2 to 10 places: 55 is `55.00`, 25.500000000000004 is
 * `25.50`. Returns null for anything that isn't a number, so the caller can throw a message that
 * doesn't repeat the vendor's answer.
 */
export function parseDecimal(value: unknown): string | null {
  const n = toUnits(value);
  return n === null ? null : format(n);
}

export const addDecimals = (...values: string[]): string => format(values.reduce((sum, v) => sum + units(v), 0n));
export const subtractDecimals = (a: string, b: string): string => format(units(a) - units(b));
export const multiplyDecimals = (a: string, b: string): string => format(divide(units(a) * units(b), ONE));

/** Negative, zero or positive as `a` is less than, equal to or greater than `b`. */
export function compareDecimals(a: string, b: string): number {
  const d = units(a) - units(b);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}
