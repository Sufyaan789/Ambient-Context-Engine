import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '~': rootDir,
      '@': rootDir,
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/extension/**/*.test.ts'],
    setupFiles: ['tests/extension/setup.ts'],
    restoreMocks: true,
    clearMocks: true,
  },
});