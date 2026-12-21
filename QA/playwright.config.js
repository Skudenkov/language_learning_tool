import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  workers: 1,
  timeout: 15_000,
  expect: { timeout: 5_000 },
  use: { baseURL: 'http://127.0.0.1:4173', headless: true, viewport: { width: 1280, height: 900 }, trace: 'retain-on-failure' },
  webServer: { cwd: '..', command: 'python3 QA/server.py', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.QA_COVERAGE_DIR, stderr: 'ignore', timeout: 10_000 }
});
