import { defineConfig } from 'vitest/config';

const TEST_DB =
  process.env.TEST_DATABASE_URL ?? 'postgresql://rfq:rfq@localhost:5433/rfq_test?schema=public';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    projects: [
      {
        test: { name: 'unit', include: ['test/unit/**/*.test.ts'] },
      },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          env: { DATABASE_URL: TEST_DB },
          globalSetup: ['test/integration/globalSetup.ts'],
          // One shared database: run files sequentially.
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
