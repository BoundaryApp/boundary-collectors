/** The prefix of every `imported_id` this package sets that is not a finance-table row's. */
export const TOOL_PREFIX = 'finance-to-actual:';

/** The `imported_id` of a finance-table transaction: `<source>:<source_id>`. */
export const importedIdOf = (source: string, sourceId: string) => `${source}:${sourceId}`;

/** The `imported_id` of a starting balance this package created. */
export const startingBalanceImportedId = (actualAccountId: string) => `${TOOL_PREFIX}starting-balance:${actualAccountId}`;

/** True for an `imported_id` that came from a finance source (`<source>:…`), not from this tool's own rows. */
export function isSourceImportedId(importedId: string | null, sources: string[]): boolean {
  return !!importedId && sources.some((s) => importedId.startsWith(`${s}:`));
}

/** True for any `imported_id` this package wrote: a source row or one of its own. */
export function isToolImportedId(importedId: string | null, sources: string[]): boolean {
  return !!importedId && (importedId.startsWith(TOOL_PREFIX) || isSourceImportedId(importedId, sources));
}
