/**
 * How a run was measured, as its result records it.
 */
import type { AuditRunOptions } from '../types.js';
import { SCORING_VERSION } from '../scoring/scoring.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';

/**
 * The options an audit ran with, recorded on the result.
 *
 * Two scores are only comparable if they were measured the same way. Every
 * surface now starts with the browser render off, but `--cwv` and the GUI's
 * Core Web Vitals toggle turn it on per run, and audits from before the
 * default changed were rendered. All of them write to the same history.
 *
 * @param ruleOptions - The configured `rule_options` that differ from the defaults
 */
export function buildRunProfile(
  options: ResolvedAuditorOptions,
  ruleOptions: Record<string, Record<string, unknown>> | undefined,
  { crawl, maxPages, concurrency }: { crawl: boolean; maxPages: number; concurrency: number }
): AuditRunOptions {
  return {
    crawl,
    maxPages,
    concurrency,
    measureCwv: options.measureCwv,
    mobile: options.mobileParity,
    simulateInteraction: options.simulateInteraction,
    categories: options.categories,
    scoringVersion: SCORING_VERSION,
    enableRules: options.enableRules,
    disableRules: options.disableRules,
    // Recorded only when set: absent reads as a production audit, which is
    // what every audit stored before the option existed was.
    ...(options.staging && { staging: true }),
    ...(ruleOptions && { ruleOptions }),
    timeout: options.timeout,
    refresh: options.externalLinks.refresh === true,
    // A crawl's only: a single page never checks sitemap URLs
    ...(crawl && {
      checkSitemapUrls: options.checkSitemapUrls,
      crawlSitemapUrls: options.crawlSitemapUrls && options.checkSitemapUrls,
      // Recorded when set: absent is a crawl of the start host alone
      ...(options.includeSubdomains && { includeSubdomains: true }),
      ...(options.hosts.length > 0 && { hosts: options.hosts }),
      ...((options.includeSubdomains || options.hosts.length > 0) && {
        ...(options.excludeHosts.length > 0 && { excludeHosts: options.excludeHosts }),
        ...(options.maxPagesPerHost > 0 && { maxPagesPerHost: options.maxPagesPerHost }),
      }),
      ...(options.phoneLayout && options.measureCwv && { phoneLayout: true }),
      // Said either way: absent is an audit from before they were recorded
      ignoreCrawlDelay: !options.respectCrawlDelay,
      maxDuration: options.maxDurationMs === undefined ? null : options.maxDurationMs / 1000,
    }),
  };
}
