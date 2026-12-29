import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  // The JSON report feeds the failure-triage tooling (tooling/triage).
  reporter: [
    process.env.CI ? (['github'] as const) : (['list'] as const),
    ['html', { open: 'never' }],
    ['json', { outputFile: 'playwright-results.json' }],
  ],
  use: {
    baseURL: 'https://dev-signup-web.lawnstarter.com',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  // Mobile is the primary experience (the shared demo video is a mobile viewport); desktop is secondary.
  // Both run the same specs. Chromium emulates the phone, so CI needs only one browser binary.
  projects: [
    // API/integration tests: no browser, plain HTTP via the `request` fixture. Fast, so they also run in the PR gate.
    { name: 'api', testDir: './tests/api', use: { extraHTTPHeaders: { accept: 'application/json' } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
  ],
});
