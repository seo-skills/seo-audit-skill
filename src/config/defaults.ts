import type { SeomatorConfig } from './schema.js';
import { DEFAULT_RENDER_TIMEOUT_MS } from '../render/time-limit.js';

/**
 * Get default configuration values
 */
export function getDefaultConfig(): SeomatorConfig {
  return {
    project: {
      name: '',
      domains: [],
    },
    crawler: {
      // 10, the same as `-m`'s default, so a crawl with no config covers the
      // same pages whichever way it is started.
      max_pages: 10,
      delay_ms: 100,
      timeout_ms: 30000,
      render_timeout_ms: DEFAULT_RENDER_TIMEOUT_MS,
      concurrency: 3,
      per_host_concurrency: 2,
      per_host_delay_ms: 200,
      include: [],
      exclude: [],
      allow_query_params: [],
      drop_query_prefixes: ['utm_', 'gclid', 'fbclid', 'mc_', '_ga'],
      respect_robots: true,
      breadth_first: true,
      follow_redirects: true,
      user_agent: '',
      max_prefix_budget: 0.25,
      respect_crawl_delay: true,
      max_retry_after_ms: 120000,
      max_duration_s: 0,
      check_sitemap_urls: true,
      crawl_sitemap_urls: true,
      include_subdomains: false,
      hosts: [],
      exclude_hosts: [],
      max_pages_per_host: 0,
      phone_layout: false,
    },
    rules: {
      enable: ['*'],
      disable: [],
      override: {},
    },
    external_links: {
      enabled: true,
      cache_ttl_days: 7,
      timeout_ms: 10000,
      concurrency: 5,
    },
    output: {
      format: 'console',
      path: '',
      save: true,
      include_passed: false,
      json_compact: false,
    },
    storage: {
      save_html: true,
      save_rendered_html: true,
      html_crawls_per_site: 5,
      html_max_mb: 1024,
    },
    ci: {
      fail_under: 70,
      min_coverage: 0,
      unmeasured: 'fail',
    },
    rule_options: {},
    custom: {
      search: [],
      extract: [],
    },
  };
}
