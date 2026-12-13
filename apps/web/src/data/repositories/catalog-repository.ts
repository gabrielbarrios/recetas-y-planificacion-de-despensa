import {
  cleanText,
  findEntryByName,
  indexEntries,
  normalizeName,
  searchEntries,
  type IndexedEntry,
  type LocalStore,
  type SearchableEntry,
  type Unsubscribe,
} from '@despensa/shared';
import { SyncedRepository } from './synced-repository';

export type CatalogScope = 'global' | 'custom';

/** A catalog entry as the autocomplete sees it. */
export type CatalogEntry = SearchableEntry & { scope: CatalogScope };

/** A reference to an entry that exists, or the name of one to create on save. */
export type CatalogRef = { uid: string; name?: string } | { name: string };

interface CatalogRow {
  uid: string;
  name: string;
  scope: CatalogScope;
}

function byName(a: CatalogEntry, b: CatalogEntry): number {
  const left = normalizeName(a.name);
  const right = normalizeName(b.name);
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Ingredients and units: one local table with the global catalog and the
 * user's own entries. Reads cover both; writes only ever create or change the
 * user's entries (the global rows belong to the catalog refresh).
 */
export abstract class CatalogRepository<
  TData extends { name: string },
  TRow extends CatalogRow,
  TEntry extends CatalogEntry,
> extends SyncedRepository<TData, { name: string; scope: 'custom' }> {
  /** Turns a stored row (global or custom) into an entry with its search aliases. */
  protected abstract toEntry(row: TRow): TEntry;
  /** Validates and cleans the name of a new custom entry (throws ZodError). */
  protected abstract parseNew(name: string): TData;

  /** Every live entry, global and custom, ordered by name. */
  async entries(source: LocalStore = this.store): Promise<TEntry[]> {
    const rows = await source.query<TRow>(this.table);
    return rows.map((row) => this.toEntry(row)).sort(byName);
  }

  observeEntries(onChange: (entries: TEntry[]) => void): Unsubscribe {
    return this.store.observe<TRow>(this.table, {}, (rows) =>
      onChange(rows.map((row) => this.toEntry(row)).sort(byName)),
    );
  }

  async index(source: LocalStore = this.store): Promise<IndexedEntry<TEntry>[]> {
    return indexEntries(await this.entries(source));
  }

  /** Entries matching the typed text; see `searchEntries` for the ranking. */
  async search(text: string, limit = 20): Promise<TEntry[]> {
    return searchEntries(await this.index(), text, limit);
  }

  /** The entry a name stands for (name, synonym, plural or abbreviation), if any. */
  async findByName(name: string, source: LocalStore = this.store): Promise<TEntry | undefined> {
    return findEntryByName(await this.index(source), name);
  }

  /**
   * Inside the caller's transaction: the entry `ref` points at, creating a
   * custom one when it is a new name. A name that already exists, as a global
   * entry, a synonym or one of the user's, resolves to that entry.
   */
  async resolveWithin(tx: LocalStore, ref: CatalogRef): Promise<TEntry> {
    if ('uid' in ref) {
      const row = await tx.get<TRow>(this.table, ref.uid);
      if (row && !(row as { deletedAt?: string | null }).deletedAt) return this.toEntry(row);
      // It stopped existing while the form was open (a sync folded it into
      // another entry): go by its name, when the caller knows it.
      if (!ref.name) throw new Error(`Unknown ${this.entity} "${ref.uid}".`);
    }
    const name = ref.name ?? '';
    const existing = await this.findByName(name, tx);
    if (existing) return existing;
    const data = this.parseNew(cleanText(name));
    const created = await this.createWithin(tx, data);
    return this.toEntry(created as unknown as TRow);
  }

  protected override async toLocal(data: TData): Promise<{ name: string; scope: 'custom' }> {
    return { ...data, scope: 'custom' };
  }
}
