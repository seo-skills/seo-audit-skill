import type { CrawlerConfig } from './schema.js';

/** What a run may say about which pages a crawl reaches, over the config */
export interface CrawlReachFlags {
  checkSitemapUrls?: boolean;
  crawlSitemapUrls?: boolean;
  includeSubdomains?: boolean;
  hosts?: string[];
  excludeHosts?: string[];
  maxPagesPerHost?: number;
  phoneLayout?: boolean;
}

/** The same, settled: what the engine is given */
export type CrawlReach = Required<CrawlReachFlags>;

/**
 * Which pages a crawl reaches: `[crawler]`, with a run's own flags over it.
 *
 * One mapping for the CLI and the MCP server, so an option cannot be read by
 * one and dropped by the other. `--no-check-sitemap-urls` still asks the
 * sitemap's URLs for nothing at all, as before they could be crawled.
 *
 * A config without the newer keys is the journal of a crawl an older version
 * started: resumed, it goes on the way it began.
 */
export function crawlReach(crawler: CrawlerConfig, flags: CrawlReachFlags = {}): CrawlReach {
  const checkSitemapUrls = flags.checkSitemapUrls !== false && crawler.check_sitemap_urls;
  return {
    checkSitemapUrls,
    crawlSitemapUrls: checkSitemapUrls && flags.crawlSitemapUrls !== false && crawler.crawl_sitemap_urls === true,
    includeSubdomains: flags.includeSubdomains ?? crawler.include_subdomains ?? false,
    hosts: flags.hosts ?? crawler.hosts ?? [],
    excludeHosts: flags.excludeHosts ?? crawler.exclude_hosts ?? [],
    maxPagesPerHost: flags.maxPagesPerHost ?? crawler.max_pages_per_host ?? 0,
    phoneLayout: flags.phoneLayout ?? crawler.phone_layout ?? false,
  };
}
