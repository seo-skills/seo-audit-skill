/**
 * Project configuration section
 */
export interface ProjectConfig {
  name: string;
  domains: string[];
}

/**
 * Crawler configuration section
 */
export interface CrawlerConfig {
  max_pages: number;
  delay_ms: number;
  timeout_ms: number;
  /** Longest one page's browser render may take, in milliseconds; never under `timeout_ms` plus 10 s */
  render_timeout_ms: number;
  concurrency: number;
  per_host_concurrency: number;
  per_host_delay_ms: number;
  include: string[];
  exclude: string[];
  allow_query_params: string[];
  drop_query_prefixes: string[];
  respect_robots: boolean;
  breadth_first: boolean;
  follow_redirects: boolean;
  user_agent: string;
  max_prefix_budget: number;
  /** Honour robots.txt Crawl-delay, capped at 10 s */
  respect_crawl_delay: boolean;
  /** Longest Retry-After a rate-limited host is waited for, in milliseconds */
  max_retry_after_ms: number;
  /** Stop a crawl after this many seconds and score what was fetched; 0 means no limit */
  max_duration_s: number;
  /** Check the status of sitemap URLs a crawl did not reach (up to 500, or `max_pages` when smaller) */
  check_sitemap_urls: boolean;
  /** Fetch sitemap URLs no link led to as pages, with the page slots left over; the rest get the check above */
  crawl_sitemap_urls: boolean;
  /** Crawl every host under the start URL's registrable domain, not its own host alone */
  include_subdomains: boolean;
  /** Hosts to crawl besides: `support.example.com`, or `*.example.com` for every host under a name */
  hosts: string[];
  /** Hosts to leave out, written the same way; wins over the two above */
  exclude_hosts: string[];
  /** Most pages one host may take in a crawl of several; 0 means `max_pages` alone limits it */
  max_pages_per_host: number;
  /** In a crawl that renders pages, also read each one laid out at a phone's width */
  phone_layout: boolean;
}

import type { OverridePriority } from '../types.js';

export type { OverridePriority };

/** Where an overridden finding ranks; `ignore` hides it from reports */
export const OVERRIDE_PRIORITIES = ['high', 'normal', 'low', 'ignore'] as const satisfies readonly OverridePriority[];

/**
 * One `[rules.override]` entry.
 *
 * Changes how a finding is ranked and whether it gates CI. Never the score:
 * the score describes the site, not a team's preferences about it.
 */
export interface RuleOverride {
  priority?: OverridePriority;
  /** A `fail` from this rule exits 1 whatever the score */
  fail_ci?: boolean;
}

/** The keys a `[rules.override]` entry may set */
export const RULE_OVERRIDE_KEYS = ['priority', 'fail_ci'] as const;

/**
 * Rules configuration section
 */
export interface RulesConfig {
  enable: string[];
  disable: string[];
  /** Per-rule ranking and CI gating, keyed by rule id */
  override?: Record<string, RuleOverride>;
}

/**
 * CI gate configuration section
 */
/** The keys `[ci]` may set: each is a gate, so a misspelled one is refused */
export const CI_KEYS = ['fail_under', 'min_coverage', 'unmeasured'] as const;

/** What a `fail_ci` rule that took no reading does to the run */
export const UNMEASURED_GATES = ['fail', 'ignore'] as const;

export interface CiConfig {
  /** Exit 1 when the overall score is below this. `--fail-under` wins. */
  fail_under: number;
  /**
   * Exit 1 when a crawl measured less than this percent of the pages it
   * attempted. 0 (the default) turns the gate off. `--min-coverage` wins.
   */
  min_coverage: number;
  /**
   * A `fail_ci` rule that could not be measured: `fail` (the default) exits 1,
   * `ignore` passes it and names it. A rule that fails exits 1 either way.
   */
  unmeasured: (typeof UNMEASURED_GATES)[number];
}

/**
 * External links configuration section
 */
export interface ExternalLinksConfig {
  enabled: boolean;
  cache_ttl_days: number;
  timeout_ms: number;
  concurrency: number;
}

/**
 * Output configuration section
 */
export interface OutputConfig {
  format: 'console' | 'text' | 'json' | 'html' | 'markdown' | 'llm' | 'ndjson';
  path: string;
  /** Store every audit in the audits database. Default true; `--no-save` overrides per run. */
  save: boolean;
  /**
   * List every passing check page by page in the JSON report, as reports did
   * before schema 10. Default false; `--include-passed` turns it on per run.
   */
  include_passed?: boolean;
  /** Write the JSON report without indentation: the same document, about a third smaller. Default false. */
  json_compact?: boolean;
}

/**
 * Stored page HTML configuration section. Read by every surface that stores
 * audits, the dashboard and the desktop app included.
 */
export interface StorageConfig {
  /** Keep the HTML of audited pages in `html.db`. Default true; `--no-save-html` turns it off per run. */
  save_html: boolean;
  /** On a run that renders pages, keep the rendered DOM as well */
  save_rendered_html: boolean;
  /** Crawls of one site whose HTML is kept; older ones keep everything else */
  html_crawls_per_site: number;
  /** Most disk space the stored HTML may take, in MB; the oldest goes first */
  html_max_mb: number;
}

/** A `[[custom.search]]` entry: a site-specific check every page is tested against */
export interface CustomSearchConfig {
  name: string;
  /** Where to look: page text, the HTML, the head or body HTML, or elements matching `selector` */
  where?: 'text' | 'html' | 'head' | 'body' | 'selector';
  selector?: string;
  /** What to find; omit with `where = "selector"` to test that the selector matches */
  text?: string;
  /** `text` and `scope` are literal strings, or regular expressions */
  match?: 'literal' | 'regex';
  /** What a passing page shows */
  expect?: 'present' | 'absent';
  /** How a failing page is shown */
  severity?: 'warn' | 'fail';
  /** CI exits 1 when any page fails, none was checked, or the time limit stopped one */
  fail_ci?: boolean;
  /** URL path prefix, or a regular expression when `match = "regex"`, limiting the pages */
  scope?: string;
}

/** A `[[custom.extract]]` entry: a value pulled from every page */
/** The keys a `[[custom.search]]` entry may set; `fail_ci` makes it a gate */
export const CUSTOM_SEARCH_KEYS = ['name', 'where', 'selector', 'text', 'match', 'expect', 'severity', 'fail_ci', 'scope'] as const;

/** The keys a `[[custom.extract]]` entry may set */
export const CUSTOM_EXTRACT_KEYS = ['name', 'selector', 'attribute', 'multiple'] as const;

export interface CustomExtractConfig {
  name: string;
  selector: string;
  /** Empty: the element's text */
  attribute?: string;
  /** Every match rather than the first */
  multiple?: boolean;
}

export interface CustomConfig {
  search: CustomSearchConfig[];
  extract: CustomExtractConfig[];
}

/**
 * Complete SEOmator configuration
 */
export interface SeomatorConfig {
  project: ProjectConfig;
  crawler: CrawlerConfig;
  rules: RulesConfig;
  external_links: ExternalLinksConfig;
  output: OutputConfig;
  storage: StorageConfig;
  ci: CiConfig;
  rule_options: Record<string, Record<string, unknown>>;
  custom: CustomConfig;
}

/**
 * Partial config for merging
 */
export type PartialSeomatorConfig = {
  project?: Partial<ProjectConfig>;
  crawler?: Partial<CrawlerConfig>;
  rules?: Partial<RulesConfig>;
  external_links?: Partial<ExternalLinksConfig>;
  output?: Partial<OutputConfig>;
  storage?: Partial<StorageConfig>;
  ci?: Partial<CiConfig>;
  rule_options?: Record<string, Record<string, unknown>>;
  custom?: Partial<CustomConfig>;
};
