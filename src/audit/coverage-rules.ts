/**
 * Of the rules that wait for the crawl to end (`SITE_RULES`), which judge a
 * page by the other pages of the crawl, and which do not.
 *
 * A gate reads this when the only earlier crawl read far less of the site. The
 * home page gets a duplicate title once its duplicate is read, though nobody
 * touched it. A broken link on it is broken however few pages were read: the
 * rule asks for the address itself.
 *
 * Every rule of `SITE_RULES` is in one of the two lists; `site-rules.test.ts`
 * fails when one is missing. The rules outside `SITE_RULES` read their page alone.
 */

import { LINKS_FOLLOWED } from '../rules/links/link-targets.js';

/** The answer can change with the number of pages read, and nothing else */
export const COVERAGE_RULES: ReadonlySet<string> = new Set([
  // Held against the other pages
  'content-duplicate-description',
  'content-duplicate-exact',
  'content-duplicate-h1',
  'content-duplicate-near',
  'content-thin-vs-site',
  'content-title-pattern',
  'core-title-unique',
  'crawl-canonical-form-drift',
  'eeat-nap-consistency',
  'schema-entity-conflict',
  'schema-entity-dangling',
  'schema-entity-split',
  'schema-entity-type-drift',
  'social-duplicate-og',
  // By the links and annotations that lead to it from the pages read
  'crawl-hreflang-disallowed-target',
  'crawl-hreflang-incoming-conflict',
  'crawl-isolated-url',
  'crawl-pagination-isolated',
  'i18n-hreflang-incoming-invalid',
  'links-chrome-inbound',
  'links-depth',
  'links-inbound-all-nofollow',
  'links-inbound-anchor-text',
  'links-inbound-low-quality',
  'links-inbound-mixed-follow',
  'links-orphan-pages',
  'links-unreachable-pages',
  'links-weak-inbound',
  // By what the crawl knows of the pages it names, which it knows only of those it read
  'crawl-canonical-chain',
  'crawl-canonical-loop',
  'crawl-canonical-to-noindex',
  'crawl-hreflang-reciprocity',
  'crawl-hreflang-target-canonicalized',
  'crawl-hreflang-to-noindex',
  'i18n-hreflang',
  'i18n-hreflang-lang-mismatch',
  'i18n-hreflang-to-broken',
  'i18n-hreflang-to-redirect',
  'i18n-hreflang-x-default-missing',
  // Past the 20 links it asks about, it knows only the redirects the crawl met
  'links-redirect-chains',
  // The sitemap against the pages read, or as many of its URLs as the page limit lets a crawl check
  'crawl-indexable-not-in-sitemap',
  'crawl-noindex-in-sitemap',
  'crawl-sitemap-non-200',
  'crawl-sitemap-non-canonical',
  'crawl-sitemap-orphan-urls',
]);

/** Of those, the ones that ask for a page's first links themselves: on a page with no more internal links the rest of the crawl decides nothing */
export const FOLLOWED_LINKS: ReadonlyMap<string, number> = new Map([['links-redirect-chains', LINKS_FOLLOWED]]);

/** The same answer for a page whatever else was read: these ask for the addresses the page names, or for a file of the site */
export const ANY_COVERAGE_RULES: ReadonlySet<string> = new Set([
  // Links, images, files and redirects of the page
  'a11y-identical-links-purpose',
  'core-canonical-loop',
  'crawl-canonical-redirect',
  'crawl-canonical-to-disallowed',
  'crawl-hreflang-to-disallowed',
  'crawl-pdf-size',
  'geo-markdown-page',
  'images-broken',
  'images-modern-format',
  'images-oversized-delivery',
  'images-responsive',
  'images-size',
  'js-failed-requests',
  'links-avoidable-redirect',
  'links-broken-internal',
  'links-external-redirect',
  'links-external-valid',
  'links-nofollow-internal',
  'mobile-separate-urls',
  'perf-download-weight',
  'redirect-broken',
  'redirect-resource-once',
  'redirect-type',
  'social-og-image-reachable',
  'technical-amp-pairing',
  // Its own entry in the sitemap
  'crawl-sitemap-date-drift',
  'crawl-sitemap-hreflang',
  // The sitemap files, robots.txt and the server
  'crawl-sitemap-cross-duplicates',
  'crawl-sitemap-disallowed',
  'crawl-sitemap-domain',
  'crawl-sitemap-duplicate-urls',
  'crawl-sitemap-in-robotstxt',
  'crawl-sitemap-lastmod',
  'crawl-sitemap-size-limit',
  'crawl-sitemap-url-limit',
  'geo-agents-md',
  'geo-llms-txt',
  'geo-markdown-response',
  'geo-well-known',
  'security-https-redirect',
  'technical-404-page',
  'technical-sitemap-exists',
  'technical-sitemap-valid',
  'technical-www-redirect',
]);
