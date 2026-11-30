// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NotificationBell } from '../src/components/NotificationBell';
import { ResourceCalendar } from '../src/components/ResourceCalendar';
import { ResourceCard } from '../src/components/ResourceCard';
import type { Resource } from '../src/types';
import { mockFetch, requestBody } from './helpers';

const room: Resource = {
  id: 'r1',
  name: 'Переговорна «Київ»',
  type: 'MEETING_ROOM',
  floor: 1,
  status: 'AVAILABLE',
  attributes: { zone: 'Open Space A', capacity: 8, equipment: ['tv', 'whiteboard'] },
};

describe('ResourceCard (FR-08)', () => {
  it('показує тип, поверх, зону, місткість, обладнання та статус', () => {
    render(<ResourceCard resource={room} onBook={vi.fn()} onOpenCalendar={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Переговорна «Київ»' })).toBeInTheDocument();
    expect(screen.getByText(/Переговорна кімната · поверх 1 · Open Space A/)).toBeInTheDocument();
    expect(screen.getByText('8 осіб')).toBeInTheDocument();
    expect(screen.getByText('tv, whiteboard')).toBeInTheDocument();
    expect(screen.getByText('Вільний')).toBeInTheDocument();
  });

  it('передає ресурс у колбеки бронювання та календаря', async () => {
    const onBook = vi.fn();
    const onOpenCalendar = vi.fn();
    render(<ResourceCard resource={room} onBook={onBook} onOpenCalendar={onOpenCalendar} />);
    await userEvent.click(screen.getByRole('button', { name: 'Забронювати' }));
    await userEvent.click(screen.getByRole('button', { name: 'Календар' }));
    expect(onBook).toHaveBeenCalledWith(room);
    expect(onOpenCalendar).toHaveBeenCalledWith(room);
  });

  it('ресурс на обслуговуванні не можна забронювати', () => {
    render(<ResourceCard resource={{ ...room, status: 'MAINTENANCE' }} onBook={vi.fn()} onOpenCalendar={vi.fn()} />);
    expect(screen.getByText('На обслуговуванні')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Забронювати' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Календар' })).toBeDisabled();
  });
});

describe('ResourceCalendar (FR-10, FR-03, FR-04)', () => {
  const date = '2030-01-07'; // майбутній понеділок
  const local = (time: string) => new Date(`${date}T${time}`).toISOString();
  const busy = [{ bookingId: 'b0', startTime: local('10:00'), endTime: local('11:00') }];

  it('позначає зайняті слоти і бронює вільний одним кліком', async () => {
    const fetchMock = mockFetch([
      { path: '/resources/r1/schedule', body: busy },
      { method: 'POST', path: '/bookings', status: 201, body: { id: 'b1', startTime: local('12:00'), endTime: local('13:00') } },
    ]);
    const onBooked = vi.fn();
    render(<ResourceCalendar resource={room} date={date} onClose={vi.fn()} onBooked={onBooked} />);

    const dialog = await screen.findByRole('dialog', { name: room.name });
    expect(await within(dialog).findByRole('button', { name: '10:00–11:00 зайнято' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '09:30–10:30 зайнято' })).toBeDisabled();
    expect(within(dialog).getByText(/Зайнято: 10:00–11:00/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: '12:00–13:00 вільно' }));
    await waitFor(() => expect(onBooked).toHaveBeenCalledWith(expect.objectContaining({ id: 'b1' })));
    expect(requestBody(fetchMock, 'POST', '/bookings')).toEqual({
      resourceId: 'r1',
      startTime: local('12:00'),
      endTime: local('13:00'),
    });
  });

  it('при конфлікті (409) показує повідомлення та оновлює сітку', async () => {
    const fetchMock = mockFetch([
      { path: '/resources/r1/schedule', body: busy },
      { method: 'POST', path: '/bookings', status: 409, body: { error: { code: 'CONFLICT', message: 'Обраний час уже зайнятий' } } },
    ]);
    const onBooked = vi.fn();
    render(<ResourceCalendar resource={room} date={date} onClose={vi.fn()} onBooked={onBooked} />);

    await userEvent.click(await screen.findByRole('button', { name: '14:00–15:00 вільно' }));
    expect(await screen.findByText('Обраний час уже зайнятий')).toBeInTheDocument();
    expect(onBooked).not.toHaveBeenCalled();
    const scheduleCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/schedule'));
    expect(scheduleCalls).toHaveLength(2);
  });

  it('тривалість змінює сітку; Escape закриває діалог', async () => {
    mockFetch([{ path: '/resources/r1/schedule', body: [] }]);
    const onClose = vi.fn();
    render(<ResourceCalendar resource={room} date={date} onClose={onClose} onBooked={vi.fn()} />);
    await screen.findByRole('button', { name: '08:00–09:00 вільно' });

    await userEvent.selectOptions(screen.getByLabelText('Тривалість'), '120');
    expect(screen.getByRole('button', { name: '08:00–10:00 вільно' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^19:00/ })).not.toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('NotificationBell (FR-11)', () => {
  it('показує кількість непрочитаних, список і позначає всі прочитаними', async () => {
    const inbox = {
      path: '/notifications/me',
      body: {
        unreadCount: 2,
        items: [
          { id: 'n2', type: 'BOOKING_REMINDER', title: 'Нагадування: бронювання скоро почнеться', message: '«Стіл A-101», 01.12.2026, 10:00–11:00', bookingId: 'b1', createdAt: '2026-12-01T07:30:00Z', readAt: null },
          { id: 'n1', type: 'BOOKING_CREATED', title: 'Бронювання підтверджено', message: '«Стіл A-101», 01.12.2026, 10:00–11:00', bookingId: 'b1', createdAt: '2026-11-30T12:00:00Z', readAt: null },
        ],
      } as { unreadCount: number; items: unknown[] },
    };
    const fetchMock = mockFetch([inbox, { method: 'POST', path: '/notifications/read-all', body: { updated: 2 } }]);
    render(<NotificationBell />);

    expect(await screen.findByTestId('unread-count')).toHaveTextContent('2');
    await userEvent.click(screen.getByRole('button', { name: /Сповіщення, непрочитаних: 2/ }));
    const panel = screen.getByRole('dialog', { name: 'Сповіщення' });
    expect(within(panel).getByText('Нагадування: бронювання скоро почнеться')).toBeInTheDocument();
    expect(within(panel).getAllByText('«Стіл A-101», 01.12.2026, 10:00–11:00')).toHaveLength(2);

    inbox.body = { unreadCount: 0, items: [] };
    await userEvent.click(within(panel).getByRole('button', { name: 'Позначити всі прочитаними' }));
    await waitFor(() => expect(screen.queryByTestId('unread-count')).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/read-all') && init?.method === 'POST')).toBe(true);
  });
});
