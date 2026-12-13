import { spawnSync } from 'node:child_process';
import path from 'node:path';

/** Repository root, where docker-compose.yml lives. */
export const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

/** Database of the API suite (scripts/run.mjs creates it). Never the development one. */
export const TEST_DATABASE = 'despensa_test';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/**
 * Runs one statement in the test database, the same way scripts/run.mjs
 * talks to PostgreSQL, and returns its rows as text columns. Only for what
 * the API cannot do: moving a date into the past, or checking that a row is
 * physically gone.
 */
export function sql(statement: string): string[][] {
  const result = spawnSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'despensa',
      '-d',
      TEST_DATABASE,
      '-At',
      '-F',
      '\t',
      '-c',
      statement,
    ],
    { cwd: ROOT_DIR, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`psql failed: ${(result.stderr || result.stdout).trim()}`);
  }
  return result.stdout
    .split('\n')
    .filter((row) => row !== '' && !/^(UPDATE|DELETE|INSERT) \d+/.test(row))
    .map((row) => row.split('\t'));
}

/** A table or column name written into a statement. */
export function identifier(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Not an identifier: ${name}`);
  return name;
}

/** A quoted list of uids for an IN (…). */
export function uidList(uids: readonly string[]): string {
  if (uids.length === 0) throw new Error('Empty list of uids');
  for (const uid of uids) if (!UUID.test(uid)) throw new Error(`Not a uid: ${uid}`);
  return uids.map((uid) => `'${uid}'`).join(', ');
}
