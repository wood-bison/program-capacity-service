import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    execArgv: ['--disable-warning=TimeoutNegativeWarning'],
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    setupFiles: ['./test/support/quiet-nest-logger.ts'],
    passWithNoTests: true,
  },
});
