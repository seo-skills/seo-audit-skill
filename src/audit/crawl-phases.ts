/**
 * How long each phase of a crawl took, and how many requests it made.
 */
import { countRequests, type RequestTally } from '../net/fetch.js';

/** How long one part of a crawl took, and how many HTTP requests it started */
export interface PhaseReading {
  ms: number;
  /**
   * Requests the engine started; a request that followed redirects counts
   * once, and a browser render's own requests are not counted
   */
  requests: number;
}

/**
 * The parts of a crawl, in the order they start. `ownLinkChecks`,
 * `externalChecks` and `imageChecks` run side by side, in the site's request
 * pool and the external one, so their times overlap.
 */
export interface CrawlPhases {
  /**
   * Fetching pages, robots.txt and sitemaps, and the status checks of link
   * forms and sitemap URLs; for a local site, the start URL's redirect trace
   * made before them
   */
  crawl: PhaseReading;
  /** The status of each internal link target the crawl did not already know */
  ownLinkChecks: PhaseReading;
  /** The status of external link targets (`links-external-valid`) */
  externalChecks: PhaseReading;
  /**
   * The status and stated size of each unique image (`images-broken`,
   * `images-size`, `images-responsive`). Images on other hosts are asked
   * while the crawl fetches pages: their requests count here, the time is
   * what was left once the crawl was over
   */
  imageChecks: PhaseReading;
  /** The scripts and stylesheets no browser loaded, each once, after the three above */
  fileChecks: PhaseReading;
  /**
   * What is left once the crawl is over: the rules that read the whole site
   * or make requests, with those requests
   */
  scoring: PhaseReading;
  /**
   * The rules that read one page alone, and the custom checks. They run
   * between the crawl's requests, so this time is part of `crawl`, not
   * added to it; pages still waiting when the crawl ends finish in `scoring`.
   */
  pageRules: PhaseReading;
}

/** Every part of a crawl, a part that did not run read as taking nothing */
export function crawlPhases(phases: Partial<CrawlPhases>): CrawlPhases {
  const none: PhaseReading = { ms: 0, requests: 0 };
  return {
    crawl: phases.crawl ?? none,
    ownLinkChecks: phases.ownLinkChecks ?? none,
    externalChecks: phases.externalChecks ?? none,
    imageChecks: phases.imageChecks ?? none,
    fileChecks: phases.fileChecks ?? none,
    scoring: phases.scoring ?? none,
    pageRules: phases.pageRules ? { ...phases.pageRules, ms: Math.round(phases.pageRules.ms) } : none,
  };
}

/** Times the parts of one run, for `extras.crawl.phases` */
export class PhaseClock {
  private readonly phases: Partial<CrawlPhases> = {};

  /**
   * Run one part of a crawl, recording how long it took and how many
   * requests it started (see {@link CrawlPhases}), counting from `before`:
   * what the part did before the run's service existed. `before.requests` is
   * read when the part ends: some it began with may still have been under way
   */
  async time<T>(name: keyof CrawlPhases, fn: () => Promise<T>, before?: PhaseReading): Promise<T> {
    const tally: RequestTally = { requests: 0 };
    const started = Date.now() - (before?.ms ?? 0);
    try {
      return await countRequests(tally, fn);
    } finally {
      this.phases[name] = { ms: Date.now() - started, requests: tally.requests + (before?.requests ?? 0) };
    }
  }

  /** Add what the rules of one page took while the crawl went on */
  addPageRules(ms: number): void {
    this.phases.pageRules = { ms: (this.phases.pageRules?.ms ?? 0) + ms, requests: 0 };
  }

  readings(): CrawlPhases {
    return crawlPhases(this.phases);
  }
}
