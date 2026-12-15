#!/usr/bin/env node
// Converts the live saved-recipe links into copies once and exits
// (docs/DATABASE.md §6, "Recetas guardadas → copias"):
//
//   pnpm --filter @despensa/backend run migrate:saved-recipes
//
// Loading the backend already runs the conversion (every start does); this
// script then runs it once more and prints that second result, which is all
// zeros when the start converted everything. It works against the database of
// the environment (apps/backend/.env, overridden by the process environment)
// and needs the built backend (`pnpm --filter @despensa/backend run build`).
// The last line of the output is `MIGRATION_RESULT <json>`.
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
  const { migrateSavedRecipes } = require(path.join(distDir, 'src', 'recipes', 'migrate-saved.js'));
  const result = await migrateSavedRecipes();
  process.stdout.write(`MIGRATION_RESULT ${JSON.stringify(result)}\n`);
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await app.destroy();
}
process.exit(exitCode);
