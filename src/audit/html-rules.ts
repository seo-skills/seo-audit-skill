/**
 * Rules whose answer the page's own HTML decides, and nothing beside it.
 *
 * A comparison reads this. When the HTML of a page is the same in two audits
 * and such a rule answers differently, the page did not change: the measurement
 * did, with SEOmator's version or its settings. The same cannot be said of a
 * rule that reads the response time, a header, a link's answer, robots.txt, the
 * date, another page or what a browser measured, so none of those is here.
 *
 * What a page is taken for (its status, noindex and canonical) is stored with
 * it, and a comparison checks that it is the same before it reads this list.
 *
 * The rules of `SITE_ON_SOME_PAGES` ask the crawl whether a page is theirs to
 * measure. They stay here: a comparison calls it a change of the measurement only
 * where a page was measured both times.
 *
 * `site-rules.test.ts` runs every rule, looks at what it reads, and fails when
 * a rule is on the wrong side. A rule that is not listed is only not spoken of.
 */

/** Read the HTML as it was served */
const SERVED = `
  a11y-aria-hidden-body a11y-aria-labels a11y-autocomplete a11y-duplicate-id a11y-focus-visible a11y-form-labels a11y-form-multiple-labels
  a11y-landmark-regions a11y-link-text a11y-list-structure a11y-main-landmark a11y-redundant-alt a11y-skip-link a11y-table-caption a11y-table-headers
  a11y-video-captions content-article-links content-broken-html content-date-agreement content-description-pixel-width content-heading-hierarchy
  content-heading-length content-heading-unique content-hidden-text content-keyword-stuffing content-meta-in-body content-mojibake content-reading-level
  content-text-html-ratio content-title-pixel-width content-title-same-as-description content-title-same-as-h1 content-unrendered-markup
  core-canonical-attributes core-canonical-external core-canonical-http-mismatch core-canonical-multiple core-canonical-outside-head
  core-canonical-to-homepage core-canonical-to-noindex core-canonical-valid core-description-length core-description-present core-favicon-present
  core-h1-present core-h1-single core-title-length core-title-present core-viewport-present crawl-pagination-broken crawl-pagination-canonical
  crawl-pagination-loop crawl-pagination-noindex crawl-pagination-orphaned crawl-pagination-sequence crawl-schema-noindex-conflict
  eeat-affiliate-disclosure eeat-author-byline eeat-author-expertise eeat-citations eeat-disclaimers eeat-editorial-policy eeat-geo-meta
  eeat-physical-address eeat-trust-signals eeat-ymyl-detection geo-schema-drift htmlval-base-url htmlval-body-structure
  htmlval-invalid-head htmlval-lorem-ipsum htmlval-missing-doctype htmlval-multiple-descriptions htmlval-multiple-heads htmlval-multiple-titles
  htmlval-noscript-in-head htmlval-size-limit htmlval-title-outside-head i18n-hreflang-conflicting i18n-hreflang-region i18n-hreflang-relative-url
  i18n-hreflang-to-noindex i18n-hreflang-to-non-canonical i18n-hreflang-x-default i18n-lang-attribute images-alt-length images-alt-present
  images-alt-quality images-background-seo images-dimensions images-figure-captions images-filename-quality images-inline-svg-size
  images-picture-element js-ajax-crawling-scheme links-anchor-text links-excessive links-external-count links-https-downgrade links-invalid
  links-local-file links-localhost links-malformed-href links-nofollow-appropriate links-non-http-protocol links-onclick links-tel-mailto
  links-whitespace-href mobile-image-maps mobile-multiple-viewports mobile-viewport-content mobile-viewport-width perf-css-file-size perf-duplicate-js
  perf-inline-css-size perf-js-file-size perf-legacy-javascript perf-preconnect perf-render-blocking perf-video-for-animations redirect-javascript
  redirect-meta-refresh redirect-resource schema-article-missing schema-breadcrumb schema-entity-id schema-faq schema-google-required
  schema-local-business schema-organization schema-present schema-product schema-rating-scope schema-required-fields schema-type schema-valid
  schema-video schema-vocabulary-terms schema-vocabulary-usage schema-vocabulary-values schema-website-search security-brand-impersonation
  security-external-links security-form-https security-https security-leaked-secrets security-mixed-content security-obfuscated-script
  security-password-http security-paste-blocking security-protocol-relative security-sri social-meta-multiple social-og-description social-og-image
  social-og-title social-og-url social-og-url-canonical social-profiles social-share-buttons social-tags-in-body social-twitter-attribute
  social-twitter-card technical-empty-html technical-form-get-method technical-soft-404 technical-trailing-slash technical-url-structure
  url-double-slash url-http-https-duplicate url-internal-search url-non-ascii url-parameter-order url-repetitive-path url-session-ids url-spaces
  url-stop-words url-tracking-params url-underscores url-uppercase
`;

/** Read the DOM a browser made of it too, where the audit rendered the page */
const RENDERED = `
  a11y-button-name content-placeholder-text content-word-count eeat-about-page eeat-contact-page eeat-privacy-policy eeat-terms-of-service geo-content-structure
  geo-semantic-html js-canonical-mismatch js-description-modified js-h1-modified js-noindex-mismatch js-rendered-canonical js-rendered-content
  js-rendered-description js-rendered-h1 js-rendered-links js-rendered-title js-ssr-check js-title-modified links-broken-fragment links-dead-end-pages
  links-internal-present perf-dom-size schema-article schema-review technical-consent-mode technical-duplicate-ga technical-duplicate-gtm
`;

const idsOf = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

export const SERVED_HTML_RULES = idsOf(SERVED);
export const RENDERED_HTML_RULES = idsOf(RENDERED);
