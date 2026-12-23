import { defineConfig } from '@playwright/test';

const databaseUrl = process.env.E2E_DATABASE_URL ?? 'postgres://slotwise:slotwise@localhost:5432/slotwise';

/** Runs the built app against a freshly seeded demo database. See scripts/e2e-server.ts. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    timezoneId: 'America/Chicago',
    locale: 'en-US',
    trace: 'retain-on-failure',
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--disable-gpu', '--headless=new'] }
      : {},
  },
  webServer: {
    command: 'tsx scripts/e2e-server.ts',
    url: 'http://localhost:4173/healthz',
    reuseExistingServer: false,
    env: { DATABASE_URL: databaseUrl, PORT: '4173' },
  },
});
