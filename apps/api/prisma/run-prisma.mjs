import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load apps/api/.env first, then monorepo root .env (never overwrites existing env vars)
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../../.env') });

const require = createRequire(import.meta.url);
const prismaCli = require.resolve('prisma/build/index.js');
const args = process.argv.slice(2);
const FAILED_MIGRATION = '20261207120000_co_teacher_module';

if (args[0] === 'migrate' && args[1] === 'deploy') {
  const result = spawnSync(process.execPath, [prismaCli, ...args], {
    encoding: 'utf8',
    env: process.env
  });

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }

  const status = result.status ?? 1;
  const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (status !== 0 && combined.includes('P3009') && combined.includes(FAILED_MIGRATION)) {
    console.log(`[run-prisma] Recovering failed idempotent migration ${FAILED_MIGRATION}...`);
    const resolved = spawnSync(
      process.execPath,
      [prismaCli, 'migrate', 'resolve', '--rolled-back', FAILED_MIGRATION],
      { stdio: 'inherit', env: process.env }
    );
    if (resolved.error) {
      console.error(resolved.error);
      process.exit(1);
    }
    if ((resolved.status ?? 1) === 0) {
      const retry = spawnSync(process.execPath, [prismaCli, ...args], {
        stdio: 'inherit',
        env: process.env
      });
      if (retry.error) {
        console.error(retry.error);
        process.exit(1);
      }
      process.exit(retry.status ?? 1);
    }
  }

  process.exit(status);
}

const result = spawnSync(process.execPath, [prismaCli, ...args], {
  stdio: 'inherit',
  env: process.env
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
