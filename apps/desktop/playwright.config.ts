import { defineConfig, devices } from '@playwright/test';

/**
 * Every test gets its own fake world and its own core on a free port, so tests run in parallel
 * and never see the machine's real agents, chats or settings. Build first: `bun run build`.
 *
 * VIBENESS_E2E_BINARY=1 tests the compiled `vibeness-server` instead of the sources.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1280, height: 860 },
  },
  projects: [
    { name: 'chromium', testDir: './tests/e2e/app', use: { ...devices['Desktop Chrome'] } },
    // The engine of the Tauri window on macOS and Linux.
    { name: 'webkit', testDir: './tests/e2e/app', use: { ...devices['Desktop Safari'] } },
    // `bun run dev`: switching worlds with Web DevTools on top.
    { name: 'dev', testDir: './tests/e2e/dev', use: { ...devices['Desktop Chrome'] } },
  ],
});
