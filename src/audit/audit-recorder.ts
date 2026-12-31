/**
 * Where a crawl hands over each page's results as it scores them.
 *
 * The engine knows nothing about how they are kept: `storage/audit-writer.ts`
 * writes them to the audits database, a run with `--no-save` passes no
 * recorder. A recorder never fails a run: it keeps its own errors and answers
 * for them when the audit is saved.
 */
import type { RuleResult, RuleTally } from '../types.js';
import type { PageRecord } from '../site/page-record.js';
import type { StoredFile, UsedFile } from '../site/file-records.js';
import type { LinkTarget, PageLink } from '../site/page-links.js';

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
   *
   * `links` are the links the page carries, in document order, given with one
   * of its calls only, as are `files`: the images, scripts and stylesheets it uses.
   */
  page(page: PageRecord, categories: PageCategory[], links?: PageLink[], files?: UsedFile[]): void;
  /**
   * Every distinct URL those links name, with what the run learned about it.
   * Called once, when the crawl is over and nothing more is asked.
   */
  linkTargets?(targets: LinkTarget[]): void;
  /**
   * Every distinct file of the pages, with what came of it. Called once, when
   * nothing more is asked. `leftOut` were too many to list and are only counted, `uncounted` past what a render records.
   */
  files?(files: StoredFile[], leftOut: number, uncounted?: number): void;
  /**
   * A page's HTML, once per scored page, while its document is open. `read`
   * gives it: a recorder that keeps no HTML does not call it.
   */
  html?(url: string, read: () => PageHtml): void;
}
