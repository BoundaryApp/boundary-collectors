import { expect, it } from 'vitest';
import { requestJson } from '../index.ts';
import { FakeResponse, fakeVendor } from '../testing.ts';

const SECRET = 'made-up-key-123';
const read = (answer: () => unknown) =>
  requestJson(fakeVendor(answer).fetch, 'Acme', { url: 'https://api.example.com/v1/private-path', headers: { 'X-API-KEY': SECRET } });

it('sends a GET, or a POST with a JSON body', async () => {
  const vendor = fakeVendor(() => ({ ok: true }));
  await requestJson(vendor.fetch, 'Acme', { url: 'https://api.example.com/a', headers: { 'X-API-KEY': SECRET } });
  await requestJson(vendor.fetch, 'Acme', { url: 'https://api.example.com/b', headers: {}, body: { q: 1 } });
  expect(vendor.requests.map((r) => [r.method, r.body])).toEqual([['GET', undefined], ['POST', { q: 1 }]]);
  expect(vendor.requests[0].headers.get('x-api-key')).toBe(SECRET);
});

it('names only the vendor and status in an error', async () => {
  const cases: [() => unknown, string][] = [
    [() => new FakeResponse(401, `bad key ${SECRET}`), 'Acme refused the key (HTTP 401).'],
    [() => new FakeResponse(503, 'private body'), 'Acme returned HTTP 503.'],
    [() => new FakeResponse(302), 'Acme returned HTTP 302.'],
    [() => new FakeResponse(200, '<html>private body'), 'Acme returned an answer that could not be read as JSON.'],
    [() => { throw new Error(`failed with ${SECRET}`); }, 'Could not reach Acme.'],
  ];
  for (const [answer, message] of cases) await expect(read(answer)).rejects.toThrow(expect.objectContaining({ message }));
});

it('does not follow redirects', async () => {
  let redirect: string | undefined;
  const fetchFn = (async (_url: string, init: RequestInit) => ((redirect = init.redirect), new Response('{}'))) as unknown as typeof fetch;
  await requestJson(fetchFn, 'Acme', { url: 'https://api.example.com/', headers: {} });
  expect(redirect).toBe('manual');
});
