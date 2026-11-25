import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://sayyoh:sayyoh@localhost:5432/sayyoh_test',
      ADMIN_TOKEN: 'test-admin-token',
      ANTHROPIC_API_KEY: '',
      PUBLIC_BASE_URL: 'http://localhost:3000',
    },
  },
});
