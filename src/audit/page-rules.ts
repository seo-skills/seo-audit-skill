/**
 * What each rule speaks of: the content of a page, the screen a visitor sees,
 * or the answer.
 *
 * Some answers are no page of the site (`pages/no-page.ts` decides which). Two
 * kinds of them a visitor still uses: a sign-in form that answered in place of
 * a page, and an error shown with status 200. Nobody searches for either, so
 * a title, a canonical or an author is not asked of them. A field without a
 * label or a password sent in the address is as real there as anywhere, and a
 * sign-in form is often met nowhere else in an audit. The other kinds show
 * nothing: the body of a redirect, a feed, a document that only sends the
 * browser on, the file that proves who owns the site.
 *
 * Every rule is in one of the three lists, and `page-rules.test.ts` fails for
 * a new one that is in none:
 *
 * - `CONTENT_RULES`: what search engines, assistants and readers need of a
 *   page that is meant to be found.
 * - `SCREEN_RULES`: what goes wrong for somebody who has the document open.
 * - `ANSWER_RULES`: the status and redirects, the headers, how it is cached
 *   and how fast it came, its links, what it declares to search engines. One
 *   of them reports what is wrong with the answer, such as
 *   `technical-soft-404` or `redirect-meta-refresh`.
 */
import type { NoPage } from '../pages/no-page-messages.js';

const idsOf = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

/** Asked of a page alone */
export const CONTENT_RULES = idsOf(`
  core-title-present core-title-length core-description-present core-description-length core-canonical-present core-h1-present core-h1-single
  core-title-unique
  technical-url-structure technical-empty-html
  links-internal-present links-dead-end-pages
  images-figure-captions images-filename-quality images-background-seo
  schema-present schema-valid schema-type schema-required-fields schema-article schema-article-missing schema-breadcrumb schema-faq
  schema-local-business schema-organization schema-product schema-review schema-video schema-website-search schema-entity-id schema-rating-scope
  schema-entity-conflict schema-entity-dangling schema-entity-type-drift schema-entity-split schema-main-entity-page schema-google-required
  schema-vocabulary-terms schema-vocabulary-usage schema-vocabulary-values
  social-og-title social-og-description social-og-image social-og-image-size social-twitter-card social-og-url social-og-url-canonical
  social-share-buttons social-profiles social-og-image-reachable social-meta-multiple social-twitter-attribute social-duplicate-og
  social-tags-in-body
  content-word-count content-reading-level content-keyword-stuffing content-article-links content-meta-in-body content-duplicate-description
  content-heading-hierarchy content-heading-length content-heading-unique content-text-html-ratio content-title-same-as-h1
  content-title-same-as-description content-title-pixel-width content-description-pixel-width content-duplicate-exact content-duplicate-near
  content-duplicate-h1 content-stale-copyright content-date-agreement content-hidden-text content-thin-vs-site content-title-pattern
  crawl-indexable-not-in-sitemap
  url-slug-keywords url-stop-words url-uppercase url-underscores url-non-ascii url-length
  mobile-parity-content mobile-parity-title mobile-parity-canonical mobile-parity-structured-data mobile-parity-links
  legal-cookie-consent
  eeat-about-page eeat-affiliate-disclosure eeat-author-byline eeat-author-expertise eeat-citations eeat-contact-page eeat-content-dates
  eeat-disclaimers eeat-editorial-policy eeat-physical-address eeat-privacy-policy eeat-terms-of-service eeat-trust-signals eeat-ymyl-detection
  eeat-geo-meta eeat-nap-consistency
  geo-semantic-html geo-content-structure geo-schema-drift geo-markdown-page
  htmlval-size-limit htmlval-multiple-titles htmlval-multiple-descriptions htmlval-title-outside-head
  js-rendered-title js-rendered-description js-rendered-h1 js-rendered-canonical js-title-modified js-description-modified js-h1-modified
  js-rendered-content js-rendered-links js-blocked-resources js-ssr-check
`);

/** Asked of a page, and of a screen that a visitor meets in place of one */
export const SCREEN_RULES = idsOf(`
  core-viewport-present core-favicon-present
  technical-form-get-method technical-duplicate-gtm technical-duplicate-ga technical-consent-mode
  cwv-lcp cwv-cls cwv-inp cwv-fcp
  perf-lcp-subparts perf-cls-unsized-image perf-download-weight perf-preconnect-unused perf-dom-size perf-css-file-size perf-font-loading
  perf-preconnect perf-render-blocking perf-lazy-above-fold perf-lcp-hints perf-asset-compression perf-asset-cache-policy perf-minify-css
  perf-minify-js perf-page-weight perf-js-file-size perf-inline-css-size perf-video-for-animations perf-legacy-javascript perf-image-encoding
  perf-duplicate-js perf-source-maps perf-unused-js perf-unused-css
  images-alt-present images-alt-quality images-dimensions images-lazy-loading images-modern-format images-size images-responsive
  images-inline-svg-size images-picture-element images-alt-length images-oversized-delivery images-loaded-not-shown
  content-broken-html content-mojibake content-unrendered-markup content-placeholder-text
  a11y-aria-labels a11y-color-contrast a11y-focus-visible a11y-form-labels a11y-heading-order a11y-landmark-regions a11y-link-text a11y-skip-link
  a11y-table-headers a11y-touch-targets a11y-video-captions a11y-zoom-disabled a11y-iframe-title a11y-object-alt a11y-empty-heading
  a11y-input-image-alt a11y-main-landmark a11y-list-structure a11y-duplicate-id a11y-tabindex-positive a11y-accesskey-unique
  a11y-form-multiple-labels a11y-aria-valid a11y-aria-hidden-focusable a11y-svg-img-alt a11y-presentation-role-conflict a11y-valid-lang-element
  a11y-redundant-alt a11y-table-caption a11y-identical-links-purpose a11y-label-name-mismatch a11y-button-name a11y-autocomplete
  a11y-xml-lang-mismatch a11y-aria-hidden-body a11y-aria-required a11y-axe-names a11y-axe-landmarks a11y-axe-keyboard a11y-axe-tables
  a11y-axe-lists a11y-axe-media a11y-axe-frames a11y-axe-aria a11y-axe-language a11y-axe-other
  i18n-lang-attribute
  mobile-font-size mobile-horizontal-scroll mobile-interstitials mobile-viewport-width mobile-multiple-viewports mobile-image-maps
  mobile-viewport-content
  htmlval-missing-doctype htmlval-missing-charset htmlval-invalid-head htmlval-noscript-in-head htmlval-multiple-heads htmlval-lorem-ipsum
  htmlval-base-url htmlval-body-structure
  js-console-errors js-failed-requests js-document-write
`);

/** Asked of every answer below 400 */
export const ANSWER_RULES = idsOf(`
  core-canonical-valid core-canonical-header core-nosnippet core-robots-meta core-canonical-conflicting core-canonical-to-homepage
  core-canonical-http-mismatch core-canonical-loop core-canonical-to-noindex core-canonical-outside-head core-canonical-attributes
  core-canonical-multiple core-canonical-external core-robots-directive-mismatch core-unavailable-after core-obsolete-robots-directives
  core-canonical-fragment core-preview-directives
  technical-robots-txt-exists technical-robots-txt-valid technical-robots-txt-redirects technical-sitemap-exists technical-sitemap-valid
  technical-trailing-slash technical-www-redirect technical-404-page technical-soft-404 technical-server-error technical-4xx-non-404
  technical-timeout technical-bad-content-type technical-amp-pairing
  cwv-ttfb
  perf-private-static-cache perf-text-compression perf-brotli perf-cache-policy perf-response-time perf-http2
  links-broken-internal links-external-valid links-external-redirect links-nofollow-appropriate links-anchor-text links-depth
  links-https-downgrade links-external-count links-invalid links-malformed-href links-tel-mailto links-redirect-chains links-avoidable-redirect
  links-orphan-pages links-localhost links-local-file links-broken-fragment links-excessive links-onclick links-whitespace-href
  links-non-http-protocol links-inbound-all-nofollow links-inbound-mixed-follow links-inbound-low-quality links-inbound-anchor-text
  links-nofollow-internal links-weak-inbound links-chrome-inbound links-unreachable-pages
  images-broken
  security-https security-https-redirect security-hsts security-csp security-x-frame-options security-x-content-type-options
  security-external-links security-form-https security-mixed-content security-permissions-policy security-referrer-policy security-leaked-secrets
  security-password-http security-protocol-relative security-ssl-expiry security-ssl-protocol security-hsts-directives security-cookie-flags
  security-cookie-lifetime security-coop security-csp-xss security-info-disclosure security-paste-blocking security-trusted-types security-sri
  security-obfuscated-script security-brand-impersonation
  content-mime-type
  i18n-hreflang i18n-hreflang-return-links i18n-hreflang-to-noindex i18n-hreflang-to-non-canonical i18n-hreflang-to-broken
  i18n-hreflang-to-redirect i18n-hreflang-conflicting i18n-hreflang-relative-url i18n-hreflang-x-default i18n-hreflang-x-default-missing
  i18n-hreflang-lang-mismatch i18n-hreflang-multiple-methods i18n-hreflang-incoming-invalid i18n-hreflang-region
  crawl-schema-noindex-conflict crawl-pagination-canonical crawl-sitemap-domain crawl-noindex-in-sitemap crawl-indexability-conflict
  crawl-canonical-redirect crawl-sitemap-url-limit crawl-sitemap-size-limit crawl-sitemap-duplicate-urls crawl-sitemap-orphan-urls
  crawl-blocked-resources crawl-blocked-images crawl-crawl-delay crawl-sitemap-in-robotstxt crawl-pagination-broken crawl-pagination-loop
  crawl-pagination-sequence crawl-pagination-noindex crawl-pagination-orphaned crawl-sitemap-lastmod crawl-sitemap-hreflang
  crawl-pagination-isolated crawl-sitemap-non-200 crawl-sitemap-non-canonical crawl-sitemap-disallowed crawl-sitemap-cross-duplicates
  crawl-canonical-to-noindex crawl-canonical-to-disallowed crawl-canonical-chain crawl-canonical-loop crawl-hreflang-to-noindex
  crawl-hreflang-to-disallowed crawl-hreflang-disallowed-target crawl-hreflang-incoming-conflict crawl-hreflang-reciprocity
  crawl-hreflang-target-canonicalized crawl-isolated-url crawl-canonical-form-drift crawl-sitemap-date-drift crawl-pdf-size
  url-double-slash url-spaces url-repetitive-path url-parameters url-session-ids url-tracking-params url-internal-search url-http-https-duplicate
  url-parameter-order
  mobile-separate-urls
  redirect-meta-refresh redirect-javascript redirect-http-refresh redirect-loop redirect-type redirect-broken redirect-resource
  redirect-case-normalization redirect-resource-broken redirect-resource-loop redirect-resource-chain redirect-resource-once
  geo-ai-bot-access geo-llms-txt geo-content-signals geo-noai-signals geo-agents-md geo-well-known geo-rsl-license geo-markdown-response
  geo-pay-per-crawl
  js-canonical-mismatch js-noindex-mismatch js-ajax-crawling-scheme
`);

/** The kinds of answer that are no page and still a screen somebody uses */
const SCREENS: ReadonlySet<NoPage['kind']> = new Set(['sign-in', 'error-screen']);

/** Whether a rule has a question for an answer of this kind */
export function isAskedOf(ruleId: string, kind: NoPage['kind']): boolean {
  return !CONTENT_RULES.has(ruleId) && (!SCREEN_RULES.has(ruleId) || SCREENS.has(kind));
}
