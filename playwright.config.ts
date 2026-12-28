import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, locale: 'de-DE', timezoneId: 'Europe/Berlin' },
  projects: [
    { name: 'ipad-quer', use: { ...devices['iPad (gen 7) landscape'] } },
    { name: 'ipad-hoch', use: { ...devices['iPad (gen 7)'] } },
  ],
  webServer: {
    command: 'node --import tsx src/server/index.ts',
    url: `http://localhost:${PORT}/health`,
    reuseExistingServer: false,
    env: { PORT: String(PORT), DATABASE_PATH: './data/e2e.db', IMPORT_TOKEN: 'e2e-token', SEED_EXAMPLE: 'true' },
    timeout: 30_000,
  },
});
