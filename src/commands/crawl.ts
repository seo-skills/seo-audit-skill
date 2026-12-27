import chalk from 'chalk';
import { Crawler } from '../crawler/index.js';
import type { CrawledPage, CrawlerOptions, CrawlReport } from '../crawler/crawler.js';
import { assertRunnableConfig, configFileWarnings } from './run-config.js';
import { refuseCredentialedUrl } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { loadConfig } from '../config/index.js';
import type { SeomatorConfig } from '../config/schema.js';
import { policyForTarget, runWithNetPolicy } from '../net/policy.js';
import { pinEntryRedirects } from '../net/fetch.js';
import { explainCertificateError } from '../net/certificate-error.js';
import { readCertificate } from '../net/tls.js';
import { formatDuration } from './audit.js';
import { setUserAgent } from '../crawler/user-agent.js';
import { openCrawlWriter, createCrawl, type StoredPage } from '../storage/index.js';
import { releasePage } from '../crawler/park.js';
import { warnUnimplementedFlags } from './unimplemented-flags.js';
import { crawlReach } from '../config/crawl-reach.js';
import { CrawlScope } from '../crawler/scope.js';
import { toUrlFilterOptions } from '../config/url-filter-options.js';

export interface CrawlOptions {
  maxPages?: number;
  refresh: boolean;
  resume: boolean;
  output?: string;
  verbose: boolean;
  /** Do not honour robots.txt Crawl-delay; otherwise `crawler.respect_crawl_delay` */
  ignoreCrawlDelay?: boolean;
}

/**
 * Crawler options from the `[crawler]` config: every key a crawl honours.
 *
 * One mapping for the command, so a new politeness key cannot be read by
 * `audit` and silently dropped here.
 */
export function crawlerOptionsFor(config: SeomatorConfig, maxPages: number, now = Date.now()): CrawlerOptions {
  const { crawler } = config;
  const reach = crawlReach(crawler);
  return {
    maxPages,
    concurrency: crawler.concurrency,
    timeout: crawler.timeout_ms,
    respectRobots: crawler.respect_robots,
    urlFilter: toUrlFilterOptions(crawler),
    delayMs: crawler.delay_ms,
    perHostDelayMs: crawler.per_host_delay_ms,
    perHostConcurrency: crawler.per_host_concurrency,
    respectCrawlDelay: crawler.respect_crawl_delay,
    maxRetryAfterMs: crawler.max_retry_after_ms,
    scope: new CrawlScope({ includeSubdomains: reach.includeSubdomains, hosts: reach.hosts, excludeHosts: reach.excludeHosts }),
    maxPagesPerHost: reach.maxPagesPerHost,
    ...(crawler.max_duration_s > 0 && { deadline: now + crawler.max_duration_s * 1000 }),
  };
}

/**
 * Crawl `url` under the same network policy as `seomator audit`: private
 * addresses are refused unless the target itself is local or intranet (then
 * it, and the hosts its start page redirects to, are pinned).
 */
export async function crawlSite(
  url: string,
  config: SeomatorConfig,
  maxPages: number,
  told: Pick<CrawlerOptions, 'onProgress' | 'onCrawlDelay'> = {}
): Promise<{ pages: CrawledPage[]; report: CrawlReport }> {
  const policy = await pinEntryRedirects(url, await policyForTarget(url, 'auto'), { timeoutMs: config.crawler.timeout_ms });
  const crawler = new Crawler({ ...crawlerOptionsFor(config, maxPages), ...told });
  const pages = await runWithNetPolicy(policy, async () => {
    try {
      return await crawler.crawl(url, maxPages, config.crawler.concurrency);
    } catch (error) {
      throw await explainCertificateError(error, url, (failedUrl) => readCertificate(failedUrl, { timeoutMs: config.crawler.timeout_ms }));
    }
  });
  return { pages, report: crawler.getReport() };
}

/** What a crawl could not do, one line each; empty for a crawl that finished */
export function crawlWarnings(report: CrawlReport, fetched: number): string[] {
  const warnings: string[] = [];
  const left = report.notFetched.length;
  const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;
  if (report.stoppedByDeadline) {
    warnings.push(`The crawl reached its time limit (crawler.max_duration_s) after ${pages(fetched)}; ${pages(left)} still queued were not fetched.`);
  } else if (report.stoppedByMemory) {
    warnings.push(
      `The crawl stopped near the memory limit after ${pages(fetched)}; ${pages(left)} still queued were not fetched. ` +
        'Lower max_pages, or give Node more memory: NODE_OPTIONS=--max-old-space-size=8192.'
    );
  } else if (report.abandonedHosts.length > 0) {
    warnings.push(`Gave up on ${report.abandonedHosts.join(', ')} after repeated failures; ${pages(left)} still queued were not fetched.`);
  }
  if (report.rateLimitedPages.length > 0) {
    warnings.push(`${pages(report.rateLimitedPages.length)} stayed rate-limited after ${report.rateLimitedPages.length === 1 ? 'its' : 'their'} retries.`);
  }
  if (report.offHost) {
    const linked = report.offHost === 1 ? '1 linked URL redirects' : `${report.offHost} linked URLs redirect`;
    warnings.push(`${linked} to another host; ${report.offHost === 1 ? 'that page was' : 'those pages were'} not kept.`);
  }
  if (report.notHtml) {
    warnings.push(`${report.notHtml === 1 ? '1 linked URL is a file, not an HTML page' : `${report.notHtml} linked URLs are files, not HTML pages`}; analyze does not score ${report.notHtml === 1 ? 'it' : 'them'}.`);
  }
  return warnings;
}

export async function runCrawl(url: string, options: CrawlOptions): Promise<void> {
  warnUnimplementedFlags(options as unknown as Record<string, unknown>, 'crawl');
  try {
    refuseCredentialedUrl(url);
  } catch (error) {
    const refused = classifyError(error);
    console.error(chalk.red('Crawl failed:'), refused.message);
    if (refused.hint) console.error(chalk.dim(`  ${refused.hint}`));
    process.exit(2);
  }

  // Load config, refusing one that does not mean what it says, as audit does
  let config: SeomatorConfig;
  try {
    const loaded = loadConfig(process.cwd());
    ({ config } = loaded);
    for (const warning of [...assertRunnableConfig(config, loaded.configPath, { categories: [] }), ...configFileWarnings(loaded)]) {
      console.error(chalk.yellow(`Config warning: ${warning}`));
    }
  } catch (error) {
    const refused = classifyError(error);
    console.error(chalk.red('Crawl failed:'), refused.message);
    if (refused.hint) console.error(chalk.dim(`  ${refused.hint}`));
    process.exit(2);
  }

  if (options.ignoreCrawlDelay) config.crawler.respect_crawl_delay = false;
  setUserAgent(config.crawler.user_agent);

  const maxPages = options.maxPages ?? config.crawler.max_pages;
  const baseDir = options.output ?? process.cwd();

  // Create crawl record
  const crawl = createCrawl(url, config.project.name || 'default', config);

  console.log(chalk.blue('Starting crawl...'));
  console.log(`  URL: ${url}`);
  console.log(`  Max pages: ${maxPages}`);
  console.log();

  const startTime = Date.now();
  let errorCount = 0;

  const onProgress: CrawlerOptions['onProgress'] = (progress) => {
    if (options.verbose) {
      const truncatedUrl = progress.currentUrl.length > 50
        ? progress.currentUrl.slice(0, 50) + '...'
        : progress.currentUrl;
      process.stderr.write(`\r  Crawled: ${progress.crawled}/${progress.total} | Current: ${truncatedUrl}`);
    }
  };

  // Without it a crawl spaced out by the site's robots.txt looks like one that hangs
  const onCrawlDelay: CrawlerOptions['onCrawlDelay'] = (notice) => {
    console.error(
      chalk.yellow(
        `${notice.host} asks for ${notice.delayMs / 1000} s between requests${notice.capped ? ` (capped from ${Math.round(notice.requestedMs / 1000)} s)` : ''}. ` +
          `This crawl may take up to ${formatDuration(notice.projectedMs)}. Pass --ignore-crawl-delay to skip the delay.`
      )
    );
  };

  try {
    const { pages: crawledPages, report } = await crawlSite(url, config, maxPages, { onProgress, onCrawlDelay });

    if (options.verbose) {
      process.stderr.write('\n');
    }

    // Store the pages one at a time: each is decompressed from where the
    // crawl parked it, written as one line, and released. A URL that
    // redirected off the host landed on another site's page, which is not kept
    const writer = openCrawlWriter(baseDir, crawl);
    let stored = 0;
    try {
      for (const page of crawledPages) {
        if (page.error) {
          errorCount++;
          continue;
        }
        if (page.offHost) continue;

        const storedPage: StoredPage = {
          url: page.url,
          status: page.context.statusCode,
          html: page.context.html,
          headers: page.context.headers,
          depth: 0, // TODO: Track depth in crawler
          loadTime: page.context.responseTime,
          cwv: page.context.cwv,
        };
        writer.writePage(storedPage);
        releasePage(page.context);
        stored++;
      }

      crawl.stats = {
        totalPages: stored,
        duration: Date.now() - startTime,
        errorCount,
        rateLimited: report.rateLimitedPages.length,
        notFetched: report.notFetched.length,
      };
    } catch (error) {
      writer.abort();
      throw error;
    }
    const crawlId = writer.finish(crawl.stats);

    console.log();
    console.log(chalk.green('Crawl complete!'));
    console.log(`  Pages crawled: ${stored}`);
    console.log(`  Errors: ${errorCount}`);
    console.log(`  Duration: ${(crawl.stats.duration / 1000).toFixed(1)}s`);
    console.log(`  Crawl ID: ${crawlId}`);
    for (const warning of crawlWarnings(report, stored)) console.error(chalk.yellow(`  ${warning}`));
    console.log();
    console.log('Run analysis with:');
    console.log(`  seomator analyze ${crawlId}`);
    console.log();
  } catch (error) {
    // The same words as `audit` uses for the same failure, with its hint
    const audited = classifyError(error);
    console.error(chalk.red('Crawl failed:'), audited.message);
    if (audited.hint) console.error(chalk.dim(`  ${audited.hint}`));
    process.exit(2);
  }
}
