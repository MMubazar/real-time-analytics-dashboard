import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      // Resolved to the built output because the workspace package is CommonJS and
      // Vitest would otherwise try to resolve it through Next's transpilePackages,
      // which does not apply outside a Next build.
      '@analytics/shared': resolve(__dirname, '../../packages/shared/dist/index.js'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.tsx', 'tests/**/*.test.ts'],
    css: false,
  },
});
