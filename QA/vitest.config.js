import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['QA/tests/**/*.test.js']
  }
});
