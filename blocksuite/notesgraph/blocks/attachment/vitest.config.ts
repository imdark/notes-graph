import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: {
    target: 'es2018',
  },
  test: {
    globalSetup: fileURLToPath(
      new URL('../../../../scripts/vitest-global.js', import.meta.url)
    ),
    include: ['src/__tests__/**/*.unit.spec.ts'],
    testTimeout: 1000,
    coverage: {
      provider: 'istanbul',
      reporter: ['lcov'],
      reportsDirectory: '../../../.coverage/notesgraph-block-attachment',
    },
    environment: 'happy-dom',
  },
});
