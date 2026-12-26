/** How far a run is, said the same way on the run screen, in the header, in the history and in the tab's title */

import type { RunState } from '../../electron/shared/ipc-types.js';

export interface RunProgress {
  /** "23 / 60": what the header has room for */
  short: string;
  /** "23 pages read, 163 found, limit 450" */
  sentence: string;
  value: number;
  /** What the bar is measured against. While a crawl is still finding pages that is its limit, so the bar never moves back. */
  total: number;
  unit: 'pages' | 'categories';
  crawling: boolean;
}

const n = (value: number) => value.toLocaleString('en-US');

export function runProgress(run: Pick<RunState, 'phase' | 'crawl' | 'pages' | 'args' | 'categories'>): RunProgress {
  const crawl = run.crawl;
  if (run.phase === 'crawling' && crawl) {
    const limit = Math.max(crawl.maxPages, crawl.crawled, 1);
    const found = Math.max(crawl.discovered, crawl.total, crawl.crawled);
    return {
      short: `${n(crawl.crawled)} / ${n(limit)}`,
      sentence: `${n(crawl.crawled)} ${crawl.crawled === 1 ? 'page' : 'pages'} read · ${n(found)} found · limit ${n(crawl.maxPages)}`,
      value: crawl.crawled,
      total: limit,
      unit: 'pages',
      crawling: true,
    };
  }
  if (run.args?.crawl) {
    const total = Math.max(run.pages.total, 1);
    // Between the crawl and the first page scored there is site-wide work; "0 / 60" there read as a run that lost its pages
    if (run.pages.completed === 0 && crawl && crawl.crawled > 0) {
      const read = `${n(crawl.crawled)} ${crawl.crawled === 1 ? 'page' : 'pages'} read`;
      return { short: `${n(crawl.crawled)} read`, sentence: `${read}, checking the site as a whole`, value: 0, total, unit: 'pages', crawling: false };
    }
    return {
      short: `${n(run.pages.completed)} / ${n(total)}`,
      sentence: `${n(run.pages.completed)} of ${n(total)} pages scored`,
      value: run.pages.completed,
      total,
      unit: 'pages',
      crawling: false,
    };
  }
  const total = run.args?.categories?.length || 20;
  const done = run.categories.length;
  return { short: `${done} / ${total}`, sentence: `${done} of ${total} categories done`, value: done, total, unit: 'categories', crawling: false };
}

/** Whether the run this window follows is writing that audit */
export function isThisRun(run: Pick<RunState, 'status' | 'storedAs'>, auditId: string): boolean {
  return run.status === 'running' && run.storedAs === auditId;
}
