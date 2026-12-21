import { ProviderError } from '@boundarylabs/sqlite-source';

const TIMEOUT_MS = 20_000;

export interface VendorRequest {
  url: string;
  /** Headers that carry the key. `Accept` and, with a body, `Content-Type` are added. */
  headers: Record<string, string>;
  /** Sent as JSON with POST. Without it the request is a GET. */
  body?: unknown;
}

/**
 * One request to a vendor, for keys that `sqlite-source`'s bearer-token `fetchJson` can't send. An
 * error names the vendor and the HTTP status and nothing else: no key, address, request or answer.
 * Redirects are refused, because `fetch` would send a header such as `X-API-KEY` on to another host.
 */
export async function requestJson(fetchFn: typeof fetch, vendor: string, request: VendorRequest): Promise<unknown> {
  const hasBody = request.body !== undefined;
  let res: Response;
  try {
    res = await fetchFn(request.url, {
      method: hasBody ? 'POST' : 'GET',
      headers: { ...request.headers, Accept: 'application/json', ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
      ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The underlying error can echo request details, so it is dropped.
    throw new ProviderError(vendor, null, `Could not reach ${vendor}.`);
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError(vendor, res.status, `${vendor} refused the key (HTTP ${res.status}).`);
  if (!res.ok) throw new ProviderError(vendor, res.status, `${vendor} returned HTTP ${res.status}.`);
  try {
    return await res.json();
  } catch {
    throw new ProviderError(vendor, res.status, `${vendor} returned an answer that could not be read as JSON.`);
  }
}

/** An answer without what the source needs. `what` names it in our words, never the vendor's text. */
export const unexpectedAnswer = (vendor: string, what: string): ProviderError =>
  new ProviderError(vendor, null, `${vendor}'s answer ${what}.`);
