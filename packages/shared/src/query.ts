import type { IndexableValue, QuerySpec, TableName } from './local-store';
import { primaryKeyOf } from './local-store';

type Row = Record<string, unknown>;

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function matchesWhere(row: Row, where: Record<string, IndexableValue> | undefined): boolean {
  if (!where) return true;
  for (const [field, expected] of Object.entries(where)) {
    if (row[field] !== expected) return false;
  }
  return true;
}

/**
 * Applies a QuerySpec to rows already loaded in memory. Adapters share it so
 * filtering, soft-delete handling, ordering and paging behave identically on
 * every platform (the adapter only decides how rows are fetched).
 */
export function applyQuerySpec<T>(table: TableName, rows: readonly T[], spec: QuerySpec = {}): T[] {
  const primaryKey = primaryKeyOf(table);
  const orderBy = spec.orderBy ?? primaryKey;
  const direction = spec.direction === 'desc' ? -1 : 1;

  const filtered = rows.filter((item) => {
    const row = item as Row;
    if (!spec.includeDeleted && row.deletedAt !== undefined && row.deletedAt !== null) return false;
    return matchesWhere(row, spec.where);
  });

  filtered.sort((a, b) => {
    const left = a as Row;
    const right = b as Row;
    const byField = compareValues(left[orderBy], right[orderBy]) * direction;
    // Ties are broken by primary key so paging is stable.
    return byField !== 0 ? byField : compareValues(left[primaryKey], right[primaryKey]);
  });

  const offset = Math.max(0, spec.offset ?? 0);
  const end = spec.limit === undefined ? undefined : offset + Math.max(0, spec.limit);
  return filtered.slice(offset, end);
}
