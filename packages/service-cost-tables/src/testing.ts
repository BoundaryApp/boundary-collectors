/** One request a fake vendor received. */
export interface FakeRequest {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

/** A status other than 200, or an answer that isn't JSON. */
export class FakeResponse {
  readonly status: number;
  readonly text: string;
  constructor(status: number, text = '') {
    this.status = status;
    this.text = text;
  }
}

/**
 * A fake `fetch` for tests. `answer` returns the JSON body, or a `FakeResponse`, or throws to stand
 * for a network failure. `requests` records every request, so a test can check a source makes no
 * other call.
 */
export function fakeVendor(answer: (request: FakeRequest) => unknown): { fetch: typeof fetch; requests: FakeRequest[] } {
  const requests: FakeRequest[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit) => {
    const request: FakeRequest = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    const body = answer(request);
    return body instanceof FakeResponse ? new Response(body.text, { status: body.status }) : new Response(JSON.stringify(body));
  };
  return { fetch: fn as typeof fetch, requests };
}
