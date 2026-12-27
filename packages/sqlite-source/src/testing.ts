/**
 * A fake provider API for tests: routes keyed by path and query (`/v2/droplets?page=2`), each a
 * JSON body, a status with optional body and headers, or a function of the request that returns
 * either. Records the URLs it was asked for. Exported for this repository's tests.
 */
export type FakeRoute = unknown | { status: number; body?: unknown; headers?: Record<string, string> };
export type FakeHandler = (req: { headers: Headers }) => FakeRoute;

const isStatus = (route: unknown): route is { status: number; body?: unknown; headers?: Record<string, string> } =>
  !!route && typeof route === 'object' && 'status' in route && typeof (route as { status: unknown }).status === 'number';

export function fakeApi(routes: Record<string, FakeRoute | FakeHandler>): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = url.pathname + url.search;
    calls.push(key);
    let route = key in routes ? routes[key] : routes[url.pathname];
    if (typeof route === 'function') route = (route as FakeHandler)({ headers: new Headers(init?.headers) });
    if (route === undefined) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 });
    if (isStatus(route)) {
      const empty = route.status === 204 || route.status === 304;
      return new Response(empty ? null : JSON.stringify(route.body ?? {}), { status: route.status, headers: route.headers });
    }
    return new Response(JSON.stringify(route), { status: 200 });
  };
  return { fetch: fn as typeof fetch, calls };
}
