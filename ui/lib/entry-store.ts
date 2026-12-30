/**
 * What a screen looked like at each step of the session's history: where it
 * was scrolled, what had focus, which rows were open. Kept beside the history
 * entry, not in the address, so Back finds the place that was left without
 * putting every scroll position in a link someone shares.
 *
 * Pure storage, no React: `navigation.tsx` and `useEntryState` read it.
 */

/** Something on the screen that is found again after the screen was rebuilt, and how far below the window's top it stood */
export interface Mark {
  at: string;
  /** Its words, where the selector alone does not tell it */
  text?: string;
  top: number;
}

export interface EntryRecord {
  scroll?: number;
  /** What the reader was looking at. The scroll alone is another place once the page is not as high above it as it was. */
  mark?: Mark;
  /** What was focused last: an element's id, or a link's address */
  focus?: string;
  values?: Record<string, unknown>;
}

const STORAGE_KEY = 'seomator-entries';
/** More than anyone goes back; the oldest are dropped */
const KEPT = 60;

let records: Map<string, EntryRecord> | null = null;

/**
 * An entry's name. The router calls the first entry of a document "default",
 * so the path tells two of those apart.
 */
export const entryName = (key: string, pathname: string): string => `${key} ${pathname}`;

function all(): Map<string, EntryRecord> {
  if (records) return records;
  records = new Map();
  try {
    records = new Map(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as Array<[string, EntryRecord]>);
    // An address typed again is a new visit, not a return to the old one
    const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navigation?.type === 'navigate') for (const name of [...records.keys()]) if (name.startsWith('default ')) records.delete(name);
  } catch {
    // No storage, or another build's: this session starts with none
  }
  return records;
}

export function readEntry(name: string): EntryRecord {
  return all().get(name) ?? {};
}

export function writeEntry(name: string, change: EntryRecord): void {
  const map = all();
  const next = { ...map.get(name), ...change };
  map.delete(name);
  map.set(name, next);
  for (const oldest of map.keys()) {
    if (map.size <= KEPT) break;
    map.delete(oldest);
  }
}

/** Writes the records where a reload finds them; called when the document goes away */
export function keepEntries(): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...all()]));
  } catch {
    // Full or refused: only a reload would have read it
  }
}

/** For tests */
export function forgetEntries(): void {
  records = null;
}
