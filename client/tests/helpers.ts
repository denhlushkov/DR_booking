import { vi } from 'vitest';

export interface MockRoute {
  method?: string;
  /** Підрядок шляху, напр. '/bookings' або '/resources/r1/schedule'. */
  path: string;
  status?: number;
  body?: unknown;
  /** Сирий текст відповіді (напр. HTML-сторінка Nginx). */
  text?: string;
  contentType?: string;
}

/**
 * Підміняє global fetch: віддає відповіді за маршрутами (перший збіг методу й шляху).
 * Повертає mock, щоб перевіряти, які запити зробив компонент.
 */
export function mockFetch(routes: MockRoute[]) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const route = routes.find((r) => (r.method ?? 'GET') === method && url.includes(r.path));
    if (!route) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: `no mock for ${method} ${url}` } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    const isText = route.text !== undefined;
    return new Response(isText ? route.text : JSON.stringify(route.body ?? {}), {
      status: route.status ?? 200,
      headers: { 'Content-Type': route.contentType ?? (isText ? 'text/html' : 'application/json') },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Тіло JSON-запиту, зробленого компонентом. */
export function requestBody(fetchMock: ReturnType<typeof mockFetch>, method: string, path: string): unknown {
  const call = fetchMock.mock.calls.find(([url, init]) => String(url).includes(path) && (init?.method ?? 'GET') === method);
  return call?.[1]?.body ? JSON.parse(String(call[1].body)) : undefined;
}
