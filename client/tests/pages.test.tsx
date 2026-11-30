// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { tokenStorage } from '../src/api/http';
import { AuthProvider } from '../src/context/AuthContext';
import { LoginPage } from '../src/pages/LoginPage';
import { MyBookingsPage } from '../src/pages/MyBookingsPage';
import { mockFetch, requestBody } from './helpers';

const employee = {
  id: 'u1',
  fullName: 'Тестовий Співробітник',
  email: 'employee@company.com',
  role: 'EMPLOYEE',
  department: 'Розробка',
  position: 'Software Engineer',
};

function renderAt(path: string, element: React.ReactNode) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<p>Головна сторінка</p>} />
          <Route path="/bookings" element={element} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe('LoginPage (FR-01)', () => {
  beforeEach(() => tokenStorage.clear());

  it('валідує поля перед відправкою', async () => {
    const fetchMock = mockFetch([]);
    renderAt('/login', null);
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Вкажіть електронну пошту')).toBeInTheDocument();
    expect(screen.getByText('Вкажіть пароль')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Електронна пошта'), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Некоректна адреса')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    // Доступність (D-04): назва поля не змішується з текстом помилки, помилка пов'язана з полем.
    const email = screen.getByRole('textbox', { name: 'Електронна пошта' });
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Некоректна адреса');
  });

  it('показує помилку сервера і не розкриває деталей', async () => {
    mockFetch([{ method: 'POST', path: '/auth/login', status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Невірна електронна пошта або пароль' } } }]);
    renderAt('/login', null);
    await userEvent.type(screen.getByLabelText('Електронна пошта'), 'employee@company.com');
    await userEvent.type(screen.getByLabelText('Пароль'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Невірна електронна пошта або пароль')).toBeInTheDocument();
    expect(tokenStorage.get()).toBeNull();
  });

  it('зберігає токен і переходить на головну після успішного входу', async () => {
    const fetchMock = mockFetch([{ method: 'POST', path: '/auth/login', body: { token: 'jwt-1', user: employee } }]);
    renderAt('/login', null);
    await userEvent.type(screen.getByLabelText('Електронна пошта'), 'employee@company.com');
    await userEvent.type(screen.getByLabelText('Пароль'), 'Employee12345');
    await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByText('Головна сторінка')).toBeInTheDocument();
    expect(tokenStorage.get()).toBe('jwt-1');
    expect(requestBody(fetchMock, 'POST', '/auth/login')).toEqual({ email: 'employee@company.com', password: 'Employee12345' });
  });
});

describe('MyBookingsPage (FR-02, FR-05)', () => {
  const future = (time: string) => new Date(`2030-01-07T${time}`).toISOString();
  const bookings = [
    { id: 'b1', userId: 'u1', resourceId: 'r1', startTime: future('10:00'), endTime: future('11:00'), status: 'CONFIRMED', createdAt: future('08:00') },
    { id: 'b2', userId: 'u1', resourceId: 'r1', startTime: '2026-01-05T08:00:00Z', endTime: '2026-01-05T09:00:00Z', status: 'COMPLETED', createdAt: '2026-01-01T08:00:00Z' },
  ];

  beforeEach(() => tokenStorage.set('jwt-1'));

  const routes = () => [
    { path: '/users/me', body: employee },
    { path: '/bookings/me', body: bookings },
    { path: '/resources', body: [{ id: 'r1', name: 'Стіл A-101', type: 'DESK', floor: 1, status: 'AVAILABLE', attributes: {} }] },
    { method: 'POST', path: '/bookings/b1/cancel', body: { ...bookings[0], status: 'CANCELLED' } },
    { method: 'PATCH', path: '/bookings/b1', body: bookings[0] },
  ];

  it('показує профіль, активні бронювання та історію окремими вкладками', async () => {
    mockFetch(routes());
    renderAt('/bookings', <MyBookingsPage />);
    expect(await screen.findByRole('heading', { name: employee.fullName })).toBeInTheDocument();
    expect(await screen.findByText('Стіл A-101')).toBeInTheDocument();
    expect(screen.getAllByTestId('booking-item')).toHaveLength(1);
    await userEvent.click(screen.getByRole('tab', { name: 'Завершені та скасовані' }));
    expect(await screen.findByText('Завершене')).toBeInTheDocument();
  });

  it('скасовує бронювання та переносить його на інший час', async () => {
    const fetchMock = mockFetch(routes());
    renderAt('/bookings', <MyBookingsPage />);
    await screen.findByText('Стіл A-101');

    await userEvent.click(screen.getByRole('button', { name: 'Змінити час' }));
    fireEvent.change(screen.getByLabelText('Новий початок'), { target: { value: '14:00' } });
    fireEvent.change(screen.getByLabelText('Нове завершення'), { target: { value: '15:30' } });
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(requestBody(fetchMock, 'PATCH', '/bookings/b1')).toEqual({ startTime: future('14:00'), endTime: future('15:30') }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Скасувати' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/bookings/b1/cancel') && init?.method === 'POST')).toBe(true),
    );
  });

  it('не надсилає некоректний інтервал (валідація до запиту)', async () => {
    const fetchMock = mockFetch(routes());
    renderAt('/bookings', <MyBookingsPage />);
    await screen.findByText('Стіл A-101');
    await userEvent.click(screen.getByRole('button', { name: 'Змінити час' }));
    // Поле часу має step=30 хв, тож слот < 30 хв відсікає вже браузер; тут — кінець раніше за початок.
    fireEvent.change(screen.getByLabelText('Новий початок'), { target: { value: '11:00' } });
    fireEvent.change(screen.getByLabelText('Нове завершення'), { target: { value: '10:30' } });
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Час завершення має бути пізнішим за час початку')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
