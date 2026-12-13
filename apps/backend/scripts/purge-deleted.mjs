#!/usr/bin/env node
// Runs the purge of deleted records once and exits (docs/DATABASE.md §6):
//
//   pnpm --filter @despensa/backend run purge
//
// It is the same function the scheduled task calls, against the database of
// the environment (apps/backend/.env, overridden by the process environment).
// It needs the built backend (`pnpm --filter @despensa/backend run build`).
// The last line of the output is `PURGE_RESULT <json>`.
/* global console */
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(appDir, 'dist');
const require = createRequire(import.meta.url);

// Strapi reads its .env and its configuration relative to the working directory.
process.chdir(appDir);

const { createStrapi } = require('@strapi/strapi');
const app = await createStrapi({ appDir, distDir }).load();
let exitCode = 0;
try {
  const { purgeDeleted } = require(path.join(distDir, 'src', 'sync', 'purge.js'));
  const result = await purgeDeleted();
  process.stdout.write(`PURGE_RESULT ${JSON.stringify(result)}\n`);
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await app.destroy();
}
process.exit(exitCode);
