import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const LOGIN_PORT = 3105;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  // Die Projekte teilen sich Server, Datenbank und Fake-Dienste: nacheinander laufen lassen
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, locale: 'de-DE', timezoneId: 'Europe/Berlin' },
  projects: [
    { name: 'ipad-quer', testIgnore: /(login|mobil)\.spec/, use: { ...devices['iPad (gen 7) landscape'] } },
    { name: 'ipad-hoch', testIgnore: /(login|mobil)\.spec/, use: { ...devices['iPad (gen 7)'] } },
    // Handy: eigene Tests, die übrigen Abläufe sind auf das Wand-Tablet ausgelegt
    { name: 'handy', testMatch: /mobil\.spec/, use: { ...devices['iPhone 13'] } },
    // eigener Server mit Passwortschutz
    { name: 'login', testMatch: /login\.spec/, use: { ...devices['iPad (gen 7)'], baseURL: `http://localhost:${LOGIN_PORT}` } },
  ],
  webServer: [
    { command: 'node e2e/fake-ha.mjs', url: 'http://127.0.0.1:3101/api/services/x', reuseExistingServer: false, ignoreHTTPSErrors: true, timeout: 15_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 1000 } },
    { command: 'node e2e/fake-gemini.mjs', url: 'http://127.0.0.1:3103/x', reuseExistingServer: false, ignoreHTTPSErrors: true, timeout: 15_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 1000 } },
    { command: 'node e2e/fake-calendar.mjs', url: 'http://127.0.0.1:3104/geheim.ics', reuseExistingServer: false, ignoreHTTPSErrors: true, timeout: 15_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 1000 } },
    { command: 'node e2e/fake-immich.mjs', url: 'http://127.0.0.1:3102/x', reuseExistingServer: false, ignoreHTTPSErrors: true, timeout: 15_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 1000 } },
    {
    command: 'node --import tsx src/server/index.ts',
    url: `http://localhost:${PORT}/health`,
    reuseExistingServer: false,
    env: { PORT: String(PORT), DATABASE_PATH: ':memory:', IMPORT_TOKEN: 'e2e-token', SEED_EXAMPLE: 'true', HA_ENABLED: 'true', HA_URL: 'http://127.0.0.1:3101', HA_TOKEN: 'fake-ha-token', HA_WRITE: 'true', CALENDAR_ICAL_URLS: 'http://127.0.0.1:3104/geheim.ics', CALENDAR_BIRTHDAY_ICAL_URLS: 'http://127.0.0.1:3104/geburtstage.ics', WASTE_URL: 'http://127.0.0.1:3104/abfuhr.ics', GEMINI_API_KEY: 'fake-gemini-key', GEMINI_BASE_URL: 'http://127.0.0.1:3103', IMMICH_ENABLED: 'true', IMMICH_URL: 'http://127.0.0.1:3102', IMMICH_API_KEY: 'fake-immich-key' },
    timeout: 30_000,
    },
    {
      command: 'node --import tsx src/server/index.ts',
      url: `http://localhost:${LOGIN_PORT}/health`,
      reuseExistingServer: false,
      env: { PORT: String(LOGIN_PORT), DATABASE_PATH: ':memory:', IMPORT_TOKEN: 'e2e-token', SEED_EXAMPLE: 'true', DASHBOARD_PASSWORD: 'e2e-passwort' },
      timeout: 30_000,
    },
  ],
});
