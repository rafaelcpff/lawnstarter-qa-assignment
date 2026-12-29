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
    // The app's date-picker popover closes on page scroll; a 900px-high viewport avoids the scroll
    // that Playwright triggers when clicking 'Next month' (found during the e2e-automation run loop).
    viewport: { width: 1280, height: 900 },
    baseURL: 'https://dev-signup-web.lawnstarter.com',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }],
});
