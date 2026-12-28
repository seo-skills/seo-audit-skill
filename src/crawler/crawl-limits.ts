/**
 * The numbers a crawl stops, waits or samples at.
 */

import type { UrlFailure } from '../types.js';

/** Retries per URL on 429 and 503 before it is recorded as rate-limited */
export const MAX_RATE_LIMIT_RETRIES = 3;
/** `crawler.per_host_delay_ms` when nobody set it: it spaces pages. A larger one was asked for, and spaces every request. */
export const DEFAULT_PER_HOST_DELAY_MS = 200;

/** Most a robots.txt Crawl-delay is honoured for */
export const MAX_CRAWL_DELAY_MS = 10_000;
/** What one status check is assumed to take when no delay sets the pace */
export const ASSUMED_CHECK_MS = 300;
/** Most a host's delay grows to while it keeps rate-limiting */
export const MAX_ADAPTIVE_DELAY_MS = 60_000;
/**
 * Pages a slowed-down host has to answer in a row before its added delay is
 * halved. Each time it has to be slowed down again after that, twice as many:
 * a host that does limit is tried less and less often.
 */
export const ANSWERS_TO_EASE = 10;
/** What a page fetch without an answer can end in that a second request may not: not a name without a DNS record, nor an address the run refuses */
export const NO_ANSWER: ReadonlySet<UrlFailure> = new Set<UrlFailure>(['network', 'refused', 'timeout']);
/** The wait before that second request */
export const NO_ANSWER_WAIT_MS = 1_000;
/** Consecutive failed pages (rate-limited or 5xx) before a host is given up */
export const HOST_FAILURE_LIMIT = 10;
/**
 * Share of the old generation's limit past which a crawl stops starting
 * pages, counting what scoring will keep. The rest is left for scoring's
 * working set (a few parsed pages at a time) and V8's own headroom.
 */
export const HEAP_STOP_RATIO = 0.85;
/**
 * Heap the end of a run adds for each crawled page. Rule results are not kept
 * as objects (see `result-ledger.ts`); what is left is the page's record, the
 * site-wide analysis, and the status checks of the links on it that were not
 * crawled. Measured at 0.045 to 0.06 MB a page where each page links to nine
 * uncrawled ones (1,200 to 3,000 pages, 128 to 256 MB heaps), and 0.02 MB
 * where every link was crawled. Twice the most is reserved.
 */
export const SCORING_BYTES_PER_PAGE = 0.1 * 1024 * 1024;
/**
 * The same for a site whose pages carry many links. The site graph holds an
 * edge for each one: 0.2 KB measured on 3,000 pages of 310 links. At 1,200
 * links a page it is past {@link SCORING_BYTES_PER_PAGE}, and a crawl of
 * 2,000 such pages in a 512 MB heap ran out of memory once its pages were in.
 * The larger of the two is reserved.
 */
export const GRAPH_BYTES_PER_LINK = 256;
const SCORING_BYTES_PER_PAGE_WITHOUT_LINKS = 0.04 * 1024 * 1024;

/** Heap to keep free for the end of a run over `pages` pages that hold `links` links */
export function scoringReserve(pages: number, links: number): number {
  return Math.max(pages * SCORING_BYTES_PER_PAGE, pages * SCORING_BYTES_PER_PAGE_WITHOUT_LINKS + links * GRAPH_BYTES_PER_LINK);
}

/** A wait longer than this is not reserved in advance: the worker looks again, as another host may be ready sooner. A turn reserved far off holds up every host, since requests start in the order they were reserved */
export const LOOK_AGAIN_AFTER_MS = 50;

/** How many robots-blocked URLs a report lists */
export const ROBOTS_BLOCKED_SAMPLE = 50;
/** How many off-host redirects a report lists */
export const OFF_HOST_SAMPLE = 50;
/** How many files a report lists */
export const NOT_HTML_SAMPLE = 50;
