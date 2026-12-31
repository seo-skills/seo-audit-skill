# SEOmator Audit Rules Reference

<!-- Updated: 2026-12-31 -->

SEOmator ships **425 rules across 20 weighted categories**. Category weights
sum to exactly 100. Each rule returns `pass` (100), `warn` (50), or `fail` (0);
the category score is the average of its rule results weighted by each rule's
declared `weight`, and the overall score is the weighted average of category
scores.

A check whose input could not be measured (for example Core Web Vitals without
`--cwv`) is reported with weight 0, so it appears in the report but affects
neither side of the average. An advisory rule (a new check, or a note that is
never scored) is reported and marked, and counts toward no score either.

## Categories & Weights

| Category ID | Name | Weight | Rules | Covers |
|-------------|------|--------|-------|--------|
| `core` | Core | 11% | 28 | Title, meta description, canonical, viewport, favicon, H1, robots directives |
| `perf` | Performance | 10% | 36 | LCP, INP, CLS, TTFB, FCP, render-blocking resources, compression |
| `links` | Links | 8% | 31 | Broken links, anchor text, internal linking, nofollow; click depth and inbound links need `--crawl` |
| `images` | Images | 8% | 16 | Alt text, dimensions, lazy loading, WebP/AVIF, srcset, file size |
| `security` | Security | 8% | 27 | HTTPS, HSTS, CSP, X-Frame-Options, mixed content, SSL, leaked secrets, cookie flags |
| `technical` | Technical SEO | 7% | 20 | robots.txt, sitemap, URL hygiene, www redirect, custom 404, trailing slash |
| `crawl` | Crawlability | 5% | 41 | noindex, robots directives, sitemap coverage, lastmod quality, canonical chains, pagination, hreflang targets |
| `schema` | Structured Data | 5% | 25 | JSON-LD presence/validity, required fields, entity links between pages |
| `content` | Content | 5% | 27 | Word count, thin content, readability, duplicate content |
| `js` | JavaScript Rendering | 5% | 17 | CSR vs SSR, rendered-DOM diff, JS-dependent content, console errors, failed requests |
| `a11y` | Accessibility | 7% | 46 | ARIA, contrast, form labels, skip links, focus management, touch targets, duplicate IDs |
| `social` | Social | 3% | 14 | Open Graph, Twitter Card, og:image validity |
| `eeat` | E-E-A-T | 3% | 16 | Author bylines, dates, about/contact pages, external citations |
| `url` | URL Structure | 3% | 15 | Lowercase, hyphens, length, parameters, session IDs |
| `redirect` | Redirects | 3% | 12 | Chains, loops, 302-vs-301, meta refresh |
| `mobile` | Mobile | 2% | 13 | Viewport, font sizes, horizontal scroll, interstitials, mobile-first parity (content, title, canonical, structured data, links) |
| `i18n` | Internationalization | 2% | 15 | hreflang validity, x-default, lang attributes |
| `htmlval` | HTML Validation | 2% | 12 | DOCTYPE, charset, head structure, duplicate titles and descriptions, document size |
| `geo` | AI/GEO Readiness | 2% | 13 | AI crawler access, llms.txt, citability structure |
| `legal` | Legal Compliance | 1% | 1 | Cookie consent |

## Rule ID Convention

Rule IDs follow `<category>-<descriptive-name>`, e.g. `core-canonical-conflicting`,
`cwv-lcp`, `security-hsts`, `geo-llms-txt`. IDs are self-describing; the LLM report
format includes the rule message and a fix suggestion alongside each failing rule.

## Score Interpretation

| Overall Score | Grade | Meaning |
|---------------|-------|---------|
| 90–100 | A | Excellent — minor optimizations only |
| 80–89 | B | Good — address warnings |
| 70–79 | C | Fair — several issues to fix |
| 50–69 | D | Needs work — priority fixes required |
| <50 | F | Poor — critical issues to resolve |

## Listing Rules at Runtime

The authoritative rule list lives in the installed package. To enumerate rules for a
category, run `seomator explain --list <category>` (`seomator explain <rule-id>`
says what one rule checks), read the category's `index.ts` in the SEOmator source
(`src/rules/<category>/index.ts`) or run an audit and inspect per-rule results in
`--format json` output: `categoryResults[].rules[]` has one entry per rule that ran,
with the pages it passed, warned and failed on and took no reading on.

## Core Web Vitals Thresholds (used by `perf` rules)

| Metric | Pass | Warn | Fail |
|--------|------|------|------|
| LCP | ≤2.5s | 2.5–4s | >4s |
| INP | ≤200ms | 200–500ms | >500ms |
| CLS | ≤0.1 | 0.1–0.25 | >0.25 |
| TTFB | ≤800ms | 800–1800ms | >1800ms |
| FCP | ≤1.8s | 1.8–3s | >3s |

INP is the sole interactivity metric (FID removed from all Chrome tooling
September 2024). Never reference FID.

**INP is never measured by SEOmator.** It requires real user interaction, which
an automated crawl does not perform, so `cwv-inp` always reports as unmeasured
(weight 0, excluded from scoring). The thresholds above apply only if an INP
value is supplied from field data. For real INP, use CrUX or your own RUM.

## Score Caps

While one of these holds, the overall score stays at or under its ceiling whatever the
categories average, so fix it first. A crawl takes only the first two, read from its
start page.

| Condition | Ceiling |
|-----------|---------|
| `noindex` for Google (robots meta tag or `X-Robots-Tag`) | 20 |
| robots.txt disallows the page for Googlebot | 20 |
| No `<title>` and fewer than 20 words of main content | 30 |
| Fewer than 20 words of main content | 49 |
| No `<title>` | 69 |

JSON has it in `scoreCap: { uncappedScore, caps: [{ id, ceiling, reason }] }`, the LLM
report in `<score-cap>`. `--staging` waives the first two for a site kept out of search
on purpose and lists them in `waivedCaps`: that list is what must change at launch.

## Crawling and Indexing Blockers

A fixed list, apart from the points, because each keeps search engines from crawling, indexing or reading something, and
can still be worth almost nothing in the score. It is `<crawl-blockers>` in the LLM report,
"Crawling and Indexing Blockers" in Markdown, `.result.crawlBlockers` in a stored audit's
JSON and `crawlBlockers` in `get_findings`, and absent when none of these holds:

| Id | Condition |
|----|-----------|
| `noindex`, `robots-disallowed` | The first two caps above: the page audited, or a crawl's start page |
| `robots-txt-error` | robots.txt answers 5xx. A 404 is no blocker: without the file everything may be crawled. A 429 can be meant for this audit alone, so it is under not measured |
| `sitemap-not-found` | robots.txt or a sitemap index names a sitemap that is not served, or a web page answers in its place; the others may be fine, and the message names the one. Having no sitemap at all is no blocker |
| `sitemap-unreadable` | A sitemap is there and cannot be read, or breaks off; the message names it. An empty one is no blocker |

A start page that answers 4xx or 5xx is not in it: the audit ends with that error and has no
report. What could not be verified is under not measured, not here.

## Two Orders of Findings

- **Points**: `points` in `seomator report <audit> --format json`, the order of the
  dashboard, the HTML report, `<fix-first>` and "Fix First" in the LLM and Markdown
  reports, and `get_findings` with `sort: "points"`. A `priority` in `[rules.override]`
  moves a rule in it and leaves its points as they are. What the score gains when the rule passes on every page
  it was measured on. While a cap holds, the shown score does not move.
- **Priority**: the order of the issues in the LLM and Markdown reports, and of
  `get_findings` without `sort`. Failures
  before warnings, scored before advisory, then rule weight, category weight and share of
  pages, scaled by a `priority` in `[rules.override]`.

## What a Check Needs to Be Measured

| Checks | Run with |
|--------|----------|
| Core Web Vitals, JavaScript rendering, `js-console-errors`, `js-failed-requests`, axe, unused code | `--render` |
| `mobile-parity-*` | `--render --mobile` |
| Click depth, orphan pages, duplicates, `core-title-unique`, sitemap orphans | `--crawl` |

A check with nothing to grade, such as a JSON-LD validator on a page without JSON-LD,
is also not measured. An audit with `--render` and one without are not like-for-like, nor
are two scored under different models:
[upgrading-to-9.md](https://github.com/seo-skills/seo-audit-skill/blob/main/docs/upgrading-to-9.md).
