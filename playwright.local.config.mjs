// LOCAL-ONLY verification config (not committed, deleted before the commit):
// the fleet has no Playwright browser bundle downloaded, but Google Chrome is
// installed system-wide, so pin the desktop project to the stable channel to be
// able to run the e2e suite here. Mirrors playwright.config.js otherwise.
import { defineConfig, devices } from '@playwright/test';

const PORT = process.env.PORTAL_TEST_PORT || '5173';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results/output-local',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60000,
  },
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.02, threshold: 0.2 },
    timeout: 10000,
  },
});
