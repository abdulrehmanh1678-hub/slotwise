import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    coverage: { include: ['src/**'], exclude: ['src/server.ts', 'src/cli/owner.ts', 'src/cli/seed.ts'] },
  },
});
