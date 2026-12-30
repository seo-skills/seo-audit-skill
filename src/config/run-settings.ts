/**
 * What a crawl was started with, in the form its journal keeps
 * (`storage/run-journal.ts`), so that `--resume` and the UI's Resume button
 * run the same crawl whichever surface started it.
 *
 * The journal holds a config and the flags over it, as `audit` reads them.
 * The dashboard, the desktop app and MCP build engine options of their own;
 * `runSettingsOf` writes those down in the same form, and `auditorOptionsOf`
 * is the one way back.
 */
import type { AuditorOptions } from '../audit/auditor.js';
import { resolveBrowserRender } from '../audit/browser-render.js';
import { getUserAgent } from '../crawler/user-agent.js';
import { externalLinksOptions } from '../commands/run-config.js';
import { crawlReach, type CrawlReachFlags } from './crawl-reach.js';
import { getDefaultConfig } from './defaults.js';
import type { RuleOverride, SeomatorConfig } from './schema.js';
import { toUrlFilterOptions } from './url-filter-options.js';

/** The flags that change what a crawl requests, checks or keeps */
export interface RunFlags extends CrawlReachFlags {
  categories?: string[];
  cwv?: boolean;
  mobile?: boolean;
  simulateInteraction?: boolean;
  staging?: boolean;
  /** Seconds */
  maxDuration?: number;
  ignoreCrawlDelay?: boolean;
  saveHtml?: boolean;
}

/** What a crawl was started with, kept in its journal */
export interface RunSettings {
  /** With the flags that override it applied */
  config: SeomatorConfig;
  flags: RunFlags;
}

/** The engine options a run's settings describe, without callbacks */
export function auditorOptionsOf({ config, flags }: RunSettings, refresh = false): AuditorOptions {
  const { crawler } = config;
  const render = resolveBrowserRender(flags);
  const maxDurationS = flags.maxDuration ?? crawler.max_duration_s;
  return {
    categories: flags.categories ?? [],
    timeout: crawler.timeout_ms,
    renderTimeoutMs: crawler.render_timeout_ms,
    measureCwv: render.measureCwv,
    mobileParity: render.mobile,
    simulateInteraction: render.simulateInteraction,
    respectRobots: crawler.respect_robots,
    staging: flags.staging ?? false,
    urlFilter: toUrlFilterOptions(crawler),
    enableRules: config.rules.enable,
    disableRules: config.rules.disable,
    ruleOptions: config.rule_options,
    delayMs: crawler.delay_ms,
    perHostDelayMs: crawler.per_host_delay_ms,
    perHostConcurrency: crawler.per_host_concurrency,
    respectCrawlDelay: !flags.ignoreCrawlDelay && crawler.respect_crawl_delay,
    ...crawlReach(crawler, flags),
    maxRetryAfterMs: crawler.max_retry_after_ms,
    ...(maxDurationS > 0 && { maxDurationMs: maxDurationS * 1000 }),
    externalLinks: externalLinksOptions(config, refresh),
    custom: config.custom,
  };
}

/** What a run was given besides its engine options */
export interface RunLimits {
  maxPages: number;
  concurrency: number;
  saveHtml: boolean;
  ruleOverrides?: Record<string, RuleOverride> | undefined;
}

/**
 * Engine options as settings `auditorOptionsOf` gives them back from. An
 * option left out is written as what the engine then does, which for the
 * delays and the link cache is not the config's default.
 */
export function runSettingsOf(options: AuditorOptions, limits: RunLimits): RunSettings {
  const config = getDefaultConfig();
  const { crawler } = config;
  crawler.max_pages = limits.maxPages;
  crawler.concurrency = limits.concurrency;
  crawler.user_agent = getUserAgent();
  crawler.timeout_ms = options.timeout ?? crawler.timeout_ms;
  crawler.render_timeout_ms = options.renderTimeoutMs ?? crawler.render_timeout_ms;
  crawler.respect_robots = options.respectRobots ?? true;
  crawler.include = options.urlFilter?.include ?? [];
  crawler.exclude = options.urlFilter?.exclude ?? [];
  crawler.allow_query_params = options.urlFilter?.allowQueryParams ?? [];
  crawler.drop_query_prefixes = options.urlFilter?.dropQueryPrefixes ?? crawler.drop_query_prefixes;
  crawler.delay_ms = options.delayMs ?? 0;
  crawler.per_host_delay_ms = options.perHostDelayMs ?? 0;
  crawler.per_host_concurrency = options.perHostConcurrency ?? crawler.per_host_concurrency;
  crawler.respect_crawl_delay = options.respectCrawlDelay ?? true;
  crawler.max_retry_after_ms = options.maxRetryAfterMs ?? crawler.max_retry_after_ms;
  config.rules = {
    enable: options.enableRules ?? [],
    disable: options.disableRules ?? [],
    override: limits.ruleOverrides ?? {},
  };
  config.rule_options = options.ruleOptions ?? {};
  config.custom = { ...config.custom, ...options.custom };
  const links = options.externalLinks;
  config.external_links = {
    enabled: links?.enabled ?? true,
    timeout_ms: links?.timeoutMs ?? config.external_links.timeout_ms,
    concurrency: links?.concurrency ?? config.external_links.concurrency,
    cache_ttl_days: links?.cacheTtlDays ?? 0,
  };
  return {
    config,
    flags: {
      categories: options.categories ?? [],
      cwv: options.measureCwv ?? false,
      mobile: options.mobileParity ?? false,
      simulateInteraction: options.simulateInteraction ?? false,
      staging: options.staging ?? false,
      ...(options.maxDurationMs !== undefined && { maxDuration: options.maxDurationMs / 1000 }),
      checkSitemapUrls: options.checkSitemapUrls ?? true,
      crawlSitemapUrls: options.crawlSitemapUrls ?? true,
      includeSubdomains: options.includeSubdomains ?? false,
      hosts: options.hosts ?? [],
      excludeHosts: options.excludeHosts ?? [],
      maxPagesPerHost: options.maxPagesPerHost ?? 0,
      phoneLayout: options.phoneLayout ?? false,
      saveHtml: limits.saveHtml,
    },
  };
}
