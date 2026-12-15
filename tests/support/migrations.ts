import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT_DIR, TEST_DATABASE } from './db';

export interface SavedRecipesMigrationResult {
  skipped: boolean;
  copied: number;
  reused: number;
  removed: number;
  plans: number;
  items: number;
  failed: number;
  done: boolean;
}

/**
 * Starts the backend once more against the test database, the way a deploy
 * does, and stops it: loading it runs the conversion of saved links into
 * copies (every start does). The script then runs the conversion again and
 * reports that second run, which finds nothing left when the start did its job.
 */
export function startBackendOnce(): Promise<SavedRecipesMigrationResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join('scripts', 'migrate-saved-recipes.mjs')], {
      cwd: path.join(ROOT_DIR, 'apps', 'backend'),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_NAME: TEST_DATABASE,
        STRAPI_TELEMETRY_DISABLED: 'true',
        PURGE_ENABLED: 'false',
      },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.once('error', reject);
    child.once('exit', (code) => {
      const line = output.split('\n').find((entry) => entry.startsWith('MIGRATION_RESULT '));
      if (code !== 0 || !line) {
        reject(new Error(`The migration exited with ${code}: ${output.slice(-2000)}`));
        return;
      }
      resolve(JSON.parse(line.slice('MIGRATION_RESULT '.length)) as SavedRecipesMigrationResult);
    });
  });
}
