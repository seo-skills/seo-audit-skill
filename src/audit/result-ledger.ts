/**
 * What a crawl's rules found, while the crawl still runs.
 *
 * Holding every result as an object cost about 0.3 MB of heap a page, kept
 * until the report was written. The ledger keeps two things instead: per rule
 * the counts every score and total is made of, and the results a report lists
 * (fail, warn, not measured) as compressed JSON outside the heap, read back
 * one category at a time. A small audit's results never reach the threshold
 * and stay plain objects.
 *
 * Results arrive in any order, a page's rules in two parts (see
 * `site-rules.ts`), and come back in page order, then rule order.
 */
import { gunzipSync } from 'node:zlib';
import { gzipExact } from '../shared/gzip-exact.js';
import type { CategoryResult, RuleResult, RuleTally } from '../types.js';
import { getRulesByCategory } from '../rules/registry.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { countResult, emptyTally, isListed, PASS_SAMPLES, passSampleOf, setPassSamples } from '../scoring/rule-tally.js';
import { categoryFromTallies } from '../scoring/scoring.js';

/** Results a category keeps as objects before they are packed away */
export const PACK_AFTER = 1000;

/** Page position, rule position, result */
type Row = [page: number, rule: number, result: RuleResult];

interface Entry {
  tally: RuleTally;
  /** What the counts' pass samples are made of: the passing pages of lowest position, in order */
  samples: Array<{ page: number; sample: NonNullable<RuleTally['passSample']> }>;
}

interface Book {
  ruleOrder: Map<string, number>;
  entries: Map<string, Entry>;
  loose: Row[];
  packed: Buffer[];
}

export class ResultLedger {
  private readonly books = new Map<string, Book>();

  /**
   * @param includePassed - Keep passing results too, for a report that lists
   *        them (`--include-passed`)
   */
  constructor(categoryIds: readonly string[], private readonly includePassed = false) {
    for (const categoryId of categoryIds) {
      const ruleOrder = new Map(getRulesByCategory(categoryId).map((rule, index) => [rule.id, index]));
      this.books.set(categoryId, { ruleOrder, entries: new Map(), loose: [], packed: [] });
    }
  }

  /**
   * Count one page's results for a category and keep those a report lists.
   *
   * @param page - The page's position in the crawl
   */
  add(page: number, categoryId: string, results: readonly RuleResult[]): void {
    const book = this.books.get(categoryId);
    if (!book) return;
    for (const result of results) {
      let entry = book.entries.get(result.ruleId);
      if (!entry) book.entries.set(result.ruleId, (entry = { tally: emptyTally(result.ruleId), samples: [] }));
      countResult(entry.tally, result);
      const listed = isListed(result);
      if (listed || this.includePassed) book.loose.push([page, this.positionOf(book, result.ruleId), result]);
      if (!listed && (entry.samples.length < PASS_SAMPLES || page < entry.samples.at(-1)!.page)) {
        entry.samples.push({ page, sample: passSampleOf(result) });
        entry.samples.sort((a, b) => a.page - b.page).splice(PASS_SAMPLES);
        setPassSamples(entry.tally, entry.samples.map(({ sample }) => sample));
      }
    }
    if (book.loose.length >= PACK_AFTER) {
      book.packed.push(gzipExact(JSON.stringify(book.loose)));
      book.loose = [];
    }
  }

  private positionOf(book: Book, ruleId: string): number {
    let position = book.ruleOrder.get(ruleId);
    if (position === undefined) book.ruleOrder.set(ruleId, (position = book.ruleOrder.size));
    return position;
  }

  /** A category's counts so far, in rule order */
  tallies(categoryId: string): RuleTally[] {
    const book = this.books.get(categoryId);
    if (!book) return [];
    return [...book.entries.values()]
      .map((entry) => entry.tally)
      .sort((a, b) => this.positionOf(book, a.ruleId) - this.positionOf(book, b.ruleId));
  }

  /** One rule's counts so far */
  tally(categoryId: string, ruleId: string): RuleTally | undefined {
    return this.books.get(categoryId)?.entries.get(ruleId)?.tally;
  }

  /** Bytes held outside the heap for packed results */
  packedBytes(): number {
    let bytes = 0;
    for (const book of this.books.values()) for (const part of book.packed) bytes += part.length;
    return bytes;
  }

  /**
   * One result per category. A category whose results were packed reads them
   * back when `results` is read, and lets them go again under memory
   * pressure, so a report walks a large crawl one category at a time.
   */
  categoryResults(): CategoryResult[] {
    return [...this.books].map(([categoryId, book]) => {
      const category = categoryFromTallies(categoryId, this.tallies(categoryId));
      if (book.packed.length === 0) {
        category.results = ordered(book.loose);
        return category;
      }
      let held: WeakRef<RuleResult[]> | undefined;
      Object.defineProperty(category, 'results', {
        enumerable: true,
        configurable: true,
        get: () => {
          let results = held?.deref();
          if (!results) {
            results = ordered([...book.packed.flatMap(unpack), ...book.loose]);
            // An override set after the run is on the rule's counts; the rows
            // read back carry it too
            const marks = new Map(category.rules.flatMap((rule) => (rule.overridden ? [[rule.ruleId, rule.overridden]] : [])));
            if (marks.size > 0) {
              for (const result of results) {
                const mark = marks.get(result.ruleId);
                if (mark) result.overridden = { ...mark };
              }
            }
            held = new WeakRef(results);
          }
          return results;
        },
      });
      return category;
    });
  }
}

function unpack(part: Buffer): Row[] {
  return JSON.parse(gunzipSync(part).toString('utf8')) as Row[];
}

function ordered(rows: Row[]): RuleResult[] {
  return [...rows].sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((row) => row[2]);
}
