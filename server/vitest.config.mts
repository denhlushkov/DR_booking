import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Точка входу лише читає конфігурацію і запускає HTTP-сервер — перевіряється системними тестами.
      // Без TEST_DATABASE_URL тести PostgreSQL пропускаються, тож цей код не враховується в покритті
      // (у CI база є, і він рахується).
      exclude: ['src/server.ts', ...(process.env.TEST_DATABASE_URL ? [] : ['src/infrastructure/postgres/**'])],
      reporter: ['text-summary', 'text', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // Мінімальні пороги: CI падає, якщо покриття знизиться.
      thresholds: { lines: 90, functions: 85, branches: 80, statements: 90 },
    },
  },
});
