import { defineConfig } from 'vitest/config';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://syncspace:syncspace@localhost:5433/syncspace_test';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    // Integration tests share one database, so files run sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      // In-process tests run single-instance; the distributed test spawns real processes with Redis.
      REDIS_URL: '',
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123456',
      WEB_ORIGIN: 'http://localhost:3000',
      APP_URL: 'http://localhost:3000',
      UPLOAD_DIR: './.uploads-test',
      UPLOAD_MAX_BYTES: '1048576',
      YJS_FLUSH_INTERVAL_MS: '50',
      AUTH_RATE_LIMIT: '1000',
      LOG_LEVEL: 'silent',
    },
  },
});
