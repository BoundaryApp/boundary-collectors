/** A provider call that failed. The message never contains the token or the request. */
export class ProviderError extends Error {
  provider: string;
  status: number | null;
  constructor(provider: string, status: number | null, message: string) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.status = status;
  }
}

const TIMEOUT_MS = 20_000;

export async function fetchJson<T>(fetchFn: typeof fetch, provider: string, url: string, token: string): Promise<T> {
  return (await request<T>(fetchFn, provider, url, token)).body;
}

async function request<T>(fetchFn: typeof fetch, provider: string, url: string, token: string): Promise<{ body: T; res: Response }> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The underlying error can echo request details, so it is dropped.
    throw new ProviderError(provider, null, `Could not reach ${provider}`);
  }
  if (!res.ok) throw new ProviderError(provider, res.status, `${provider} returned HTTP ${res.status}`);
  try {
    return { body: (await res.json()) as T, res };
  } catch {
    throw new ProviderError(provider, res.status, `${provider} returned a response that is not JSON`);
  }
}

/** Fetches `firstUrl` and every page after it; `next` returns the following page's URL or null. */
export async function fetchPages<T>(
  fetchFn: typeof fetch,
  provider: string,
  firstUrl: string,
  token: string,
  next: (body: T) => string | null
): Promise<T[]> {
  const pages: T[] = [];
  let url: string | null = firstUrl;
  while (url) {
    const body: T = await fetchJson<T>(fetchFn, provider, url, token);
    pages.push(body);
    url = next(body);
    if (pages.length > 1000) throw new ProviderError(provider, null, `${provider} returned more than 1000 pages`);
  }
  return pages;
}

/**
 * The `rel="next"` URL of a `Link` header, or null. Sentry always sends a next link and marks the
 * last page with `results="false"`, so that part counts as no next page.
 */
function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(/,(?=\s*<)/)) {
    const url = /<([^>]*)>/.exec(part)?.[1];
    if (url && /;\s*rel="next"/.test(part) && !/;\s*results="false"/.test(part)) return url;
  }
  return null;
}

/**
 * Fetches `firstUrl` and up to `maxPages - 1` pages its `Link` headers point to, as GitHub and
 * Sentry paginate. `more` is true when a further page exists. A next link on another origin is
 * refused, so the token is only ever sent to the first URL's host.
 */
export async function fetchLinkPagesUpTo<T>(
  fetchFn: typeof fetch, provider: string, firstUrl: string, token: string, maxPages: number
): Promise<{ pages: T[]; more: boolean }> {
  const origin = new URL(firstUrl).origin;
  const pages: T[] = [];
  let url: string | null = firstUrl;
  while (url) {
    if (pages.length >= maxPages) return { pages, more: true };
    if (new URL(url, firstUrl).origin !== origin) throw new ProviderError(provider, null, `${provider} pointed its next page at another host`);
    const { body, res }: { body: T; res: Response } = await request<T>(fetchFn, provider, url, token);
    pages.push(body);
    url = nextLink(res.headers.get('link'));
  }
  return { pages, more: false };
}

/** Every page, as `fetchLinkPagesUpTo`; more than `maxPages` is an error. */
export async function fetchLinkPages<T>(fetchFn: typeof fetch, provider: string, firstUrl: string, token: string, maxPages = 50): Promise<T[]> {
  const { pages, more } = await fetchLinkPagesUpTo<T>(fetchFn, provider, firstUrl, token, maxPages);
  if (more) throw new ProviderError(provider, null, `${provider} returned more than ${maxPages} pages`);
  return pages;
}
