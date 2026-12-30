/**
 * What the site answered during a crawl, kept so that a run cut short can go
 * on without asking for those pages again.
 *
 * A continued run is the same crawl run again from its start: each page the
 * first run fetched is answered from here, in the order the first run got
 * the answers, and everything after that comes from the site. So no queue or
 * other state of the crawler is stored, and the crawl cannot tell the two
 * runs apart. `storage/run-journal.ts` keeps the answers.
 */
import type { FetchResult } from '../crawler/fetcher.js';
import type { PageRenderResult } from '../crawler/crawler.js';

export interface PageAnswers {
  /** Whether the page's answer is here, so asking for it makes no request */
  has(url: string): boolean;
  /** The page kept next in the first run's order; for a crawl whose order depends on timing */
  nextPage?(): string | undefined;
  /** The page's answer: the one kept, else `load`'s, which is kept when it is a page */
  page(url: string, load: () => Promise<FetchResult>): Promise<FetchResult>;
  /** The page's browser render, the same way */
  render(url: string, load: () => Promise<PageRenderResult>): Promise<PageRenderResult>;
}
