import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:5174',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  // Specs only: the unit tests in tests/unit are node --test's.
  testMatch: '**/*.spec.ts',
  projects: [
    // `npm run test:e2e`: the console against the admin API.
    { name: 'Chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: 'alpha.spec.ts' },
    // `npm run test:e2e:alpha`: the "Alpha sign-ups" tab, against the local
    // stack in AGENTS.md, "The Alpha sign-ups tests".
    { name: 'alpha', use: { ...devices['Desktop Chrome'] }, testMatch: 'alpha.spec.ts' }
  ],
  // Starts the Vite dev server, or reuses one already running on 5174. The
  // wallet's own front end uses 5173, and both run side by side locally.
  webServer: {
    command: 'npm run dev -- --port 5174',
    url: 'http://localhost:5174',
    // Not in CI: reusing whatever happens to be on the port there would mean
    // testing a stale build and passing.
    reuseExistingServer: !process.env.CI,
  },
});
