import { createHash } from 'node:crypto';

/** The account id boundary gives a token it can't look up: provider plus 12 hex chars of its SHA-256. */
export function tokenFingerprint(provider: string, token: string): string {
  return `${provider}:${createHash('sha256').update(token).digest('hex').slice(0, 12)}`;
}
