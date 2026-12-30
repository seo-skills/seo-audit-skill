/**
 * The hosts a crawl requests pages of, each with its origin and the
 * robots.txt that governs it. A crawl of one host has one; a wider scope
 * reads each host's file the first time one of its pages is asked for.
 */
import { type RobotsSnapshot, RobotsMatcher, robotsMatcherFor, loadRobotsSnapshot, robotsUrl } from './robots.js';
import { getUserAgent } from './user-agent.js';
import type { CrawlerOptions, CrawledPage, CrawledHost } from './crawl-types.js';
import { MAX_CRAWL_DELAY_MS } from './crawl-limits.js';
import { type CrawlScope, hostOf } from './scope.js';
import type { HostPacing } from './host-pacing.js';

/** What the crawl knows about one host of a wider scope */
interface HostSite {
  origin: string;
  robots: RobotsSnapshot | null;
  matcher: RobotsMatcher | null;
  /** Settles once robots.txt was read */
  ready: Promise<void>;
}

/** What of a crawl's options decides how robots.txt is read and obeyed */
export type RobotsOptions = Pick<
  CrawlerOptions,
  | 'loadRobots'
  | 'respectRobots'
  | 'respectCrawlDelay'
  | 'perHostDelayMs'
  | 'timeout'
  | 'signal'
  | 'maxRetryAfterMs'
  | 'backoffBaseMs'
  | 'onWaiting'
>;

export class CrawledHosts {
  /** The hosts requested so far, by host */
  private sites = new Map<string, HostSite>();
  /** Built once per crawl from the start host's robots.txt; null when not applied. */
  startMatcher: RobotsMatcher | null = null;
  /** The crawl's one robots.txt reading, from the origin it settled on */
  startRobots: RobotsSnapshot | null = null;

  constructor(
    private readonly options: RobotsOptions,
    private readonly scope: CrawlScope,
    private readonly pacing: HostPacing
  ) {}

  reset(): void {
    this.sites.clear();
    this.startMatcher = null;
    this.startRobots = null;
  }

  has(host: string): boolean {
    return this.sites.has(host);
  }

  /** The origin a host is requested on, once it was */
  originOf(host: string): string | undefined {
    return this.sites.get(host)?.origin;
  }

  /** A host's robots.txt as read; null when it was not */
  robotsOf(host: string): RobotsSnapshot | null {
    return this.sites.get(host)?.robots ?? null;
  }

  hostNames(): string[] {
    return [...this.sites.keys()];
  }

  /**
   * A crawler that ignores robots.txt and was handed no reader has no use
   * for the file; an audit always hands one, since its rules read it
   */
  reads(): boolean {
    return this.options.loadRobots !== undefined || this.options.respectRobots === true;
  }

  /** Read an origin's robots.txt: with the run's reader, or over the network */
  read(origin: string): Promise<RobotsSnapshot> {
    if (this.options.loadRobots) return this.options.loadRobots(origin);
    return loadRobotsSnapshot(origin, {
      timeoutMs: this.options.timeout,
      ...(this.options.signal && { signal: this.options.signal }),
      ...(this.options.maxRetryAfterMs !== undefined && { maxRetryAfterMs: this.options.maxRetryAfterMs }),
      ...(this.options.backoffBaseMs !== undefined && { backoffBaseMs: this.options.backoffBaseMs }),
      onWait: (waitMs, status) => this.options.onWaiting?.({ host: new URL(origin).host, waitMs, reason: 'rate-limited', status }),
    });
  }

  /** The start host, of a crawl that reads no robots.txt */
  addStartUnread(origin: string): void {
    this.sites.set(hostOf(origin), { origin, robots: null, matcher: null, ready: Promise.resolve() });
  }

  /** The start host, with the robots.txt just read from the origin the crawl settled on */
  addStart(origin: string, robots: RobotsSnapshot): void {
    this.startRobots = robots;
    this.startMatcher = this.options.respectRobots ? robotsMatcherFor(robots, getUserAgent()) : null;
    this.sites.set(hostOf(origin), { origin, robots, matcher: this.startMatcher, ready: Promise.resolve() });
  }

  /**
   * Get ready to request `url`'s host for the first time: read its own
   * robots.txt, in that host's turn, and note its Crawl-delay. Asked once a
   * host; later callers wait for the same reading.
   */
  prepare(url: string): Promise<void> {
    const host = hostOf(url);
    let site = this.sites.get(host);
    if (!site) {
      const { origin } = new URL(url);
      const added: HostSite = { origin, robots: null, matcher: null, ready: Promise.resolve() };
      this.sites.set(host, added);
      if (this.reads()) {
        added.ready = (async () => {
          await this.pacing.waitForTurn(robotsUrl(origin));
          added.robots = await this.read(origin);
          if (this.options.respectRobots) added.matcher = robotsMatcherFor(added.robots, getUserAgent());
          const delay = added.matcher?.crawlDelaySeconds;
          const state = this.pacing.state(host);
          if (this.options.respectCrawlDelay && delay !== undefined && delay > 0) {
            state.crawlDelayMs = Math.min(Math.round(delay * 1000), MAX_CRAWL_DELAY_MS);
          }
          // The host's next request keeps its distance from this one
          this.pacing.keepDistance(host, Math.max(this.options.perHostDelayMs ?? 0, state.crawlDelayMs));
        })();
        // Whoever waits for it hears of a failure; nobody else has to
        added.ready.catch(() => {});
      }
      site = added;
    }
    return site.ready;
  }

  /**
   * A host first linked as `http:` answers on `https:`: its robots.txt was
   * read through that same redirect, so it is the https origin's from here on
   */
  settleOrigin(landed: string): void {
    const site = this.sites.get(hostOf(landed));
    const { origin } = new URL(landed);
    if (!site || site.origin === origin || !origin.startsWith('https:')) return;
    site.origin = origin;
    if (site.robots) site.robots = { ...site.robots, origin, url: robotsUrl(origin) };
  }

  /** The robots.txt rules for a URL: its own host's; null when there are none to obey */
  matcherFor(url: string): RobotsMatcher | null {
    if (!this.scope.wide) return this.startMatcher;
    return this.sites.get(hostOf(url))?.matcher ?? null;
  }

  /** The host of a wider scope a page belongs to: the one that served it, or, for a page nothing served, the one asked */
  hostOfPage(page: Pick<CrawledPage, 'url' | 'context'>): string {
    const served = hostOf(page.context?.finalUrl ?? page.url);
    return this.sites.has(served) ? served : hostOf(page.url);
  }

  /**
   * The host a page belongs to, with the robots.txt that governs it. Null
   * for a crawl of one host, whose pages all read `startRobots`.
   */
  siteOf(page: Pick<CrawledPage, 'url' | 'context'>): CrawledHost | null {
    if (!this.scope.wide) return null;
    const host = this.hostOfPage(page);
    const site = this.sites.get(host);
    return site ? { host, origin: site.origin, robots: site.robots } : null;
  }

  /** The hosts requested so far, the start host first */
  list(): CrawledHost[] {
    return [...this.sites].map(([host, { origin, robots }]) => ({ host, origin, robots }));
  }
}
