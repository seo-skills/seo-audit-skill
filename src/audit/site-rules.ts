/**
 * Which rules can judge a page while the crawl still runs, and which have to
 * wait until it is over.
 *
 * Most rules read their own page and nothing else, so a page can be scored by
 * them as soon as it is fetched. The rest read what only a finished crawl
 * knows (`context.site`, the sitemaps, the external link answers, a slow
 * page's second timing) or ask the
 * network through the run's request service. The second kind waits too: its
 * requests would run beside the crawl's own and past its politeness, and ask
 * for URLs the crawl is about to fetch itself.
 *
 * The line is drawn by what a rule reads, not by this list. During the crawl
 * each rule gets a view of the page on which every field of
 * {@link SITE_FIELDS} is a trap: a rule that touches one is stopped, nothing
 * it returns is used, and it runs again on that page once the crawl is over.
 * {@link SITE_RULES} only saves those first attempts. `site-rules.test.ts`
 * fails when a rule belongs on the list and is not on it.
 */
import type { AuditContext } from '../types.js';

/** What a page's context lacks until the crawl is over */
export const SITE_FIELDS = [
  'site',
  'urls',
  'externalLinks',
  'imageCheck',
  'fileCheck',
  'responseTimeAgain',
  'sitemapContent',
  'sitemapContentUrl',
  'sitemapUrls',
  'sitemapUrlSources',
  'sitemapEntries',
  'sitemapIsIndex',
  'sitemapDocuments',
  'sitemapSkippedCount',
  'sitemapComplete',
  'sitemapGaps',
] as const satisfies ReadonlyArray<keyof AuditContext>;

/**
 * Rules known to read one of {@link SITE_FIELDS}: not tried during the crawl.
 * The rules about response time are not here: they read `responseTimeAgain` on
 * a slow page only, and judge every other page while the crawl runs. Nor are
 * those of {@link SITE_ON_SOME_PAGES}.
 */
export const SITE_RULES: ReadonlySet<string> = new Set<string>([
  'a11y-identical-links-purpose',
  'content-duplicate-description',
  'content-duplicate-exact',
  'content-duplicate-h1',
  'content-duplicate-near',
  'content-thin-vs-site',
  'content-title-pattern',
  'core-canonical-loop',
  'core-title-unique',
  'crawl-canonical-chain',
  'crawl-canonical-form-drift',
  'crawl-canonical-loop',
  'crawl-canonical-redirect',
  'crawl-canonical-to-disallowed',
  'crawl-canonical-to-noindex',
  'crawl-hreflang-disallowed-target',
  'crawl-hreflang-incoming-conflict',
  'crawl-hreflang-reciprocity',
  'crawl-hreflang-target-canonicalized',
  'crawl-hreflang-to-disallowed',
  'crawl-hreflang-to-noindex',
  'crawl-indexable-not-in-sitemap',
  'crawl-isolated-url',
  'crawl-noindex-in-sitemap',
  'crawl-pagination-isolated',
  'crawl-pdf-size',
  'crawl-sitemap-cross-duplicates',
  'crawl-sitemap-date-drift',
  'crawl-sitemap-disallowed',
  'crawl-sitemap-domain',
  'crawl-sitemap-duplicate-urls',
  'crawl-sitemap-hreflang',
  'crawl-sitemap-in-robotstxt',
  'crawl-sitemap-lastmod',
  'crawl-sitemap-non-200',
  'crawl-sitemap-non-canonical',
  'crawl-sitemap-orphan-urls',
  'crawl-sitemap-size-limit',
  'crawl-sitemap-url-limit',
  'eeat-nap-consistency',
  'geo-agents-md',
  'geo-llms-txt',
  'geo-markdown-page',
  'geo-markdown-response',
  'geo-well-known',
  'i18n-hreflang',
  'i18n-hreflang-incoming-invalid',
  'i18n-hreflang-lang-mismatch',
  'i18n-hreflang-to-broken',
  'i18n-hreflang-to-redirect',
  'i18n-hreflang-x-default-missing',
  'images-broken',
  'images-modern-format',
  'images-oversized-delivery',
  'images-responsive',
  'images-size',
  'js-failed-requests',
  'links-avoidable-redirect',
  'links-broken-internal',
  'links-chrome-inbound',
  'links-depth',
  'links-external-redirect',
  'links-external-valid',
  'links-inbound-all-nofollow',
  'links-inbound-anchor-text',
  'links-inbound-low-quality',
  'links-inbound-mixed-follow',
  'links-nofollow-internal',
  'links-orphan-pages',
  'links-redirect-chains',
  'links-unreachable-pages',
  'links-weak-inbound',
  'mobile-separate-urls',
  'perf-download-weight',
  'redirect-broken',
  'redirect-resource-once',
  'redirect-type',
  'schema-entity-conflict',
  'schema-entity-dangling',
  'schema-entity-split',
  'schema-entity-type-drift',
  'security-https-redirect',
  'social-duplicate-og',
  'social-og-image-reachable',
  'technical-404-page',
  'technical-amp-pairing',
  'technical-sitemap-exists',
  'technical-sitemap-valid',
  'technical-www-redirect',
]);

/**
 * Rules that read the site on a few pages only, and judge every other page while
 * the crawl runs. Most ask where a canonical that names another page leads
 * (`canonicalOfAnotherPage`): a page with one is no search result, unless that
 * address is dead. The two about legal texts ask what the crawl found on the one
 * page the footer links for all of them (`legalHubLink`).
 *
 * The site decides only whether these measure the page. What they say of a page
 * they measure, its own HTML decides.
 */
export const SITE_ON_SOME_PAGES: ReadonlySet<string> = new Set<string>([
  'content-description-pixel-width',
  'content-keyword-stuffing',
  'content-title-pixel-width',
  'content-word-count',
  'core-description-length',
  'core-description-present',
  'eeat-about-page',
  'eeat-contact-page',
  'eeat-editorial-policy',
  'eeat-privacy-policy',
  'eeat-terms-of-service',
  'geo-content-structure',
  'geo-semantic-html',
  'schema-article-missing',
  'schema-breadcrumb',
  'schema-present',
]);

/** Thrown to a rule that reads site data before there is any */
export class SiteDataNotReady extends Error {
  constructor(field: string) {
    super(`context.${field} is not known until the crawl is over`);
    this.name = 'SiteDataNotReady';
  }
}

const TOUCHED = Symbol('touched');
type Watched = AuditContext & { [TOUCHED]?: boolean };

/**
 * Views of one page for the rules that run during the crawl. Each call makes
 * a view for one rule, so rules that run side by side are told apart.
 */
export function pageOnlyViews(context: AuditContext): () => { view: AuditContext; touchedSite: () => boolean } {
  const base = Object.create(context) as Watched;
  for (const field of SITE_FIELDS) {
    Object.defineProperty(base, field, {
      enumerable: true,
      configurable: true,
      get(this: Watched) {
        // Noted before it throws: a rule that catches errors is still caught
        this[TOUCHED] = true;
        throw new SiteDataNotReady(field);
      },
    });
  }
  return () => {
    const view = Object.create(base) as Watched;
    Object.defineProperty(view, TOUCHED, { value: false, writable: true });
    return { view, touchedSite: () => view[TOUCHED] === true };
  };
}
