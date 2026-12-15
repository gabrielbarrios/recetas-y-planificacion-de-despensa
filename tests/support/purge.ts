import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT_DIR, TEST_DATABASE, identifier, sql, uidList } from './db';

/** Tables of the synced entities, as docs/DATABASE.md §5 names them. */
export type SyncedTable =
  | 'stores'
  | 'ingredients'
  | 'measurement_units'
  | 'recipes'
  | 'saved_recipes'
  | 'pantry_plans'
  | 'shopping_lists'
  | 'shopping_list_items';

/**
 * Moves the deletion of these records `days` into the past, as if they had
 * been deleted that long ago. Fails when one of them is not deleted.
 */
export function ageDeleted(table: SyncedTable, uids: readonly string[], days = 91): void {
  const rows = sql(
    `UPDATE ${identifier(table)} SET deleted_at = deleted_at - interval '${Math.trunc(days)} days'
      WHERE uid IN (${uidList(uids)}) AND deleted_at IS NOT NULL RETURNING uid`,
  );
  if (rows.length !== uids.length) {
    throw new Error(`Aged ${rows.length} of ${uids.length} rows of ${table}`);
  }
}

/** How many of these records still have a row, deleted or not. */
export function rowsLeft(table: SyncedTable, uids: readonly string[]): number {
  return Number(
    sql(`SELECT count(*) FROM ${identifier(table)} WHERE uid IN (${uidList(uids)})`)[0]?.[0],
  );
}

/** Internal id of a record. */
export function rowId(table: SyncedTable, uid: string): number {
  const id = Number(
    sql(`SELECT id FROM ${identifier(table)} WHERE uid IN (${uidList([uid])})`)[0]?.[0],
  );
  if (!Number.isInteger(id)) throw new Error(`${table} has no row ${uid}`);
  return id;
}

/** A single number, e.g. a count. */
export const scalar = (statement: string): number => Number(sql(statement)[0]?.[0]);

export interface PurgeResult {
  skipped: boolean;
  cutoff: string;
  users: number;
  failedUsers: number;
  purged: Record<string, number>;
  files: number;
}

/**
 * Runs the purge once, the way an operator would (`pnpm --filter
 * @despensa/backend run purge`): a process of its own that calls the same
 * function as the scheduled task, against the test database. Resolves when
 * that process has finished, so the purge is over.
 */
export function runPurge(env: Record<string, string> = {}): Promise<PurgeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [path.join('scripts', 'purge-deleted.mjs')], {
      cwd: path.join(ROOT_DIR, 'apps', 'backend'),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_NAME: TEST_DATABASE,
        STRAPI_TELEMETRY_DISABLED: 'true',
        // Loading the backend would also convert the saved links that these
        // tests rely on into copies (that conversion has its own tests).
        SAVED_RECIPES_MIGRATION_ENABLED: 'false',
        ...env,
      },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.once('error', reject);
    child.once('exit', (code) => {
      const line = output.split('\n').find((entry) => entry.startsWith('PURGE_RESULT '));
      if (code !== 0 || !line) {
        reject(new Error(`The purge exited with ${code}: ${output.slice(-2000)}`));
        return;
      }
      resolve(JSON.parse(line.slice('PURGE_RESULT '.length)) as PurgeResult);
    });
  });
}
