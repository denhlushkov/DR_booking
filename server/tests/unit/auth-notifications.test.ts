import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { NotificationType, Role } from '../../src/domain/enums';
import { Notification } from '../../src/domain/notification';
import { User } from '../../src/domain/user';
import {
  InMemoryNotificationRepository,
  InMemoryUserRepository,
} from '../../src/infrastructure/memory/in-memory.repositories';
import { AuthService } from '../../src/modules/auth/auth.service';
import { BcryptPasswordHasher } from '../../src/modules/auth/password-hasher';
import { JwtTokenService } from '../../src/modules/auth/token.service';
import { NotificationInboxService } from '../../src/modules/notifications/notification-inbox.service';
import {
  type BookingNotification,
  CompositeNotificationService,
  InAppNotificationService,
  notifySafely,
} from '../../src/modules/notifications/notification.service';
import { NotFoundError, UnauthorizedError } from '../../src/shared/errors';
import { at, FixedClock } from '../helpers/fakes';

describe('JwtTokenService (FR-01, NFR-04)', () => {
  const tokens = new JwtTokenService('secret', 60);

  it('підписує і перевіряє токен', () => {
    const token = tokens.sign({ sub: 'u1', role: Role.ADMIN });
    expect(tokens.verify(token)).toEqual({ sub: 'u1', role: Role.ADMIN });
  });

  it('відхиляє чужий підпис, прострочений токен і невідому роль', () => {
    const foreign = new JwtTokenService('other-secret', 60).sign({ sub: 'u1', role: Role.ADMIN });
    const expired = jwt.sign({ role: Role.EMPLOYEE }, 'secret', { subject: 'u1', expiresIn: -10 });
    const badRole = jwt.sign({ role: 'ROOT' }, 'secret', { subject: 'u1', expiresIn: 60 });
    const noneAlg = jwt.sign({ role: Role.ADMIN, sub: 'u1' }, '', { algorithm: 'none' });
    for (const token of [foreign, expired, badRole, noneAlg, 'garbage']) {
      expect(() => tokens.verify(token)).toThrow(UnauthorizedError);
    }
  });
});

describe('AuthService (FR-01)', () => {
  it('однакова помилка для невідомого email і невірного пароля', async () => {
    const users = new InMemoryUserRepository();
    const hasher = new BcryptPasswordHasher(4);
    await users.insert(
      new User({
        id: 'u1',
        fullName: 'Test',
        email: 'Test@Company.com',
        passwordHash: await hasher.hash('Correct123'),
        role: Role.EMPLOYEE,
        department: 'QA',
        position: 'QA',
      }),
    );
    const auth = new AuthService(users, hasher, new JwtTokenService('s', 60));

    await expect(auth.login('test@company.com', 'Correct123')).resolves.toMatchObject({ user: { id: 'u1' } });
    const unknown = await auth.login('nobody@company.com', 'x').catch((e: Error) => e.message);
    const wrong = await auth.login('test@company.com', 'wrong').catch((e: Error) => e.message);
    expect(unknown).toBe(wrong);
  });
});

describe('Сповіщення (FR-11)', () => {
  const sample: BookingNotification = {
    type: NotificationType.BOOKING_REMINDER,
    userId: 'u1',
    bookingId: 'b1',
    resourceName: 'Стіл A-101',
    startTime: at('2026-07-01T07:00:00Z'),
    endTime: at('2026-07-01T08:30:00Z'),
  };

  it('формує повідомлення з датою й часом у поясі офісу (з літнім часом)', async () => {
    const repo = new InMemoryNotificationRepository();
    await new InAppNotificationService(repo, new FixedClock(at('2026-07-01T06:30:00Z')), 'Europe/Kyiv', () => 'n1').send(sample);
    const [n] = await repo.findByUser('u1');
    expect(n.title).toBe('Нагадування: бронювання скоро почнеться');
    expect(n.message).toBe('«Стіл A-101», 01.07.2026, 10:00–11:30');
  });

  it('збій одного каналу не зупиняє інші; notifySafely не пропускає помилку далі', async () => {
    const ok = { send: vi.fn(async () => undefined) };
    const failing = { send: vi.fn(async () => Promise.reject(new Error('smtp down'))) };
    const composite = new CompositeNotificationService([failing, ok]);

    await expect(composite.send(sample)).rejects.toBeInstanceOf(AggregateError);
    expect(ok.send).toHaveBeenCalledOnce();

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(notifySafely(composite, sample)).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
  });

  it('користувач не може прочитати чуже сповіщення', async () => {
    const repo = new InMemoryNotificationRepository();
    const inbox = new NotificationInboxService(repo, new FixedClock(at('2026-12-01T08:00:00Z')));
    await repo.insert(
      new Notification({ id: 'n1', userId: 'u1', type: NotificationType.BOOKING_CREATED, title: 't', message: 'm', bookingId: null, createdAt: at('2026-12-01T07:00:00Z'), readAt: null }),
    );

    await expect(inbox.markRead('n1', 'u2')).rejects.toThrow(NotFoundError);
    await expect(inbox.markRead('missing', 'u1')).rejects.toThrow(NotFoundError);
    const read = await inbox.markRead('n1', 'u1');
    expect(read.readAt).toEqual(at('2026-12-01T08:00:00Z'));
    await expect(inbox.list('u1', { unreadOnly: true })).resolves.toEqual({ items: [], unreadCount: 0 });
  });
});
