/**
 * Where a crawl hands over each page's results as it scores them.
 *
 * The engine knows nothing about how they are kept: `storage/audit-writer.ts`
 * writes them to the audits database, a run with `--no-save` passes no
 * recorder. A recorder never fails a run: it keeps its own errors and answers
 * for them when the audit is saved.
 */
import type { RuleResult, RuleTally } from './types.js';
import type { PageRecord } from './site/page-record.js';

/** One category's results for a page, with the category's counts so far */
export interface PageCategory {
  categoryId: string;
  /** The results a report lists: fail, warn, not measured */
  results: RuleResult[];
  /** The counts, over the whole crawl so far, of each rule that ran on this page */
  tallies: RuleTally[];
}

/** A page's HTML: as the server sent it, and after the browser ran its scripts */
export interface PageHtml {
  source: string;
  rendered?: string;
}

export interface AuditRecorder {
  /**
   * A page's results, right after its rules ran. Called once for a page
   * scored when the crawl is over, twice for a page scored during it: first
   * with the rules that read the page alone, then with the rest. The second
   * call's `page` replaces the first's; its results and `page.metrics` are
   * added to them.
   */
  page(page: PageRecord, categories: PageCategory[]): void;
  /**
   * A page's HTML, once per scored page, while its document is open. `read`
   * gives it: a recorder that keeps no HTML does not call it.
   */
  html?(url: string, read: () => PageHtml): void;
}
