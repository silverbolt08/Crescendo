import { execSync } from 'node:child_process';

/**
 * Bring the dedicated test database up to the latest migrations (creates it if missing).
 * Non-destructive; each test file clears its own tables in `beforeEach`.
 */
export default function setup() {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgresql://rfq:rfq@localhost:5433/rfq_test?schema=public';
  if (!/_test\b/.test(new URL(url).pathname)) {
    throw new Error(`Refusing to run integration tests against non-test database: ${url}`);
  }
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
