import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: process.env.QA_COVERAGE_DIR ? ['QA/coverage-setup.js'] : [],
    include: ['QA/tests/**/*.test.js']
  }
});
