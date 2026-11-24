import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { TEST_DATABASE_URL } from '../vitest.config.js';

/** Bring the test database schema up to date once per run. */
export default function setup(): () => void {
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  });
  return () => rmSync('./.uploads-test', { recursive: true, force: true });
}
