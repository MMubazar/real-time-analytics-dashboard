import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/**/*.test.ts'],
    // Integration tests share one MongoDB test database and drop it on setup, so
    // running files in parallel would have them delete each other's fixtures.
    // Unit tests are pure and unaffected by this.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/domain/**', 'src/application/**'],
      // Infrastructure and presentation are covered by the integration tests
      // against a real database; unit-coverage thresholds there would only
      // encourage mocking Mongoose, which tests nothing worth testing.
      exclude: ['src/infrastructure/**', 'src/presentation/**', 'src/scripts/**'],
      thresholds: { lines: 70, functions: 70, branches: 65, statements: 70 },
    },
  },
});
