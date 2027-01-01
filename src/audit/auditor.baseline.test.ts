/**
 * Scoring baseline.
 *
 * Pins the exact scores and counts a fixed page produces through every
 * category with the network stubbed. It exists so engine plumbing changes
 * (cancellation, progress, injection seams) can prove they did not move a
 * single number. If a rule change moves these on purpose, update the
 * expected values in the same commit and say why.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Auditor } from './auditor.js';
import { isNotMeasured } from '../rules/define-rule.js';

export const BASELINE_URL = 'https://baseline.test/';

export const BASELINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Baseline Fixture — a page for pinning scores</title>
  <meta name="description" content="A fixture page with enough structure to exercise most rules: links, images, structured data and social tags.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="${BASELINE_URL}">
  <meta property="og:title" content="Baseline Fixture">
  <meta property="og:description" content="Fixture page for the scoring baseline.">
  <meta property="og:image" content="${BASELINE_URL}og.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"Baseline Fixture","url":"${BASELINE_URL}"}</script>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/contact">Contact</a></nav></header>
  <main>
    <h1>Baseline Fixture</h1>
    <p>This page exists to pin the audit engine's scoring. It has a few paragraphs of ordinary prose so the content rules have something to measure, a couple of images, an internal link or two and one external link.</p>
    <h2>Section one</h2>
    <p>More prose here. Nothing on this page changes between runs, and the network is stubbed, so every number the audit produces is a function of the engine alone.</p>
    <img src="/hero.jpg" alt="A hero image" width="800" height="400">
    <img src="/decor.png">
    <p>Read the <a href="https://example.org/reference" rel="noopener">reference</a> or go <a href="/about">about</a>.</p>
    <h2>Section two</h2>
    <ul><li>One</li><li>Two</li><li>Three</li></ul>
  </main>
  <footer><a href="/privacy">Privacy</a> © Baseline</footer>
</body>
</html>`;

const ROBOTS = `User-agent: *\nAllow: /\nSitemap: ${BASELINE_URL}sitemap.xml\n`;
const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${BASELINE_URL}</loc></url><url><loc>${BASELINE_URL}about</loc></url></urlset>`;

/** Deterministic network: the page, its robots.txt and sitemap; everything else 404 */
export function makeBaselineFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    const headers = { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY' };
    if (url === BASELINE_URL || url === `${BASELINE_URL}about` || url === `${BASELINE_URL}contact`) {
      return new Response(method === 'HEAD' ? null : BASELINE_HTML, { status: 200, headers });
    }
    if (url === `${BASELINE_URL}robots.txt`) {
      return new Response(ROBOTS, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (url === `${BASELINE_URL}sitemap.xml`) {
      return new Response(SITEMAP, { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    return new Response(null, { status: 404 });
  });
}

/**
 * Category id → [score, pass, warn, fail, notMeasured]
 *
 * `core` moved 98 → 99 in 5.0.0, when the five presence checks went from
 * weight 1 to 10-25. The fixture has a title, description, h1, viewport and
 * canonical, so weighting them properly raises its score — which is the
 * direction the change is meant to move a well-formed page.
 *
 * Coverage rules that pass on this fixture add passes in content, a11y,
 * perf, security, technical, and eeat. Crawl-only rules stay unmeasured.
 * Origin probes that 404 (AGENTS.md, agent manifests, Markdown) add geo
 * warnings. The overall score is re-pinned when those counts move it.
 *
 * Five cross-page rules (core-title-unique, content-duplicate-description,
 * -exact, -near, crawl-sitemap-orphan-urls) are unmeasured on a single page
 * since they have nothing to compare it with: one pass leaves core and crawl,
 * three leave content, whose score drops 97 -> 96 because those passes were
 * claims about pages never seen.
 *
 * a11y-color-contrast (no inline colours on the fixture) and
 * eeat-author-expertise (no author) report not measured instead of a pass and
 * a "not applicable" warn: a11y keeps 98, eeat rises 87 -> 90.
 */
// Not measured +1 in technical, crawl, mobile and js: the advisory rules
// technical-amp-pairing, crawl-indexable-not-in-sitemap, mobile-separate-urls
// and js-ajax-crawling-scheme find nothing to grade on the fixture. No score moves.
const EXPECTED_CATEGORIES: Record<string, [number, number, number, number, number]> = {
  // Not measured 1 -> 3: core-unavailable-after and core-obsolete-robots-directives
  // (advisory) find no directive to grade on the fixture. The score does not move.
  // Passes 21 -> 19: core-canonical-loop and core-canonical-header became
  // advisory, so their passes are counted apart. The score does not move.
  // Not measured 3 -> 4: core-preview-directives (advisory) finds no preview
  // directive either.
  // Passes 19 -> 18: core-title-length became advisory (it counts words now,
  // and the score never read it). The score does not move.
  // Warnings 1 -> 0: core-description-length became advisory with no default
  // floor; the fixture's 108-character description warned under the old 120.
  core: [99, 18, 0, 1, 4],
  technical: [99, 17, 0, 1, 1],
  // Not measured 8 -> 10: perf-unused-js and perf-unused-css need a render. No score moves.
  // 90 -> 91, a warning to not measured: perf-http2 is judged only on a run
  // with a render, and the fixture is not rendered (reason not-requested).
  // Not measured 11 -> 13: perf-lcp-subparts and perf-cls-unsized-image
  // (advisory) need a render. No score moves.
  // Not measured 13 -> 16: perf-download-weight, perf-private-static-cache and
  // perf-preconnect-unused (advisory) read the render's network facts. No score moves.
  // Passes 15 -> 14: perf-js-file-size became advisory, and the new
  // perf-inline-css-size is advisory too. No score moves.
  // 91 -> 95, two warnings to not measured: without a render nothing says which
  // image is the LCP element (perf-lcp-hints), and a fixture sent without
  // compression is perf-text-compression's finding alone (perf-brotli).
  // 95 -> 94, a pass to not measured: the fixture's HTML declares no font but
  // links a stylesheet nobody read, so perf-font-loading no longer says the
  // page has none.
  // 94 -> 97, a warning to a pass: the fixture is under 2 KB, so sending it
  // compressed would save next to nothing.
  perf: [97, 14, 1, 0, 19],
  // 97 -> 78: links-broken-internal weighs 15 instead of 1, as a broken image
  // does, and the fixture has a broken link.
  links: [78, 17, 1, 1, 9],
  // Not measured 0 -> 1: images-oversized-delivery needs a render. No score moves.
  // 1 -> 2: images-loaded-not-shown (advisory) needs a render too.
  // 59 -> 60, a warning to not measured: images-size reads real byte sizes, and
  // the stub answers 404 for every image.
  images: [60, 8, 3, 2, 3],
  // 78 -> 80, fails 3 -> 2: security-x-content-type-options became advisory
  // (the fixture sends no nosniff), so its failure no longer counts.
  // 80 -> 79, passes 15 -> 14: security-x-frame-options became advisory, and
  // its pass (the fixture sends DENY) no longer counts.
  // Passes 14 -> 13: security-external-links became advisory (the fixture's
  // external link has rel="noopener"). The score does not move.
  // 79 -> 85, a warning and a failure fewer: security-ssl-expiry and
  // security-ssl-protocol became advisory (both read the HSTS header, which
  // security-hsts scores).
  // Not measured 2 -> 5: both are scored again and read the certificate, which
  // the stubbed network does not have; security-hsts-directives (advisory) has
  // no HSTS header to read. The score does not move.
  security: [85, 13, 5, 1, 5],
  // Not measured 18 -> 20: crawl-hreflang-target-canonicalized needs a crawl and
  // crawl-sitemap-hreflang finds no sitemap alternates (both advisory). No score moves.
  crawl: [99, 20, 1, 0, 20],
  // 92 -> 98, a warning to not measured: schema-required-fields has no
  // requirement for a WebPage.
  // Passes 13 -> 12: schema-entity-id became advisory.
  // Not measured 5 -> 6: schema-article-missing (advisory) asks nothing of a
  // page that is not an article.
  schema: [98, 12, 1, 0, 7],
  // Not measured 1 -> 11: the ten a11y-axe-* rules need a render. No score moves.
  // Pass to not measured: a11y-touch-targets needs a render. No score moves.
  a11y: [98, 33, 1, 0, 12],
  // Passes 20 -> 19: content-heading-hierarchy became advisory (it repeats
  // a11y-heading-order). No score moves.
  // 96 -> 95, passes 19 -> 17: content-text-html-ratio and
  // content-title-same-as-h1 became advisory.
  content: [95, 17, 0, 1, 6],
  // 61 -> 63: social-og-image-size now compares declared with real dimensions,
  // and the fixture declares none, so its "missing dimensions" warning became
  // not measured. social-duplicate-og (advisory) is not measured on one page.
  // 63 -> 71: social-og-url-canonical is not applicable without an og:url
  // (social-og-url fails that once), so fails 2 -> 1 and not measured 2 -> 3.
  // 71 -> 75, a warning to not measured: only an article needs share buttons.
  // 75 -> 41, fails 1 -> 2: social-og-image-reachable is scored, and the
  // fixture's share image does not load.
  social: [41, 4, 1, 2, 4],
  // 90 -> 100, two warnings to not measured: the fixture is not an article, so
  // eeat-author-byline and eeat-content-dates ask nothing of it.
  // Passes 12 -> 10: eeat-trust-signals and eeat-ymyl-detection became advisory
  // (neither can warn).
  // Passes 10 -> 9: eeat-disclaimers became advisory
  // Passes 9 -> 7, not measured 4 -> 6: eeat-terms-of-service asks pages with a
  // shop or accounts, eeat-editorial-policy the articles of a publication.
  eeat: [100, 7, 0, 0, 6],
  // Passes 14 -> 13: url-http-https-duplicate became advisory (it repeats
  // security-https-redirect). No score moves.
  url: [100, 13, 0, 0, 0],
  // 90 -> 100, a warning to not measured: mobile-font-size needs a render.
  // Pass to not measured: mobile-horizontal-scroll needs one too when the HTML
  // fixes nothing wider than a phone. No score moves.
  mobile: [100, 5, 0, 0, 8],
  // Not measured 1 -> 2: i18n-hreflang-region (advisory) has no hreflang to read.
  // Passes 12 -> 11: i18n-hreflang-x-default became advisory.
  i18n: [100, 11, 0, 0, 2],
  legal: [100, 1, 0, 0, 0],
  js: [100, 3, 0, 0, 14],
  // Passes 8 -> 7: redirect-resource became advisory (security-mixed-content scores it).
  // Not measured 3 -> 4: redirect-resource-once (advisory) has no answer about the page's files. No score moves.
  redirect: [100, 7, 0, 0, 4],
  htmlval: [100, 11, 0, 0, 0],
  // Passes 8 -> 7: geo-noai-signals became advisory.
  // 81 -> 92, a warning to a pass: geo-semantic-html finds nothing missing, as
  // the fixture is not an article.
  geo: [92, 8, 4, 0, 0],
};
// 93 -> 90 with the two weights above; 90 -> 91 with the perf warning gone
const EXPECTED_OVERALL = 91;

describe('scoring baseline', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', makeBaselineFetch());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces the pinned scores for the fixture page', async () => {
    const auditor = new Auditor({ measureCwv: false });
    const result = await auditor.audit(BASELINE_URL);

    const actual: Record<string, [number, number, number, number, number]> = {};
    for (const category of result.categoryResults) {
      actual[category.categoryId] = [
        category.score,
        category.passCount,
        category.warnCount,
        category.failCount,
        category.results.filter(isNotMeasured).length,
      ];
    }

    expect(actual).toEqual(EXPECTED_CATEGORIES);
    expect(result.overallScore).toBe(EXPECTED_OVERALL);
  }, 30_000);
});
