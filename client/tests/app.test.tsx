// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { tokenStorage } from '../src/api/http';
import { AuthProvider } from '../src/context/AuthContext';
import { AdminPage } from '../src/pages/AdminPage';
import { ResourcesPage } from '../src/pages/ResourcesPage';
import { mockFetch, requestBody } from './helpers';

const admin = { id: 'a1', fullName: 'Адміністратор Офісу', email: 'admin@company.com', role: 'ADMIN', department: 'Адміністрація', position: 'Офіс-менеджер' };
const resources = [
  { id: 'r1', name: 'Переговорна «Київ»', type: 'MEETING_ROOM', floor: 1, status: 'AVAILABLE', attributes: { capacity: 8 } },
  { id: 'r2', name: 'Стіл A-101', type: 'DESK', floor: 1, status: 'AVAILABLE', attributes: { equipment: ['monitor'] } },
];

const inApp = (ui: React.ReactNode) =>
  render(
    <AuthProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </AuthProvider>,
  );

describe('Маршрутизація і доступ (App, ProtectedRoute, Layout)', () => {
  beforeEach(() => {
    tokenStorage.clear();
    window.history.pushState({}, '', '/bookings');
  });

  it('неавтентифікованого користувача перенаправляє на вхід', async () => {
    mockFetch([]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Вхід до DR Booking' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  });

  it('адміністратор бачить розділ адміністрування; вихід завершує сесію', async () => {
    tokenStorage.set('jwt-admin');
    mockFetch([
      { path: '/users/me', body: admin },
      { path: '/bookings/me', body: [] },
      { path: '/resources', body: resources },
      { path: '/notifications/me', body: { items: [], unreadCount: 0 } },
    ]);
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Адміністрування' })).toBeInTheDocument();
    expect(await screen.findByText('Активних бронювань немає.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Вийти' }));
    expect(await screen.findByRole('heading', { name: 'Вхід до DR Booking' })).toBeInTheDocument();
    expect(tokenStorage.get()).toBeNull();
  });

  it('співробітника не пускає в адмін-панель', async () => {
    tokenStorage.set('jwt-employee');
    window.history.pushState({}, '', '/admin');
    mockFetch([
      { path: '/users/me', body: { ...admin, role: 'EMPLOYEE' } },
      { path: '/resources', body: resources },
      { path: '/notifications/me', body: { items: [], unreadCount: 0 } },
    ]);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Пошук вільних місць' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Адміністрування' })).not.toBeInTheDocument();
  });
});

describe('ResourcesPage (FR-03, FR-09, FR-12)', () => {
  beforeEach(() => tokenStorage.set('jwt-1'));

  it('передає фільтри в API і бронює знайдений ресурс', async () => {
    const fetchMock = mockFetch([
      { path: '/users/me', body: admin },
      { path: '/resources', body: resources },
      { method: 'POST', path: '/bookings', status: 201, body: { id: 'b1', startTime: '2030-01-07T08:00:00.000Z', endTime: '2030-01-07T09:00:00.000Z' } },
    ]);
    inApp(<ResourcesPage />);
    await screen.findByText('Стіл A-101');

    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2030-01-07' } });
    fireEvent.change(screen.getByLabelText('Початок'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Завершення'), { target: { value: '11:00' } });
    await userEvent.selectOptions(screen.getByLabelText('Тип ресурсу'), 'MEETING_ROOM');
    await userEvent.type(screen.getByLabelText('Кількість учасників'), '6');
    await userEvent.type(screen.getByLabelText('Обладнання (через кому)'), 'tv, whiteboard');
    await userEvent.click(screen.getByRole('button', { name: 'Знайти вільні' }));

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
      expect(urls.some((u) => u.includes('type=MEETING_ROOM') && u.includes('participants=6') && u.includes('equipment=tv,whiteboard'))).toBe(true);
    });

    const card = screen.getByText('Переговорна «Київ»').closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: 'Забронювати' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Заброньовано: Переговорна «Київ»');
    expect(requestBody(fetchMock, 'POST', '/bookings')).toEqual({
      resourceId: 'r1',
      startTime: new Date('2030-01-07T10:00').toISOString(),
      endTime: new Date('2030-01-07T11:00').toISOString(),
    });
  });

  it('не шукає з некоректним інтервалом', async () => {
    mockFetch([{ path: '/users/me', body: admin }, { path: '/resources', body: resources }]);
    inApp(<ResourcesPage />);
    await screen.findByText('Стіл A-101');
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2030-01-07' } });
    fireEvent.change(screen.getByLabelText('Початок'), { target: { value: '12:00' } });
    fireEvent.change(screen.getByLabelText('Завершення'), { target: { value: '11:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Знайти вільні' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Час завершення має бути пізнішим за час початку');
  });

  it('відкриває календар ресурсу', async () => {
    mockFetch([
      { path: '/users/me', body: admin },
      { path: '/resources/r2/schedule', body: [] },
      { path: '/resources', body: resources },
    ]);
    inApp(<ResourcesPage />);
    const card = (await screen.findByText('Стіл A-101')).closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: 'Календар' }));
    expect(await screen.findByRole('dialog', { name: 'Стіл A-101' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('AdminPage (FR-06, FR-07, FR-13)', () => {
  beforeEach(() => tokenStorage.set('jwt-admin'));

  const routes = () => [
    { path: '/users/me', body: admin },
    { path: '/resources', body: resources },
    { path: '/users', body: [admin] },
    { method: 'PATCH', path: '/resources/r1/status', body: { resource: { ...resources[0], status: 'MAINTENANCE' }, cancelledBookings: 2 } },
    { method: 'POST', path: '/users', status: 201, body: { ...admin, id: 'u9', email: 'new@company.com', role: 'EMPLOYEE' } },
    { method: 'POST', path: '/resources', status: 201, body: { ...resources[1], id: 'r9', name: 'Стіл C-301' } },
    { path: '/analytics/utilization.csv', text: 'resource_id,utilization_percent', contentType: 'text/csv' },
  ];

  it('зміна статусу повідомляє, скільки бронювань скасовано', async () => {
    const fetchMock = mockFetch(routes());
    inApp(<AdminPage />);
    await userEvent.selectOptions(await screen.findByLabelText('Статус Переговорна «Київ»'), 'MAINTENANCE');
    expect(await screen.findByRole('status')).toHaveTextContent('Скасовано бронювань: 2, власників сповіщено');
    expect(requestBody(fetchMock, 'PATCH', '/resources/r1/status')).toEqual({ status: 'MAINTENANCE' });
  });

  it('створює користувача і ресурс', async () => {
    const fetchMock = mockFetch(routes());
    inApp(<AdminPage />);
    await screen.findByText('Користувачі (1)');

    await userEvent.type(screen.getByPlaceholderText('ПІБ'), 'Нова Людина');
    await userEvent.type(screen.getByPlaceholderText('Корпоративна пошта'), 'new@company.com');
    await userEvent.type(screen.getByPlaceholderText(/Початковий пароль/), 'Welcome12345');
    await userEvent.type(screen.getByPlaceholderText('Відділ'), 'QA');
    await userEvent.type(screen.getByPlaceholderText('Посада'), 'Tester');
    await userEvent.click(screen.getByRole('button', { name: 'Створити' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Обліковий запис new@company.com створено');
    expect(requestBody(fetchMock, 'POST', '/users')).toMatchObject({ email: 'new@company.com', role: 'EMPLOYEE' });

    await userEvent.type(screen.getByPlaceholderText('Назва'), 'Стіл C-301');
    await userEvent.type(screen.getByPlaceholderText('Обладнання через кому'), 'monitor, dock');
    await userEvent.click(screen.getByRole('button', { name: 'Додати' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Ресурс «Стіл C-301» додано');
    expect(requestBody(fetchMock, 'POST', '/resources')).toMatchObject({
      name: 'Стіл C-301',
      type: 'DESK',
      attributes: { equipment: ['monitor', 'dock'] },
    });
  });

  it('не надсилає форму користувача з коротким паролем', async () => {
    const fetchMock = mockFetch(routes());
    inApp(<AdminPage />);
    await screen.findByText('Користувачі (1)');
    await userEvent.type(screen.getByPlaceholderText(/Початковий пароль/), '123');
    await userEvent.click(screen.getByRole('button', { name: 'Створити' }));
    expect(await screen.findByText(/пароль — щонайменше 8 символів/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/users') && init?.method === 'POST')).toBe(false);
  });

  it('завантажує CSV-звіт як файл', async () => {
    const createObjectURL = vi.fn(() => 'blob:report');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    mockFetch(routes());
    inApp(<AdminPage />);
    await screen.findByText('Користувачі (1)');
    await userEvent.click(screen.getByRole('button', { name: 'Завантажити CSV' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  });
});
