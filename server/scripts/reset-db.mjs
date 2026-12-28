#!/usr/bin/env node

import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.ALLOW_DB_RESET !== 'yes') {
  console.error('Refusing to reset. Set ALLOW_DB_RESET=yes to confirm.');
  process.exit(1);
}

execSync('npx prisma migrate reset --force --skip-seed', { cwd: serverDir, stdio: 'inherit' });
execSync('npx tsx prisma/seed.ts', { cwd: serverDir, stdio: 'inherit' });
