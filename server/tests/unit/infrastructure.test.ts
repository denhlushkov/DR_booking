import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env';
import { startPeriodicJob } from '../../src/infrastructure/scheduler';
import { collectHealth } from '../../src/shared/health';

describe('Планувальник фонових задач', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('запускає задачу одразу й далі з інтервалом, без накладання запусків', async () => {
    vi.useFakeTimers();
    let running = 0;
    let maxParallel = 0;
    let calls = 0;
    const job = vi.fn(async () => {
      calls += 1;
      running += 1;
      maxParallel = Math.max(maxParallel, running);
      await new Promise((r) => setTimeout(r, 2500)); // довше за інтервал
      running -= 1;
    });

    const stop = startPeriodicJob('test', job, 1000);
    await vi.advanceTimersByTimeAsync(6000);
    stop();
    await vi.advanceTimersByTimeAsync(5000);

    expect(calls).toBeGreaterThanOrEqual(2);
    expect(maxParallel).toBe(1);
    const afterStop = calls;
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(afterStop);
  });

  it('помилка задачі логується і не зупиняє планувальник', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const stop = startPeriodicJob('failing', job, 1000);
    await vi.advanceTimersByTimeAsync(2100);
    stop();
    expect(errors).toHaveBeenCalledWith('[job:failing] помилка', expect.any(Error));
    expect(job.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Health-check (NFR-03)', () => {
  it('ok, коли всі залежності доступні', async () => {
    const report = await collectHealth([{ name: 'database', check: async () => undefined }]);
    expect(report).toMatchObject({ status: 'ok', checks: { database: 'up' } });
  });

  it('degraded при помилці або тайм-ауті перевірки', async () => {
    const report = await collectHealth(
      [
        { name: 'database', check: async () => Promise.reject(new Error('down')) },
        { name: 'slow', check: () => new Promise(() => undefined) },
      ],
      50,
    );
    expect(report).toMatchObject({ status: 'degraded', checks: { database: 'down', slow: 'down' } });
  });
});

describe('Конфігурація', () => {
  it('має безпечні значення за замовчуванням для розробки', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      dataStore: 'memory',
      port: 3000,
      seedDemoData: true,
      bookingRules: { minDurationMinutes: 30, cancellationCutoffMinutes: 15 },
      workSchedule: { timeZone: 'Europe/Kyiv', dayStartMinutes: 480, dayEndMinutes: 1200, workDays: [1, 2, 3, 4, 5] },
    });
  });

  it('вимагає DATABASE_URL для postgres і JWT_SECRET у production', () => {
    expect(() => loadConfig({ DATA_STORE: 'postgres' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
  });

  it('відхиляє некоректні числа й час', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/ціле число/);
    expect(() => loadConfig({ WORK_DAY_START: '8am' })).toThrow(/HH:MM/);
  });

  it('у тестовому оточенні фонові задачі вимкнені', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).backgroundJobs.enabled).toBe(false);
    expect(loadConfig({ BACKGROUND_JOBS: '1' }).backgroundJobs.enabled).toBe(true);
  });
});
