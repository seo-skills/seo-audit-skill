/**
 * The schema.org vocabulary, ready to ask: which types and properties there
 * are, what each is for, and what a mistyped name may have meant.
 *
 * The data is loaded on demand and stays a file of its own in the build: only
 * a page with structured data needs it, and it has a license of its own (see
 * the notice in `schema-org-data.ts`).
 */
import type { SCHEMA_ORG } from './schema-org-data.js';

export interface SchemaProperty {
  /** The types it is listed for; their subtypes have it too */
  domains: readonly string[];
  /** The types of its value, data types (`Text`, `Date`) among them */
  ranges: readonly string[];
}

const linesOf = (text: string): Array<[name: string, value: string]> =>
  text.split('\n').map((line) => {
    const at = line.indexOf(':');
    return at === -1 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)];
  });
const words = (text: string | undefined): string[] => (text ? text.split(' ') : []);

export class Vocabulary {
  readonly version: string;
  readonly released: string;
  readonly license: string;
  private readonly parents = new Map<string, string[]>();
  private readonly properties = new Map<string, SchemaProperty>();
  private readonly enumerations = new Map<string, string[]>();
  private readonly replacements = new Map<string, string[]>();
  /** Lower-case name to the real one, types and properties apart */
  private readonly typeSpelling = new Map<string, string>();
  private readonly propertySpelling = new Map<string, string>();
  private readonly lineage = new Map<string, ReadonlySet<string>>();
  private readonly memberLists = new Map<string, readonly string[]>();

  constructor(data: typeof SCHEMA_ORG) {
    this.version = data.version;
    this.released = data.released;
    this.license = data.license;
    for (const [name, parents] of linesOf(data.types)) {
      this.parents.set(name, words(parents));
      this.typeSpelling.set(name.toLowerCase(), name);
    }
    for (const [name, value] of linesOf(data.properties)) {
      const [domains, ranges] = value.split('|');
      this.properties.set(name, { domains: words(domains), ranges: words(ranges) });
      this.propertySpelling.set(name.toLowerCase(), name);
    }
    for (const [name, value] of linesOf(data.members)) this.enumerations.set(name, words(value));
    for (const [name, value] of linesOf(data.replaced)) this.replacements.set(name, words(value));
  }

  hasType(name: string): boolean {
    return this.parents.has(name);
  }

  property(name: string): SchemaProperty | undefined {
    return this.properties.get(name);
  }

  /** The type itself and everything above it */
  ancestors(type: string): ReadonlySet<string> {
    let known = this.lineage.get(type);
    if (!known) {
      const all = new Set<string>();
      const visit = (name: string): void => {
        if (all.has(name)) return;
        all.add(name);
        for (const parent of this.parents.get(name) ?? []) visit(parent);
      };
      visit(type);
      this.lineage.set(type, (known = all));
    }
    return known;
  }

  isA(type: string, ancestor: string): boolean {
    return this.ancestors(type).has(ancestor);
  }

  /** `Text`, `Date`, `URL`, …: a value and not a thing */
  isDataType(type: string): boolean {
    return this.isA(type, 'DataType');
  }

  /** The members of an enumeration and of the ones under it; empty for any other type */
  members(enumeration: string): readonly string[] {
    let known = this.memberLists.get(enumeration);
    if (!known) {
      known = this.isA(enumeration, 'Enumeration')
        ? [...this.enumerations].filter(([, types]) => types.some((type) => this.isA(type, enumeration))).map(([name]) => name)
        : [];
      this.memberLists.set(enumeration, known);
    }
    return known;
  }

  isMember(name: string): boolean {
    return this.enumerations.has(name);
  }

  /** What schema.org says to write in place of a term it has replaced; empty when it has not */
  replacedBy(term: string): readonly string[] {
    return this.replacements.get(term) ?? [];
  }

  /** The type a wrong name most likely stands for: another case, or a letter or two off */
  nearType(name: string): string | null {
    return near(name, this.typeSpelling);
  }

  nearProperty(name: string): string | null {
    return near(name, this.propertySpelling);
  }
}

/** Shortest name a slip of the keyboard is guessed in: short words are all near each other */
const GUESSED_FROM = 6;

function near(name: string, spellings: ReadonlyMap<string, string>): string | null {
  const wanted = name.toLowerCase();
  const same = spellings.get(wanted);
  if (same) return same;
  if (wanted.length < GUESSED_FROM) return null;
  const most = wanted.length < 9 ? 1 : 2;
  let best: string | null = null;
  let distance = most + 1;
  for (const [spelling, real] of spellings) {
    if (Math.abs(spelling.length - wanted.length) >= distance) continue;
    const steps = editDistance(wanted, spelling, distance);
    if (steps < distance) [best, distance] = [real, steps];
  }
  return best;
}

/** Letters to add, drop, change or swap to get from one to the other; `limit` when it is that many or more */
function editDistance(a: string, b: string, limit: number): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      row[j] = Math.min(change, last[j]! + 1, row[j - 1]! + 1);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    if (Math.min(...row) >= limit) return limit;
    [before, last] = [last, row];
  }
  return last[b.length]!;
}

let loaded: Promise<Vocabulary> | null = null;

/** The vocabulary, read once per process */
export function loadVocabulary(): Promise<Vocabulary> {
  loaded ??= import('./schema-org-data.js').then(({ SCHEMA_ORG }) => new Vocabulary(SCHEMA_ORG));
  return loaded;
}
