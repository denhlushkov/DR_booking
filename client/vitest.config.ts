import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['tests/**/*.test.{ts,tsx}'],
      // Утиліти тестуються в Node; компонентні тести вмикають jsdom коментарем `@vitest-environment jsdom`.
      environment: 'node',
      setupFiles: ['tests/setup.ts'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/main.tsx', 'src/types/**'],
        reporter: ['text-summary', 'text', 'json-summary', 'html'],
        reportsDirectory: 'coverage',
        thresholds: { lines: 85, functions: 85, branches: 75, statements: 85 },
      },
    },
  }),
);
