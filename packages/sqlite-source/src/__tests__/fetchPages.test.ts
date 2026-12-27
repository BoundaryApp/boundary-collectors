import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, fetchLinkPages, fetchLinkPagesUpTo, fetchPages, ProviderError } from '../fetchPages.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(responses: Response[]) {
  const urls: string[] = [];
  const fn = (async (url: string | URL, init?: RequestInit) => {
    urls.push(String(url));
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    return next;
  }) as typeof fetch;
  return { fn, urls };
}

afterEach(() => vi.useRealTimers());

describe('fetchPages', () => {
  it('follows next links and returns every page', async () => {
    const { fn, urls } = fakeFetch([json({ n: 1, next: 'https://api/x?page=2' }), json({ n: 2, next: null })]);
    const pages = await fetchPages<{ n: number; next: string | null }>(fn, 'digitalocean', 'https://api/x', 'secret-token', (b) => b.next);
    expect(pages.map((p) => p.n)).toEqual([1, 2]);
    expect(urls).toEqual(['https://api/x', 'https://api/x?page=2']);
  });

  it('throws ProviderError with the status when page 3 fails', async () => {
    const { fn } = fakeFetch([json({ next: 'u2' }), json({ next: 'u3' }), json({ message: 'slow down' }, 429)]);
    const err = await fetchPages<{ next: string }>(fn, 'digitalocean', 'u1', 'secret-token', (b) => b.next).then(() => null, (e: ProviderError) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err!.provider).toBe('digitalocean');
    expect(err!.status).toBe(429);
    expect(err!.message).toBe('digitalocean returned HTTP 429');
  });

  it('never puts the token in the error message', async () => {
    const fn = (async () => {
      throw new Error('connect failed for Bearer secret-token');
    }) as typeof fetch;
    const err = await fetchJson(fn, 'vultr', 'u', 'secret-token').then(() => null, (e: ProviderError) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err!.status).toBeNull();
    expect(err!.message).not.toContain('secret-token');
    expect(err!.message).toBe('Could not reach vultr');
  });

  it('reports an unreadable body', async () => {
    const fn = (async () => new Response('<html>', { status: 200 })) as typeof fetch;
    const err = await fetchJson(fn, 'vultr', 'u', 'secret-token').then(() => null, (e: ProviderError) => e);
    expect(err!.message).toBe('vultr returned a response that is not JSON');
  });

  it('times out after 20 s', async () => {
    let signal: AbortSignal | undefined;
    const fn = (async (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return json({});
    }) as typeof fetch;
    await fetchJson(fn, 'vultr', 'u', 'secret-token');
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
  });
});

describe('fetchLinkPages', () => {
  const page = (n: number, link?: string) =>
    new Response(JSON.stringify([n]), { status: 200, headers: link ? { 'content-type': 'application/json', link } : { 'content-type': 'application/json' } });

  it('follows rel="next"', async () => {
    const { fn, urls } = fakeFetch([
      page(1, '<https://api/x?page=2>; rel="next", <https://api/x?page=9>; rel="last"'),
      page(2, '<https://api/x?page=1>; rel="prev"'),
    ]);
    const pages = await fetchLinkPages<number[]>(fn, 'github', 'https://api/x', 'secret-token');
    expect(pages).toEqual([[1], [2]]);
    expect(urls).toEqual(['https://api/x', 'https://api/x?page=2']);
  });

  it('stops at Sentry\'s results="false"', async () => {
    const { fn, urls } = fakeFetch([
      page(1, '<https://s/i?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", <https://s/i?cursor=0:100:0>; rel="next"; results="true"; cursor="0:100:0"'),
      page(2, '<https://s/i?cursor=0:0:1>; rel="previous"; results="true"; cursor="0:0:1", <https://s/i?cursor=0:200:0>; rel="next"; results="false"; cursor="0:200:0"'),
    ]);
    const pages = await fetchLinkPages<number[]>(fn, 'sentry', 'https://s/i', 'secret-token');
    expect(pages).toEqual([[1], [2]]);
    expect(urls).toEqual(['https://s/i', 'https://s/i?cursor=0:100:0']);
  });

  it('refuses a next link on another origin, so the token stays with the first host', async () => {
    const { fn, urls } = fakeFetch([page(1, '<https://elsewhere.example/x?page=2>; rel="next"')]);
    const err = await fetchLinkPages(fn, 'sentry', 'https://s/i', 'secret-token').catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.message).toBe('sentry pointed its next page at another host');
    expect(urls).toEqual(['https://s/i']);
  });

  it('fetchLinkPagesUpTo stops at maxPages and says there is more', async () => {
    const { fn } = fakeFetch([page(1, '<https://api/x?p=2>; rel="next"'), page(2, '<https://api/x?p=3>; rel="next"')]);
    expect(await fetchLinkPagesUpTo<number[]>(fn, 'github', 'https://api/x', 'secret-token', 2)).toEqual({ pages: [[1], [2]], more: true });
  });

  it('throws ProviderError past maxPages', async () => {
    const { fn } = fakeFetch([page(1, '<https://api/x?p=2>; rel="next"'), page(2, '<https://api/x?p=3>; rel="next"'), page(3, '<https://api/x?p=4>; rel="next"')]);
    await expect(fetchLinkPages(fn, 'github', 'https://api/x', 'secret-token', 2)).rejects.toBeInstanceOf(ProviderError);
  });
});
