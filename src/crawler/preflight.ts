/**
 * What is known before a crawl starts: the delay robots.txt asks for, and how
 * long the crawl will take with it.
 */
import { type RobotsSnapshot, robotsMatcherFor, loadRobotsSnapshot } from './robots.js';
import { getUserAgent } from './user-agent.js';
import { MAX_CRAWL_DELAY_MS } from './crawl-limits.js';
import { type CrawlLanding, crawlLanding, traceStartUrl } from './landing.js';

/** A robots.txt Crawl-delay the crawl will honour, and what it costs */
export interface CrawlDelayNotice {
  host: string;
  /** The delay applied, after the cap, in milliseconds */
  delayMs: number;
  /** The delay the site asked for, in milliseconds */
  requestedMs: number;
  capped: boolean;
  /** How long the crawl may take at this delay, in milliseconds */
  projectedMs: number;
  /** Link-form checks counted in `projectedMs`, when the run makes them */
  formChecks?: number;
  /** Sitemap URL checks counted in `projectedMs`, when the run makes them */
  sitemapChecks?: number;
}

/**
 * The status checks a Crawl-delay estimate counts, in words: "31 link-form
 * checks and 120 sitemap URL checks", or '' when it counts none.
 */
export function countedChecks(notice: Pick<CrawlDelayNotice, 'formChecks' | 'sitemapChecks'>): string {
  return [
    notice.formChecks ? `${notice.formChecks} link-form checks` : '',
    notice.sitemapChecks ? `${notice.sitemapChecks} sitemap URL checks` : '',
  ]
    .filter(Boolean)
    .join(' and ');
}

/**
 * The Crawl-delay notice a crawl of `maxPages` pages would send, from its
 * robots.txt. `statusChecks` counts the status checks after the page crawl
 * (other linked forms, sitemap URLs), each spaced like a page request.
 */
export function crawlDelayNotice(
  robots: RobotsSnapshot,
  maxPages: number,
  perHostDelayMs = 0,
  statusChecks = 0
): CrawlDelayNotice | null {
  const seconds = robotsMatcherFor(robots, getUserAgent()).crawlDelaySeconds;
  if (seconds === undefined || seconds <= 0) return null;
  const requestedMs = Math.round(seconds * 1000);
  const delayMs = Math.min(requestedMs, MAX_CRAWL_DELAY_MS);
  return {
    host: new URL(robots.origin).host,
    delayMs,
    requestedMs,
    capped: requestedMs > delayMs,
    projectedMs: Math.max(delayMs, perHostDelayMs) * Math.max(0, maxPages - 1 + statusChecks),
  };
}

/** What a crawl will start from, read before it starts */
export interface CrawlPreflight {
  /**
   * Where the start URL lands and whether a crawl would follow it. Null when
   * the start origin's own Crawl-delay already ruled the crawl out, so no
   * page was requested to find out.
   */
  landing: CrawlLanding | null;
  /**
   * The robots.txt the estimate read: hand it to the run so it is read once.
   * Null when the estimate gave up on it sooner than the run would (a 429 it
   * did not wait out, a timeout within its time limit): the run reads it.
   */
  robots: RobotsSnapshot | null;
  /** The Crawl-delay notice, or null when no delay applies or none was read */
  notice: CrawlDelayNotice | null;
}

/**
 * How long {@link preflightCrawl} may take in all. Its caller waits for it
 * before the run starts; what it cannot learn in this time, the run learns.
 */
const PREFLIGHT_LIMIT_MS = 5_000;

/**
 * What a crawl's Crawl-delay will cost, before the crawl starts.
 *
 * Reads the start origin's robots.txt first. When its Crawl-delay already
 * puts `maxPages` past `budgetMs`, that is the answer, and no page has been
 * requested. Otherwise it follows the start URL to the origin the crawl will
 * settle on (see {@link adoptsLanding}) and, when that is another origin,
 * reads its robots.txt instead: that file governs the crawl. For callers
 * that must decide up front whether the crawl fits their time budget (an
 * agent cannot wait 28 hours for an answer). `statusChecks` is as for
 * {@link crawlDelayNotice}.
 *
 * It all fits in {@link PREFLIGHT_LIMIT_MS}, so the caller is not kept
 * waiting by a slow site: each robots.txt is asked once, a 429 is not waited
 * out, and the start URL is followed only while time is left.
 */
export async function preflightCrawl(
  startUrl: string,
  maxPages: number,
  options: { perHostDelayMs?: number; timeout?: number; signal?: AbortSignal; budgetMs?: number; statusChecks?: number } = {}
): Promise<CrawlPreflight> {
  const { perHostDelayMs = 0, timeout = 10_000, signal, budgetMs, statusChecks = 0 } = options;
  const ends = Date.now() + PREFLIGHT_LIMIT_MS;
  // One request within the time left: a 429 is not waited out here
  const read = async (origin: string): Promise<RobotsSnapshot | null> => {
    const left = Math.min(timeout, ends - Date.now());
    if (left <= 0) return null;
    const robots = await loadRobotsSnapshot(origin, { timeoutMs: left, retries: 0, ...(signal && { signal }) });
    return robots.status === 429 || robots.problem === 'timed out' ? null : robots;
  };
  const estimate = (robots: RobotsSnapshot | null) =>
    robots ? crawlDelayNotice(robots, maxPages, perHostDelayMs, statusChecks) : null;
  const startOrigin = new URL(startUrl).origin;
  let robots = await read(startOrigin);
  let notice = estimate(robots);
  if (budgetMs !== undefined && notice && notice.projectedMs > budgetMs) return { landing: null, robots, notice };

  const landing = crawlLanding(startUrl, await traceStartUrl(startUrl, timeout, signal, ends));
  if (landing.origin !== startOrigin) {
    robots = await read(landing.origin);
    notice = estimate(robots);
  }
  return { landing, robots, notice };
}
