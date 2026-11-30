// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ApiError, request, tokenStorage, UNAUTHORIZED_EVENT } from '../src/api/http';
import { mockFetch } from './helpers';

describe('HTTP-клієнт API', () => {
  it('додає JWT і будує query-рядок, пропускаючи порожні значення', async () => {
    tokenStorage.set('token-123');
    const fetchMock = mockFetch([{ path: '/resources', body: [] }]);

    await request('/resources', { query: { type: 'DESK', zone: '', floor: undefined, equipment: ['monitor', 'tv'] } });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('/api/v1/resources?type=DESK&equipment=monitor%2Ctv');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer token-123');
    tokenStorage.clear();
  });

  it('перетворює помилку API на ApiError з кодом і повідомленням', async () => {
    mockFetch([{ method: 'POST', path: '/bookings', status: 409, body: { error: { code: 'CONFLICT', message: 'Обраний час уже зайнятий' } } }]);
    const error = await request('/bookings', { method: 'POST', body: '{}' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'CONFLICT', message: 'Обраний час уже зайнятий' });
  });

  it('при 401 з токеном очищає сесію і повідомляє застосунок', async () => {
    tokenStorage.set('expired');
    mockFetch([{ path: '/users/me', status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Недійсний токен' } } }]);
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);

    await expect(request('/users/me')).rejects.toMatchObject({ status: 401 });
    expect(tokenStorage.get()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener(UNAUTHORIZED_EVENT, listener);
  });

  it('при 429 від Nginx показує зрозуміле повідомлення (дефект D-03)', async () => {
    mockFetch([{ method: 'POST', path: '/auth/login', status: 429, text: '<html><body>429 Too Many Requests</body></html>' }]);
    const error = await request('/auth/login', { method: 'POST', body: '{}' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect((error as Error).message).toMatch(/Забагато спроб/);
  });

  it('повертає текст для не-JSON відповідей (CSV)', async () => {
    mockFetch([{ path: '/analytics/utilization.csv', text: 'a,b\r\n1,2', contentType: 'text/csv' }]);
    await expect(request<string>('/analytics/utilization.csv')).resolves.toBe('a,b\r\n1,2');
  });
});
