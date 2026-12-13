import { normalizeName } from '../text';

/** What the autocomplete needs to know about a catalog entry (ingredient, unit or store). */
export interface SearchableEntry {
  uid: string;
  name: string;
  /** Other texts that find this entry: synonyms, plural, abbreviation. */
  aliases?: readonly string[];
}

/** An entry with its texts normalized once, so each keystroke only compares strings. */
export interface IndexedEntry<T extends SearchableEntry = SearchableEntry> {
  entry: T;
  name: string;
  aliases: string[];
}

export function indexEntries<T extends SearchableEntry>(entries: readonly T[]): IndexedEntry<T>[] {
  return entries.map((entry) => ({
    entry,
    name: normalizeName(entry.name),
    aliases: (entry.aliases ?? []).map(normalizeName).filter((alias) => alias !== ''),
  }));
}

/** Lower is better. null: the text does not match. */
function scoreText(text: string, query: string): number | null {
  if (text === query) return 0;
  if (text.startsWith(query)) return 1;
  // Start of a later word: "ajo" finds "diente de ajo" before "naranja".
  if (text.includes(` ${query}`)) return 2;
  return text.includes(query) ? 3 : null;
}

function scoreEntry(indexed: IndexedEntry, query: string): number | null {
  let best = scoreText(indexed.name, query);
  for (const alias of indexed.aliases) {
    const score = scoreText(alias, query);
    // A match on the name wins over the same kind of match on an alias.
    if (score !== null && (best === null || score + 0.5 < best)) best = score + 0.5;
  }
  return best;
}

/**
 * Entries matching what the person typed, ignoring case, accents and extra
 * spaces. Ranking: exact name, name prefix, word prefix, anywhere; the same
 * match on a synonym comes right after the one on a name. Ties keep the
 * shorter name first, then alphabetical order.
 */
export function searchEntries<T extends SearchableEntry>(
  index: readonly IndexedEntry<T>[],
  text: string,
  limit = 20,
): T[] {
  const query = normalizeName(text);
  if (query === '') return [];
  const matches: Array<{ indexed: IndexedEntry<T>; score: number }> = [];
  for (const indexed of index) {
    const score = scoreEntry(indexed, query);
    if (score !== null) matches.push({ indexed, score });
  }
  matches.sort(
    (a, b) =>
      a.score - b.score ||
      a.indexed.name.length - b.indexed.name.length ||
      (a.indexed.name < b.indexed.name ? -1 : a.indexed.name > b.indexed.name ? 1 : 0),
  );
  return matches.slice(0, limit).map((match) => match.indexed.entry);
}

/**
 * The entry a typed name stands for: same normalized name, or one of its
 * aliases. This is what prevents creating a duplicate of something that
 * already exists.
 */
export function findEntryByName<T extends SearchableEntry>(
  index: readonly IndexedEntry<T>[],
  text: string,
): T | undefined {
  const query = normalizeName(text);
  if (query === '') return undefined;
  const byName = index.find((indexed) => indexed.name === query);
  if (byName) return byName.entry;
  return index.find((indexed) => indexed.aliases.includes(query))?.entry;
}
