# SEO Audit Rules Reference

> **Type:** Reference

This is the catalog of every check SEOmator runs: **425 rules** across **20 categories**. For each rule it lists the ID, the name reports print, the rule's weight, the result it gives when it finds a problem, and what it checks. Rules that need more than one line also have a details entry below their category table. The rule IDs are the values that `[rules] enable` and `[rules] disable` in `seomator.toml` match.

## How to read this reference

### Rule results

Every rule returns one result for each audited page.

| Status | Score | Effect on the category score |
|--------|------:|------------------------------|
| `pass` | 100 | Counts at the rule's weight |
| `warn` | 50 | Counts at the rule's weight |
| `fail` | 0 | Counts at the rule's weight |
| `not-measured` | none | Weight 0: left out of every average |

A rule reports `not-measured` when its input is missing: the audit skipped the browser render (it runs only with `--cwv`), the check compares pages and the audit was not a crawl, or the page has nothing for the rule to grade. In JSON output such a result still carries `"score": 50`, next to `"weight": 0`, and the weight keeps it out of the score. A rule that throws an error is recorded as `not-measured`, with reason `rule-error`.

### Served HTML and the rendered page

Rules read the HTML the server sends. When the audit renders the page (`--render`), these 21 rules about what a visitor meets read it a second time as the browser shows it, and only when they are about to warn or fail: `a11y-aria-labels`, `a11y-form-labels`, `a11y-landmark-regions`, `a11y-link-text`, `a11y-main-landmark`, `a11y-skip-link`, `a11y-table-caption`, `content-heading-hierarchy`, `content-hidden-text`, `eeat-about-page`, `eeat-contact-page`, `eeat-privacy-policy`, `i18n-lang-attribute`, `images-alt-present`, `images-alt-quality`, `images-figure-captions`, `links-dead-end-pages`, `links-internal-present`, `schema-breadcrumb`, `schema-present` and `social-profiles`. A page that is in order there passes, with a message that starts "Once JavaScript has run". The two schema rules still warn, because no `js-*` rule reports structured data that only a script writes. A render does not count when it is empty, holds less than half of the served text, holds less text and lacks a paragraph of it, or hides the page behind an open dialog. Nor does it count when the browser ended on another address, was answered with an error, or shows an error message, a bot check, a sign-in form or a page whose canonical names another one. In a render that counts, some parts prove nothing: the cookie dialog and any other dialog a script added; a name a script gave to several links, images, tables or navigations alike that says nothing of any of them ("Data table" on every table); and a link name that only says how the link opens ("opens in a new tab"). A fault in a menu or an answer that a script only closed is still reported.

The other rules that read the HTML keep to what the server sends, on purpose: `content-broken-html` and `htmlval-*`, because a browser repairs broken HTML; the `core-*` head tags, `core-h1-present` and `social-og-*`, because the `js-*` rules compare the served and the rendered head, and link previews run no JavaScript; `geo-content-structure` and `geo-semantic-html`, because many AI crawlers run none either; `perf-*`, `images-lazy-loading` and `images-dimensions`, because they judge the first response and the first paint; and `schema-valid`, because the server really sends the faulty value.

**Answers that are no page.** A crawl also holds documents that nobody reads as a page of the site: the body of a redirect (3xx), an error shown with status 200, a sign-in form that a redirect led to (by its address, and by a password field or a form that asks who signs in), an RSS or Atom feed or another XML file sent as `text/html`, a document that only sends the browser on (a refresh of a second or less, or a script in an empty body), and the file that proves to Google who owns the site. The rules that ask for a page's content, or judge the words of its address, are not measured there (reason `not-applicable`), and the message says what the answer is; a single-page audit's score has no ceiling for a missing title or thin content there either, except on an error screen sent with status 200, where the reason names the error. The rules about the answer itself still run: its status and redirects, its headers and security, its links, and its robots, canonical and hreflang tags. A visitor does use two of these answers, the sign-in form and the error screen, so the rules about the screen run on them too: accessibility, forms, layout on a phone, speed, images and the structure of the HTML. Most of these answers are reported once, by `technical-soft-404`, a `redirect-*` rule or `content-mime-type`. For an error, the page needs more than one sign: title and H1 agree, or the text or the description says it too. A page that is only called "404", such as a video, is judged as any other.

To read individual results, filter the JSON report by rule ID. Without `--include-passed` the report lists only what did not pass, and counts passes per rule in `categoryResults[].rules`:

```bash
seomator audit https://example.com --no-save --format json --include-passed \
  | jq '.categoryResults[].results[]
        | select(.ruleId == "core-title-present" or .ruleId == "core-title-unique")
        | {ruleId, status, score, weight, message}'
```

```json
{
  "ruleId": "core-title-present",
  "status": "pass",
  "score": 100,
  "weight": 25,
  "message": "Title tag is present"
}
{
  "ruleId": "core-title-unique",
  "status": "not-measured",
  "score": 50,
  "weight": 0,
  "message": "Title uniqueness needs other pages to compare against - run with --crawl"
}
```

### Rule weight and category weight

- **Rule weight** (the Weight column, 1 to 25) sets how much a rule counts inside its category. The category score is the average of the category's rule scores, each multiplied by its rule weight, rounded to a whole number. In Core, `core-title-present` (weight 25) counts 25 times as much as `core-title-length` (weight 1). In a crawl, the results from every page are pooled before the average is taken.
- **Category weight** (the table under [Categories and weights](#categories-and-weights), summing to 100) sets how much a category counts in the overall score, which is the weighted average of the category scores. A category left out with `-c`, or with every rule switched off by `[rules]` patterns, does not count, and the remaining category weights are rescaled.

Page-level score caps can hold the overall score lower still. See [Score Calculation](#score-calculation).

### Table columns

- **Rule ID**: the identifier used in reports, JSON output and `[rules]` patterns.
- **Name**: the name reports print.
- **Weight**: the rule weight.
- **Severity**: the result the rule gives when its check finds a problem: `warn`, `fail`, or `warn/fail` when it depends on how far the page is off. `pass only` marks a rule that reports a finding without ever lowering the score. `not measured` marks a rule that never scores in an audit.
- **Description**: what the rule checks. A suffix marks a rule that reports `not-measured` unless the audit runs a certain way: `(requires --crawl)`; `(requires render; not measured without --cwv)` for rules that read the browser render, which runs only with `--cwv`; `(requires --cwv --mobile)` for the mobile parity rules, which need that render and a second one at a mobile viewport.

### Rule options

Some rules read thresholds and lists from `seomator.toml`: `warn_threshold` and `fail_threshold` (how alike two pages must be) on `content-duplicate-near`, `include_paginated` and `include_non_indexable` on the duplicate checks, and others. `seomator explain <rule-id>` lists a rule's options with their defaults and prints a block to paste under [`[rule_options]`](./configuration.md#rule_options).

## Categories and weights

| Category | ID | Weight | Covers |
|----------|----|-------:|--------|
| [Core](#core) | `core` | 11% | Meta tags, canonical, H1, indexing directives |
| [Performance](#perf) | `perf` | 10% | Core Web Vitals and performance hints |
| [Links](#links) | `links` | 8% | Internal and external links, anchor text, validation |
| [Images](#images) | `images` | 8% | Alt text, dimensions, lazy loading, optimization |
| [Security](#security) | `security` | 8% | HTTPS, security headers, mixed content, cookie flags |
| [Technical SEO](#technical) | `technical` | 7% | robots.txt, sitemap, status codes, URL structure |
| [Crawlability](#crawl) | `crawl` | 5% | Indexability signals, sitemap conflicts, pagination, sitemap lastmod |
| [Structured Data](#schema) | `schema` | 5% | JSON-LD, microdata and RDFa, Schema.org types |
| [Content](#content) | `content` | 5% | Text quality, readability, headings, duplicates |
| [JavaScript Rendering](#js) | `js` | 5% | Rendered DOM, raw versus rendered differences, console errors |
| [Accessibility](#a11y) | `a11y` | 7% | WCAG checks, ARIA, keyboard navigation |
| [Social](#social) | `social` | 3% | Open Graph, Twitter Cards, social profiles |
| [E-E-A-T](#eeat) | `eeat` | 3% | Experience, Expertise, Authority, Trust signals |
| [URL Structure](#url) | `url` | 3% | Slug keywords, formatting, parameters |
| [Redirects](#redirect) | `redirect` | 3% | Redirect types, chains, loops |
| [Mobile](#mobile) | `mobile` | 2% | Font size, viewport, mobile parity |
| [Internationalization](#i18n) | `i18n` | 2% | Language declarations, hreflang validation |
| [HTML Validation](#htmlval) | `htmlval` | 2% | DOCTYPE, charset, head structure |
| [AI/GEO Readiness](#geo) | `geo` | 2% | Semantic HTML, AI bot access, llms.txt |
| [Legal Compliance](#legal) | `legal` | 1% | Cookie consent |

The ID is the value `-c` takes and the prefix of every rule ID in the category. The five Core Web Vitals rules in Performance are the exception: their IDs start with `cwv-`.

## Rules by category

<a id="core"></a>

### Core (28 rules)

Essential SEO checks for meta tags, canonical URLs, H1 headings, and indexing directives.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `core-title-present` | Title Tag Present | 25 | fail | Checks for a non-empty `<title>`; a `<title>` inside inline SVG does not count. Not asked, like the icon, H1 and other parts of a page for readers, of Google's ownership file (`google….html`) |
| `core-title-length` | Title Tag Length | 1 (advisory) | warn | Warns on a title of two words or fewer; a missing title is `core-title-present`'s finding, and truncation `content-title-pixel-width`'s |
| `core-description-present` | Meta Description Present | 15 | fail | Checks for `<meta name="description">` |
| `core-description-length` | Meta Description Length | 1 (advisory) | warn | Warns on a description over 160 characters, or under a `min_length` you set; a missing one is `core-description-present`'s finding |
| `core-canonical-present` | Canonical URL Present | 10 | fail | Checks for `<link rel="canonical">` |
| `core-canonical-valid` | Canonical URL Valid | 1 | warn/fail | Checks the canonical href is an absolute http(s) URL; a page without a canonical warns |
| `core-viewport-present` | Viewport Meta Tag Present | 20 | fail | Checks for viewport meta tag |
| `core-favicon-present` | Favicon Present | 1 | fail | Checks for favicon link tags |
| `core-h1-present` | H1 Tag Present | 15 | fail | Checks for at least one `<h1>` tag |
| `core-h1-single` | Single H1 Tag | 1 | warn/fail | Validates only one `<h1>` per page |
| `core-canonical-header` | Canonical Header Validation | 7 (advisory, a note) | warn | Notes a mismatch between the HTML canonical and the HTTP Link header; the mismatch is scored by `core-canonical-conflicting` |
| `core-nosnippet` | Nosnippet Directive | 7 | warn | Detects `nosnippet` or `max-snippet:0`; `max-snippet:-1` (no limit) passes |
| `core-robots-meta` | Robots Meta | 5 | warn | Checks for noindex, nofollow, nosnippet and similar directives |
| `core-title-unique` | Title Uniqueness | 5 | warn/fail | Checks titles are unique across crawled pages; a page without a title fails (requires --crawl) |
| `core-canonical-conflicting` | Conflicting Canonical URLs | 8 | fail | Fails when the HTML canonical and the Link header canonical point to different URLs |
| `core-canonical-to-homepage` | Canonical Pointing to Homepage | 6 | fail | Flags deep pages canonicalizing to homepage |
| `core-canonical-http-mismatch` | Canonical Protocol Mismatch | 7 | fail | Detects protocol mismatch between page and canonical |
| `core-canonical-loop` | Canonicalized Page | 7 (advisory, a note) | warn | Notes that the canonical names another URL, so search engines index that URL instead; real loops are `crawl-canonical-loop` |
| `core-canonical-to-noindex` | Canonical and Noindex Conflict | 7 | warn | Warns when a noindex page has a canonical pointing to a different URL |
| `core-canonical-outside-head` | Canonical Outside Head | 8 | fail | Detects `<link rel="canonical">` elements written in the `<body>`; one written in `<head>` after a head break is `htmlval-invalid-head`'s finding |
| `core-canonical-attributes` | Canonical Attributes | 7 | warn/fail | Checks canonical elements carry only `rel` and `href` attributes, `data-*` aside |
| `core-canonical-multiple` | Canonical Declared More Than Once | 6 | warn/fail | Detects multiple canonical elements in the HTML and whether they agree |
| `core-robots-directive-mismatch` | Robots Directive Mismatch | 5 | warn/fail | Checks robots directives in meta tags and the X-Robots-Tag header are consistent |
| `core-canonical-external` | Canonical on Another Host | 1 | warn/fail | A canonical left on a host no search engine reaches fails, one on the hosting platform's own address warns; any other host is reported (legitimate for syndication) |
| `core-unavailable-after` | Unavailable-After Date | 10 (advisory) | warn/fail | Checks robots `unavailable_after` dates: a past date removes the page from search results |
| `core-obsolete-robots-directives` | Obsolete Robots Directives | 2 (advisory) | warn | Flags robots directives no search engine reads any more (`noodp`, `noydir`) |
| `core-canonical-fragment` | Canonical Without Fragment | 5 (advisory) | warn | Checks that the canonical URL has no `#fragment`, which search engines ignore |
| `core-preview-directives` | Search Preview Directives | 2 (advisory) | warn | Lists `max-image-preview`, `max-video-preview`, `notranslate`, `indexifembedded` and `data-nosnippet`; warns only on `max-image-preview:none` |

#### core-title-present
- **What it checks:** A non-empty `<title>` element exists. A `<title>` inside inline SVG does not count. A missing or empty title fails, and so does one that holds only zero-width characters.
- **Fix:** Add `<title>Page Title</title>` in `<head>`

#### core-title-length
- **What it checks:** The title's words, in any script (Japanese, Chinese and Thai titles are split into words without spaces), counted approximately: symbols are not words (`C++` counts as `C`), a hyphen splits a word (`e-commerce` is two), and a one-character Japanese particle such as `の` is not counted, though a longer one such as `から` is. One or two words warns: MDN's `<title>` guidance says to avoid one- or two-word titles, and Google's title-link guidance names vague titles such as "Home". There is no character range. Google sets no limit on a title's length and cuts the title link to fit the device's width, which `content-title-pixel-width` estimates, so a long title passes here. A missing or empty title is not measured (`not-applicable`): `core-title-present` fails it. Advisory
- **Fix:** Name the page's topic, not only the site or a section

#### core-description-present
- **What it checks:** `<meta name="description" content="...">` exists. A noindex page without one is not measured, and neither is one whose canonical names another page, as `content-word-count` says it: no search result shows it.
- **Fix:** Add a compelling meta description summarizing the page

#### core-description-length
- **What it checks:** The meta description's length in characters. Over 160 warns, since search results may cut it; Google sets no limit and cuts by the device's width, which `content-description-pixel-width` estimates. There is no minimum by default: Google's own good examples include 80- and 108-character descriptions. Set `[rule_options."core-description-length"]` `min_length` and `max_length` for a house range; they decide the verdict. A missing or empty description is not measured (`not-applicable`): `core-description-present` fails it. Advisory
- **Fix:** Summarize the page in a sentence or two and put what matters first

#### core-canonical-present
- **What it checks:** `<link rel="canonical" href="...">` exists, or the HTTP `Link` header names a canonical. A tag with an empty `href` fails
- **Fix:** Add a self-referencing canonical URL on every page

#### core-canonical-valid
- **What it checks:** The first canonical `href` parses as an absolute `http:` or `https:` URL. An empty or relative href fails; a page with no canonical warns. The URL is not fetched.

#### core-viewport-present
- **Fix:** Add `<meta name="viewport" content="width=device-width, initial-scale=1">`

#### core-favicon-present
- **What it checks:** A `<link rel="icon">` or `<link rel="shortcut icon">` with a non-empty `href`. A missing element, or one with an empty `href`, fails. `apple-touch-icon` alone does not count, and the message says so.
- **Recommended formats:** .ico (legacy), .svg (modern); add apple-touch-icon for iOS alongside them.

#### core-h1-present / core-h1-single
- **Empty H1:** an H1 whose text is only zero-width characters, as a loading placeholder writes it, is empty. The first H1 with text counts, so an empty one before it does not fail the page. When every H1 is empty and a script writes the text (`v-html`, `v-text`), the rule is not measured without a render.
- **Fix:** Add exactly one descriptive `<h1>` per page representing the main topic. Convert extra H1s to H2.

#### core-canonical-header
- **What it checks:** Compares HTML `<link rel="canonical">` with the HTTP Link header. Advisory: the mismatch is scored once, by `core-canonical-conflicting`; this rule only notes it.
- **Fix:** Use HTML canonical only; reserve Link header for non-HTML resources (PDFs)

#### core-nosnippet
- **Detects:** `nosnippet`, `max-snippet:0` in robots and googlebot meta tags and the X-Robots-Tag header. `max-snippet:-1` means no limit and passes. A directive the header addresses to another crawler (`otherbot: nosnippet`) is not Google's and is left alone. A noindex page has no search result, so a directive there is not measured.
- **Fix:** Remove nosnippet unless needed for sensitive content

#### core-robots-meta
- **Detects:** noindex, nofollow, nosnippet, noimageindex, none in meta tags and X-Robots-Tag. `noarchive` passes: it only hides a cached copy
- **Fix:** Remove restrictive directives unless intentionally blocking search engines

#### core-title-unique
- **What it checks:** Duplicate titles across crawled pages, compared without case or extra whitespace. Every page of a group warns. A page with no title is `core-title-present`'s finding. A URL that only redirects is not compared: it is an address of the page it leads to, and that page is compared once. The same holds for the duplicate content, description, H1 and share-text checks. Two pages of which one names the other in hreflang are one page in two languages or regions, and may share a title; `content-duplicate-description` reads descriptions the same way. An address that redirects is matched under the page it leads to. When an inline script writes the title and the page was not rendered, the message says that the served title was compared. A single-page audit reports it not measured.
- **Fix:** Create unique titles using pattern "Page Topic | Brand Name". The finding says so when the pages are second addresses of one page (`/guide` and `/guide.html`), which need a redirect or a canonical, or are in other languages, which need hreflang

#### core-canonical-conflicting
- **What it checks:** The HTML `<link rel="canonical">` and the canonical in the HTTP `Link` header point to different URLs (each resolved against the page URL, then compared lowercase, without a trailing slash, so a relative tag and an absolute header for the same URL agree). The sitemap is not consulted. Only one source present passes. This rule carries the score for the mismatch; `core-canonical-header` notes it without scoring.
- **Fix:** Ensure all canonical signals agree on the same URL

#### core-canonical-to-homepage
- **What it checks:** Non-homepage pages with canonical pointing to the homepage of the same site. A canonical on another site, or with a query, names no homepage of this one. `/index`, `/index.php` and `/default.aspx` are the homepage too, and so is a page the crawl read the homepage's text on
- **Fix:** Set self-referencing canonical on each page

#### core-canonical-http-mismatch
- **What it checks:** HTTPS page with HTTP canonical URL (or vice versa)
- **Fix:** Serve the page over HTTPS, redirect its `http://` address there, and name the `https://` address as the canonical. An `https://` canonical on a page still served over `http://` is right: move the page, not the canonical

#### core-canonical-loop
- **What it checks:** Whether the canonical points to a URL other than this page (compared lowercase, without a trailing slash, whatever the order of the query parameters). Such a page is canonicalized: search engines index the named URL instead. That is right for a duplicate and wrong for a page that should rank, so the rule is an advisory note and never moves the score. When the canonical is known to redirect, the message says where: back to this page, or to another URL. It does not suggest an address that answers with an error, is noindex or is blocked by robots.txt. `crawl-canonical-loop` follows real loops in a crawl. The id is kept so existing config still applies.
- **Fix:** If this page should be indexed, point its canonical at itself; if it is a duplicate, nothing to do

#### core-canonical-to-noindex
- **What it checks:** This page carries `noindex` (robots or googlebot meta tag, or X-Robots-Tag) and its canonical points to a different URL, so the two signals conflict. A self-referencing canonical passes, also when it lists the query parameters in another order. The target page is not fetched; `crawl-canonical-to-noindex` checks targets in a crawl.
- **Fix:** Remove the noindex so the canonical can take effect, or remove the canonical and keep noindex if the page should stay out of the index

#### core-canonical-outside-head
- **What it checks:** `<link rel="canonical">` elements written in the `<body>`, which search engines ignore entirely. Position is read from the source: a canonical written in `<head>` after an element that closes it early is parsed into `<body>` too, but `htmlval-invalid-head` fails for that break, so this rule passes with `details.afterHeadBreak` instead of charging it again
- **Fix:** Move the canonical element into the `<head>`

#### core-canonical-attributes
- **What it checks:** Canonical elements carrying attributes other than `rel` and `href`. `hreflang`, `lang`, `media`, or `type` change the element's semantics and cause search engines to ignore it (fail); any other extra attribute is superfluous (warn). `data-*` attributes, which frameworks write on every head tag, are not counted
- **Fix:** Simplify the canonical element to only `rel` and `href`; use alternate annotations (e.g. hreflang links) where appropriate

#### core-canonical-multiple
- **What it checks:** More than one `<link rel="canonical">` in the same document. URLs that disagree fail (search engines may ignore the canonical entirely); identical duplicates warn
- **Fix:** Keep a single canonical element pointing at the correct URL

#### core-robots-directive-mismatch
- **What it checks:** Index/follow directives from meta robots tags vs the X-Robots-Tag header. Fails when one location declares index/follow and the other noindex/nofollow (the most restrictive wins); warns when noindex or nofollow is declared in more than one location
- **Fix:** Declare robots directives in one location only and make them agree

#### core-canonical-external
- **What it checks:** A canonical URL on another host. One that no search engine can reach (`localhost`, a private address, a `.local`, `.test` or similar name) fails. The hosting platform's own address of a site served from its domain (`*.myshopify.com`, `*.webflow.io`, `*.vercel.app` and the like) warns. Any other host passes and is named in the message: cross-domain canonicals are the legitimate mechanism for syndication and for consolidating duplicates across owned domains, but the page cedes its ranking signals to the other host. No canonical: not measured
- **Fix:** Point the canonical at the public address; for another host, verify that it is deliberate

#### core-unavailable-after
- **What it checks:** `unavailable_after` in a `robots` or `googlebot` meta tag, or in an X-Robots-Tag header that applies to Google. Dates in RFC 822, RFC 850 and ISO 8601 form are read. A date that has passed fails: Google no longer shows the page, the same outcome as noindex. A date within 30 days warns, a date it cannot read warns, a later date passes with the date in the details. Pages without the directive are not measured. Advisory: reported, not scored yet
- **Fix:** Remove the directive, or move its date, if the page should stay in search results

#### core-obsolete-robots-directives
- **What it checks:** `noodp` and `noydir` in any robots meta tag or X-Robots-Tag. They kept web-directory descriptions out of snippets, and the directories closed years ago. Pages with no robots directives are not measured. Advisory
- **Fix:** Remove them

#### core-canonical-fragment
- **What it checks:** A canonical URL, in the element or the HTTP `Link` header, containing `#`. Search engines drop the fragment, so `/page#section` and a hash-bang `/#!/page` both point at the bare URL. Pages without a canonical are not measured. Advisory
- **Fix:** Point the canonical at a URL without `#`

#### core-preview-directives
- **What it checks:** The robots directives Google reads for the page (the `robots` and `googlebot` meta tags, and X-Robots-Tag lines that are unprefixed or for `googlebot`) and the elements marked `data-nosnippet`. It lists `max-image-preview`, `max-video-preview`, `notranslate`, `indexifembedded` and `data-nosnippet` in the details and passes, except that `max-image-preview:none` warns: Google then shows no image preview, and Discover asks for large images. On a noindex page that directive changes nothing, and it is not measured. Pages with no robots directives for Google and no `data-nosnippet` are not measured. Advisory
- **Fix:** Use `max-image-preview:large` unless the images must stay out of previews

---

<a id="perf"></a>

### Performance (36 rules)

Core Web Vitals measurements and static performance optimization hints.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `cwv-lcp` | Largest Contentful Paint (LCP) | 25 | warn/fail | Largest Contentful Paint: under 2.5s passes, over 4.0s fails. Details name the LCP element, its resource and the four sub-parts (requires render; not measured without --cwv) |
| `cwv-cls` | Cumulative Layout Shift (CLS) | 25 | warn/fail | Cumulative Layout Shift: under 0.1 passes, over 0.25 fails. Details name the element the largest shift moved (requires render; not measured without --cwv) |
| `cwv-inp` | Interaction to Next Paint (INP) | 20 | not measured | Interaction to Next Paint. Not scored: an audit has no real user input, and `--cwv --simulate-interaction` gives an indicative value only |
| `cwv-ttfb` | Time to First Byte (TTFB) | 7 | warn/fail | Time to First Byte: 800ms or less passes, over 1800ms fails (requires render; not measured without --cwv) |
| `cwv-fcp` | First Contentful Paint (FCP) | 15 | warn/fail | First Contentful Paint: under 1.8s passes, over 3.0s fails (requires render; not measured without --cwv) |
| `perf-dom-size` | DOM Size | 15 | warn/fail | Checks DOM node count, depth, and children |
| `perf-css-file-size` | External Stylesheet Count | 10 | warn/fail | External stylesheets the page loads: more than 3 warns, more than 6 fails |
| `perf-font-loading` | Font Loading | 15 | warn/fail | Checks font-display, preload, display=swap |
| `perf-preconnect` | Preconnect Hints | 15 | warn | Checks preconnect to critical third-party origins |
| `perf-render-blocking` | Render-Blocking Resources | 20 | warn/fail | Checks scripts in head without async/defer |
| `perf-lazy-above-fold` | Lazy Loading Above Fold | 15 | warn/fail | Detects lazy loading on above-fold images. With a render, a lazy LCP element fails wherever it sits, and a lazy first image that is not the LCP element warns. Without one, the first large image after the H1 warns when it is lazy |
| `perf-lcp-hints` | LCP Optimization Hints | 10 | warn/fail | Checks that the LCP image is in the initial HTML, not lazy-loaded, and fetched with `fetchpriority="high"`. With a render it judges the element the browser reported; without one it fails only an image that is preloaded at high priority and also lazy, and is otherwise not measured |
| `perf-text-compression` | Text Compression | 8 | warn | Checks the page response is compressed (gzip, br, deflate or zstd); one of 2 KB or less has next to nothing to save and passes |
| `perf-brotli` | Brotli Compression | 5 | warn | Checks for Brotli over gzip for better ratios |
| `perf-cache-policy` | Cache Policy | 7 | warn | Checks the page response for caching headers (Cache-Control, ETag, Last-Modified, Expires); none at all warns |
| `perf-minify-css` | Minify Inline CSS | 5 | warn | Checks inline CSS is minified, and external stylesheets: from their own text when the render collected coverage (comments and whitespace over 5% of the file and over 2 KiB of its download warn), else by size and a missing `.min.` URL marker; without a render, details say external files were not measured |
| `perf-minify-js` | Minify Inline JS | 5 | warn | Checks inline JavaScript is minified, and external scripts: from their own text when the render collected coverage (comments and whitespace over 10% of the file and over 2 KiB of its download warn), else by size and a missing `.min.` URL marker; without a render, details say external files were not measured |
| `perf-unused-js` | Unused JavaScript | 5 (advisory) | warn/fail | Needs `--cwv`. JavaScript each file loads but does not run during load: a file wasting 20 KiB warns, 250 KiB in total fails; top ten listed, first- or third-party |
| `perf-unused-css` | Unused CSS | 5 (advisory) | warn/fail | Needs `--cwv`. CSS no element on the page uses, by stylesheet, with the same thresholds; the message gives the amount and its share of the file |
| `perf-lcp-subparts` | Slowest Part of LCP | 3 (advisory) | warn | Needs `--cwv`. When LCP is 2.5s or more and one sub-part (time to first byte, load delay, load time, render delay) is over 500ms, names the largest |
| `perf-cls-unsized-image` | Layout Shift From an Unsized Image | 3 (advisory) | warn | Needs `--cwv`. When CLS is 0.1 or more, warns if an image without width and height, placed before the elements the largest shift moved, finished loading just before it |
| `perf-download-weight` | Download Size | 3 (advisory) | warn | The total needs `--cwv`. Warns when the page downloads over 4,000 KiB in all, or, without a render too, when the page or one of its scripts or stylesheets is over 2 MB decoded (Googlebot reads the first 2 MB of each file); files loaded by a web worker or in a frame from another site are not counted, and a counted file whose decoded size was not reported leaves it not measured |
| `perf-private-static-cache` | Shared Caching of Static Files | 3 (advisory) | warn | Needs `--cwv`. Warns when the site's own stylesheets, scripts, images or fonts are sent with `Cache-Control: private`, which no CDN or proxy may store; other sites' files and responses also sent `no-store` are left out |
| `perf-preconnect-unused` | Unused Preconnect Hints | 3 (advisory) | warn | Needs `--cwv`. Warns when a `rel=preconnect` hint names an origin the render never requested |
| `perf-asset-cache-policy` | Static Asset Cache Policy | 6 | warn | Per-asset check: static CSS/JS/image/font/media responses can be reused from cache for at least 30 days, by `Cache-Control` max-age or else `Expires` minus `Date`; files sent with `no-cache`, `no-store`, `must-revalidate` or `private` are not judged, except files with a content hash in the name sent with `no-cache` or `must-revalidate` (requires render; not measured without --cwv) |
| `perf-asset-compression` | Text Asset Compression | 6 | warn | Per-asset check: text-based assets over 2KB (decoded size from the render, else content-length) are served with gzip/Brotli (requires render; not measured without --cwv) |
| `perf-image-encoding` | Efficient Image Encoding | 6 | warn/fail | Per-asset check: images transferred over 100KB (warn) or served in legacy BMP/TIFF formats (fail) (requires render; not measured without --cwv) |
| `perf-response-time` | Response Time | 7 | warn/fail | Time to first byte of the page without a render: 800ms or less passes, over 1800ms fails; not measured when a render measured it (`cwv-ttfb` scores it then) |
| `perf-http2` | HTTP/2+ Support | 5 | warn | With `--render`, warns when an origin of the site serves 6 or more of the page's own static files over HTTP/1.1 (a render that reports no protocol reads the `alt-svc` header instead). Not measured without a render (reason `not-requested`) |
| `perf-page-weight` | Page Weight | 8 | warn/fail | Size of the HTML document compressed, as it is downloaded: over 100KB warns, over 300KB fails |
| `perf-js-file-size` | Inline JS Size | 5 (advisory) | warn/fail | Total inline JavaScript in `<script>` tags without `src`: over 50KB warns, over 150KB fails |
| `perf-inline-css-size` | Inline CSS Size | 5 (advisory) | warn/fail | Total CSS in `<style>` elements, in bytes: over 50KB warns, over 100KB fails |
| `perf-video-for-animations` | Video for Animations | 4 | warn | Warns on any GIF image and suggests `<video>`; it cannot tell whether the GIF is animated |
| `perf-legacy-javascript` | Legacy JavaScript | 5 | warn | Detects polyfills and transpiler runtimes modern browsers do not need. A file only named `polyfills` is not reported on an Angular page, where it holds zone.js, nor beside a `nomodule` file `polyfills-es5`, nor as `type="module"` |
| `perf-duplicate-js` | Duplicate JavaScript Libraries | 4 | warn | A known library is not loaded from more than one script URL |
| `perf-source-maps` | Exposed Source Maps | 2 | warn | No sourceMappingURL comment in the site's scripts, no SourceMap header; script files are read with `--render` and not measured without it |

#### Core Web Vitals Thresholds

| Metric | Good | Needs Improvement | Poor |
|--------|------|-------------------|------|
| LCP | < 2.5s | 2.5-4.0s | > 4.0s |
| CLS | < 0.1 | 0.1-0.25 | > 0.25 |
| INP (not scored) | < 200ms | 200-500ms | > 500ms |
| TTFB | ≤ 800ms | 800-1800ms | > 1800ms |
| FCP | < 1.8s | 1.8-3.0s | > 3.0s |

#### cwv-lcp / cwv-cls / cwv-inp / cwv-ttfb / cwv-fcp
- **Measured in a headless Chromium-based browser** through Playwright. Without `--cwv` all five report not measured, and so does any metric the render did not capture.
- **What the render saw.** A collector installed before the page loads describes the LCP element while it is in the page and splits LCP into the four sub-parts web.dev's "Optimize LCP" uses: time to first byte, load delay (until the LCP resource is requested), load time and render delay. A text element has no resource, so its middle two are 0. `cwv-lcp` details carry the element, the resource URL and the parts; `cwv-cls` details name the element the largest shift moved, its score and its time. A warning or failure names the element in the message too.
- **One sample.** Each value is one reading from the network the audit ran on. LCP is read about a second after the page loaded, so an element drawn later is not seen. When the render's first byte was over 1800ms and the audit's own plain request of the page got its answer in 800ms or less, `cwv-ttfb` is not measured and gives both numbers: they cannot both describe the server. A page slow in both is requested once more when the crawl is over, as described under `perf-response-time`. `cwv-fcp`, `cwv-lcp` and `perf-lcp-subparts` are not measured either when the value would be good without that extra wait. A page slow in both measurements, or slow without the wait, keeps its finding.
- **INP is not scored.** An automated audit has no real user input, so `cwv-inp` reports not measured. With `--cwv`, `--simulate-interaction` clicks and scrolls to get an indicative value, which is shown but still not scored; when the browser reports no value for them, the message says that instead of asking for the flag again. Use field data (CrUX or RUM) for INP.
- **Fix LCP:** Optimize largest image, use CDN, preload LCP element
- **Fix CLS:** Set image dimensions, avoid inserting content above existing
- **Fix INP:** Optimize JavaScript, break up long tasks
- **Fix TTFB:** Use CDN, optimize server, enable caching
- **Fix FCP:** Reduce render-blocking resources, inline critical CSS

#### perf-dom-size
- **Thresholds:** more than 800 nodes warns, more than 1,500 fails; nesting deeper than 32 warns, deeper than 48 fails; an element with more than 60 children warns, unless it is a closed drop-down or its own markup hides it (`hidden`, `display:none`). Children that get no box (`script`, `style`, `template`, `noscript`, `link`, `meta`) do not count toward the 60, only toward the nodes. Without a render, HTML that is only a shell scripts fill (as `js-ssr-check` reads it, and with no image) is not measured, reason `needs-render`, unless it is over a limit as it is
- **Fix:** Remove unused elements, use virtualization for long lists

#### perf-css-file-size / perf-inline-css-size / perf-js-file-size
- **Thresholds:** `perf-css-file-size`: more than 3 external stylesheets warns, more than 6 fails; a `media="print"` style, a `disabled` link and a font file linked as a stylesheet (named in the message) are not counted, a style loaded late with `media="print" onload="this.media='all'"` is. `perf-inline-css-size`: CSS in `<style>` elements over 50KB in total warns, over 100KB fails, counted in UTF-8 bytes. `perf-js-file-size`: inline JavaScript (scripts without `src`) over 50KB in total warns, over 150KB fails. Data a framework sends with the page in scripts (React Server Components, React Router, Remix and SvelteKit loaders) is in the total, and is also named apart in the message and as `pageDataBytes`: it cannot move to a file. External script files are not measured.
- **Advisory:** the two inline checks. No public source gives a limit for inline code; web.dev's critical-CSS guidance (under 14 KB compressed, inline sparingly) is about the first view, and the search harm of a heavy HTML file, past the 2 MB Googlebot reads, is `htmlval-size-limit`'s.
- **Fix:** Bundle stylesheets, and move large inline scripts and styles into external files that browsers can cache. For page data, pass fewer fields to client components and return fewer from loaders

#### perf-font-loading
- **What it checks:** `@font-face` rules without `font-display`, Google Fonts stylesheets without a `display` value, font files with no preload, and more than 6 fonts. A font split into files by `unicode-range` counts once for each family, weight and style, because a browser fetches only the files whose characters the page uses; `fontFileCount` in the details counts the files. A `preconnect` to the Google Fonts hosts loads no font and is not judged, and neither is a font embedded in the CSS as a `data:` URI (`embeddedFontFaces`) or a face with no address in its `src`, such as a `local()` fallback: no text waits for it. `font-display: auto` hides the text as a missing value does, and the message says which it is. A preload counts in the HTML or in the HTTP `Link` header. A browser downloads only the fonts a page uses; when too many are declared, `downloadedFontFiles` gives how many a render downloaded.
- **Fix:** Add `font-display: swap`, preload critical fonts, add `&display=swap` to Google Fonts. When only the number of fonts is reported, remove the `@font-face` rules the site does not use

#### perf-preconnect
- **What it checks:** Font, analytics and CDN hosts the page loads from with neither a `preconnect` nor a `dns-prefetch` hint. A host counts when it serves something the first view waits for: a stylesheet, a frame, a script without `async`, `defer` or `type="module"`, or an image larger than an icon that is likely on the first screen. An icon in the footer does not make its host critical.
- **Fix:** Add `<link rel="preconnect" href="...">` for the hosts named

#### perf-render-blocking
- **Fix:** Add `async` for independent scripts, `defer` for scripts needing DOM. A script of a few KB that has to run first, such as one that catches loading errors, goes inline or stays where it is

#### perf-lazy-above-fold
- **What it checks:** Without a render, only what the HTML places on the first screen: the first large image within 300 characters after the H1 (400px wide or more, or with cover, hero or banner in its file name) warns when it is lazy, unless a large image above the H1, outside the menu, loads at once, and so does a first image that spans the full width at the top of the page, when it is named cover, hero or banner or a block right around it has a height of 200px or more (or 25vh) in its style. A full-width background whose height only a stylesheet knows, such as an announcement bar, is not measured. Logos, vector images, icons, images after a video, and images of no written width whose class calls them a `thumb` do not count, nor do images in a dialog and portraits (an `avatar` box, a small box such as `h-12 w-12`). When the large image above the H1 is the lazy one, the finding names that one. An image with both `loading="lazy"` and `fetchpriority="high"` fails. Other lazy images among the first three are not measured, and neither is a page with no image whose HTML is only a shell scripts fill. With a render, the hero is the LCP element the browser reported, so a lazy LCP image fails even when a script inserted it or it sits further down the source, and a lazy first image that is not the LCP element warns.
- **Small images:** With a render, a lazy image drawn at 100px or less on both sides that is not the LCP element, such as an avatar in a menu, is not scored. When no other lazy image is on the first screen the rule is not measured, and `smallLazyImages` names them.
- **Fix:** Remove `loading="lazy"` from above-fold images; add `fetchpriority="high"` to hero image

#### perf-lcp-hints
- **What it checks:** With a render, the LCP element as the browser reported it (tag, `loading`, `fetchpriority`, the image it loaded): a lazy LCP image is left to `perf-lazy-above-fold`, so it is charged once; an LCP image that the initial HTML neither shows nor preloads warns, because the browser finds it only after a script or stylesheet runs, and so does one the HTML names only in CSS (`style`, `<style>`), which the message says; one without `fetchpriority="high"` (on the `<img>` or its preload; for a CSS background, a video poster or an SVG image only the preload can carry it) warns. A preload counts in the HTML (`<link rel="preload" as="image">`, `href` or `imagesrcset`) or in the HTTP `Link` header. The HTML's URLs resolve against the URL that served the page and its `<base href>`, a header's against the URL that served the page. A text LCP element or an inline `data:` image passes. Without a render the LCP element is unknown, so the rule fails only a page that contradicts itself (an image preloaded with `fetchpriority="high"` whose every `<img>` is lazy), passes a page with no image unless its HTML is only a shell scripts fill, and is otherwise not measured. An image that is both lazy and `fetchpriority="high"` is `perf-lazy-above-fold`'s finding.
- **Fix:** Put the LCP image in the HTML as an `<img>` (or preload it), never lazy-load it, and give it `fetchpriority="high"`

#### perf-lcp-subparts
- **What it checks:** When LCP is 2.5s or more (not good, as `cwv-lcp` draws the line), the largest of its four sub-parts, if it is over 500ms (a fifth of the 2.5s budget). Passes a good LCP and a slow one spread evenly; not measured without a render, or when the render did not report the parts (the desktop app when its collector could not be installed, or a page whose LCP image the browser gave no timing for). Advisory: `cwv-lcp` scores the total.
- **Fix:** Time to first byte: it covers the connection as well as the server, so a CDN, caching or a faster server. Load delay: put the LCP image in the HTML or preload it. Load time: a smaller image, better compression, a CDN. Render delay: less render-blocking CSS and JavaScript.

#### perf-cls-unsized-image
- **What it checks:** Only when CLS is 0.1 or more. The Layout Instability API names the nodes a shift moved, not the image that grew, so the rule looks at the images placed before the first moved node (moved text counts, named by the element that holds it): it warns when one of them has no `width` and `height` (or CSS `aspect-ratio`, or a CSS `height` in length units) and finished loading within 500ms before (or 250ms after) the largest shift. An image too low to make it, its height over the screen's less than the shift, is not named. A banner inserted above the content does not make it fire. Not measured without a render, or when the moved elements are no longer in the page. Advisory: `cwv-cls` scores the total.
- **Fix:** Add `width` and `height` attributes, or a CSS `aspect-ratio`, to the image named

#### perf-download-weight
- **What it checks:** The requests the render made, counted by the browser's network layer before any cap on stored rows: warns when the transfer total is over 4,000 KiB (the median Lighthouse's `total-byte-weight` scores against), or when the page's HTML or one of its scripts or stylesheets is over 2 MB once decoded, since Googlebot stops reading a file there (Google Search Central, "Googlebot"; images and video have their own crawlers and limits). Details break the totals out by scripts, stylesheets, fonts and images. Only delivered files (2xx) are judged, so a redirect hop is not. Requests made inside a frame from another site, or by a web worker, run in a separate browser target the render's network count does not see: they are not in the totals, and their scripts and stylesheets are left out of the 2 MB check and counted in `details.uncountedFiles`. A script or stylesheet the count saw but did not size (still arriving when the page was read) cannot be cleared, so the rule is then not measured (`could-not-verify`). Without a render, the scripts and stylesheets the run asked for itself are held to the same 2 MB, and one over it warns; with none over it the rule stays not measured, since what the page downloads in all is not known. Advisory: warns at most.
- **Fix:** Compress and resize images, split or drop unused JavaScript, and keep the HTML and each script or stylesheet under 2 MB decoded

#### perf-private-static-cache
- **What it checks:** The site's own stylesheets, scripts, images and fonts sent with `Cache-Control: private`, which lets only the visitor's browser store them (RFC 9111 §5.2.2.7): a CDN or proxy must fetch them from the origin on every first visit. Other responses (an API answer, the HTML) are left alone, and so are other sites' files (a tracking pixel or an embed is often private on purpose, and its headers are not the site's to change), a response that also says `no-store` (no cache may keep it at all, a choice made on purpose that perf-asset-cache-policy does not judge either), and the qualified form `private="Set-Cookie"`, which keeps only the named field out of shared caches. So are Google tags the site serves through its own address: scripts with no file name under the path that answers `?id=GTM-…`, or that a script with the id `gtm-loader` names. Advisory: warns at most.
- **Fix:** Send files that are the same for every visitor with `Cache-Control: public, max-age=…`

#### perf-preconnect-unused
- **What it checks:** Each `rel=preconnect` hint in the rendered page, against every origin the render started a request to and the origins of the files it received, which include those a web worker or a frame from another site loaded. A hint to an origin the page never requests opens a connection the browser closes unused. If the page reached more origins than the render records (200), the unmatched hints are not measured. It speaks of one load: a late request can be missed on a single page, so look whether the pages that share the template show the same. Advisory: warns at most.
- **Fix:** Remove the hint, or point it at an origin the page loads from early; check its `crossorigin` attribute matches how the files are fetched

#### perf-text-compression / perf-brotli
- **Fix:** Enable gzip or Brotli compression on the server for text resources (HTML, CSS, JS)

#### perf-cache-policy
- **What it checks:** Caching headers on the page's own response. A `Cache-Control` with `max-age`, `s-maxage`, `no-cache` or `no-store` passes, as does an `ETag`, `Last-Modified` or `Expires` header. It warns when there is no caching header, or when `Cache-Control` has none of those directives and no other caching header is sent. An empty `Cache-Control` passes where Vercel answered from its cache: it takes `s-maxage` out of the header it sends on. Static assets are checked by perf-asset-cache-policy.
- **Fix:** Send a `Cache-Control` header with the HTML, or at least `ETag` or `Last-Modified` so browsers can revalidate

#### perf-minify-css / perf-minify-js
- **What it checks:** Inline CSS and JavaScript directly, once there is more than 500 bytes of it: more than 15% whitespace, or block comments over 2% of the JavaScript (counted in each script by itself, and not in the page data a framework sends), warns. With a render that collected coverage (the CLI and the web dashboard), each external stylesheet and script is judged from its own text while the page is in memory: the characters that dropping comments and unneeded whitespace would remove, kept as a count, never the text. A file warns when that is over 10% of a script, or 5% of a stylesheet, and the same share of the bytes the file took to download is over 2 KiB (the floors of Lighthouse's `unminified-javascript` and `unminified-css`, which also scale the saving by the transfer size). A file with no counted transfer size is estimated from the page's ratio of transferred to decoded bytes for its kind. The estimate leaves out renaming, so it errs low. A file over 8 million characters is not read, and with the inline check passing the rule then reports not measured. A render that reported its files but collected no coverage falls back to the heuristic: external files over 2KB by content-length whose URL has no `.min.` marker are flagged, and files that could not be sized leave the rule not measured. Without a render the inline verdict stands and `details.externalNotMeasured` says external files were not measured and why.
- **Fix:** Use build tools (esbuild, terser, cssnano) to minify CSS and JavaScript. The message says how many of the files come from another domain (`otherDomainCount`): those are minified there

#### perf-asset-cache-policy
- **What it checks:** Static assets (stylesheets, scripts, images, fonts, audio and video) seen during the rendered page load that cannot be reused from cache for 30 days, the bar in Chrome's "Use efficient cache lifetimes" guidance. The lifetime follows RFC 9111 §4.2.1: `Cache-Control` max-age when present (it overrides `Expires`), else `Expires` minus the response's `Date`; an `Expires` that is not an HTTP-date (`0`, `-1`, or a number of seconds such as `3600`) counts as already expired, and a file that states no lifetime is listed as "no cache lifetime" (the browser then guesses one from `Last-Modified`). A file sent with `no-cache`, `no-store`, `must-revalidate` or `private` has opted out on purpose and is not judged; details count them in `optedOutCount` (`perf-private-static-cache` names the site's own `private` ones). The exception is a file whose name ends in a hash of its content, as build tools write it (`app-Bbl3T5xM.js`, `main.3f9c1a7e.css`), sent with `no-cache` or `must-revalidate` and neither `no-store` nor `private`: a changed file gets another name, so asking for this one again gains nothing. It is judged by its lifetime like any other file and counted in `hashedRevalidatedCount`. A hash the check does not recognise, one of letters that read like a word for example, leaves the file unjudged. The message says how each listed file stated its lifetime, and how many were added by the CDN (Cloudflare's `/cdn-cgi/` scripts and beacon) or come from another domain, whose headers the site does not set. Not measured without `--cwv`, because per-asset headers come from the render
- **Files of the CDN:** when every file kept too briefly is one Cloudflare adds to the page (`/cdn-cgi/…`, its analytics beacon), the rule is not measured and names them: the site cannot set their headers. With a file of the site or of another domain among them it warns.
- **Not a file:** a request another domain counts a visit with (`/collect?…`, `/pixel/?…`, an image address with a query and no file name, a tag manager's `/a?id=…`) is left out and counted in `measurementRequests`. The site's own files are listed first.
- **Fix:** Serve static assets with `Cache-Control: max-age=2592000` (30 days) or longer, a year with `immutable` for content-hashed URLs; send `no-cache` for files that must be checked on every visit

#### perf-asset-compression
- **What it checks:** Text-based assets (CSS, JS, JSON, XML, SVG) over 2KB observed during render with no gzip/Brotli/deflate/zstd content-encoding, nor one with a shared dictionary (`dcb`, `dcz`). The size is the decoded size the browser counted (CLI and web dashboard), else the content-length header; a file with neither is not judged, and if no other file is flagged the rule reports not measured. A file that took fewer bytes to receive than it holds came compressed, whatever its headers say; for one answered from the browser's cache, which receives no body, the headers alone decide. An address the page asks for more than once counts once. Files of another domain are in the count, and the message says how many they are (`otherDomainCount`). Parts of the browser itself (`chrome-extension://`, its PDF viewer) are left out. Not measured without `--cwv`
- **Fix:** Enable gzip or Brotli compression for text resources; for a file of another domain only whoever runs it can

#### perf-image-encoding
- **What it checks:** Images observed during render: a transferred size over 100KB (content-length header) warns; legacy BMP/TIFF formats fail, since modern equivalents are smaller by an order of magnitude. The pictures of known ad servers are counted apart (`advertImages`) and left to them; for a file of another domain the message names the domain. Not measured without `--cwv`
- **Fix:** Compress oversized images; re-encode BMP/TIFF as WebP or AVIF

#### perf-response-time
- **What it checks:** How long the page's fetch took to get the response headers back, redirects, DNS, connection and TLS included: the quantity web.dev calls time to first byte. Its bands are web.dev's and PageSpeed Insights', the same as `cwv-ttfb`: 800ms or less passes, over 800ms warns, over 1800ms fails. It is one sample from the network the audit ran on, not the field p75 the bands describe, so it can differ between runs. When a render measured TTFB, `cwv-ttfb` scores it and this rule is not measured (`not-applicable`), so a slow server costs points once; a `fail_ci` gate on this rule then passes, so gate `cwv-ttfb` on render runs.
- **Slow pages are timed twice:** A page over 1800ms is requested once more when the crawl is over, one page at a time with nothing else under way and at the crawl's own pace. Answered in 800ms or less then, it is not measured (`could-not-verify`) and the message gives both numbers; otherwise the second reading decides, and both are given. At most 100 pages and two minutes a run; it ends early after five pages in a row that are slow again, and at a host that refuses. The pages are taken from the beginning and the end of the crawl in turn, those over 1800ms first. A page not reached is judged by its one reading, unless another page was fast the second time or got no answer: then the connection was slow, and it is not measured.
- **Fix:** Optimize server processing, enable caching, use CDN

#### perf-http2
- **What it checks:** On a run with `--render`, the protocol each of the page's own static files (stylesheets, scripts, images, fonts from the same site) arrived over. An origin serving 6 or more of them over HTTP/1.1 warns, as Chrome DevTools' "Modern HTTP" insight counts it; localhost and other sites' files are left out. Details give the page's own protocol and the files by protocol. Without a render the rule is not measured with reason `not-requested` ("This run did not render; add --render"): a `fail_ci` gate on it passes and lists the rule in `gate.skipped`. A render that was asked for and failed is `could-not-verify`, and a gate on it exits 1; so is a render that reported no protocol for the page or any of its own static files.
- **Fix:** Enable HTTP/2 or HTTP/3 on the server or CDN that serves the origins named

#### perf-page-weight
- **Thresholds:** the HTML document alone, compressed: over 100KB warns, over 300KB fails. The size is what the render received; without a render, the `Content-Length` of a compressed response; and for a response that gives none, the HTML compressed by the audit: with Brotli when the response came as `br`, else with gzip. The message says which, and `transferMethod` in the details. The uncompressed size is reported and not judged: `htmlval-size-limit` holds it to what Googlebot reads, and `perf-dom-size` judges how much there is to parse. A server that sends the HTML uncompressed is `perf-text-compression`'s finding. Images, scripts and stylesheets are counted in the details but not weighed.
- **Fix:** Move inline scripts, styles and embedded data out of the HTML, or split very long pages. The message picks by what the page holds: under 20% inline scripts and styles (`inlineBytes`), it says to split

#### perf-video-for-animations
- **What it checks:** GIF images referenced by `<img>`, `<source type="image/gif">` or an inline `style`. A GIF behind an image service (`/_next/image?url=…`) counts too; such a service may convert a still one, so the message calls it likely animated, not certainly. An address that asks for another format (`fm=jpg`, `format=baseline-jpeg`, `fm=mp4`), a blurred stand-in (`/m/10x10`) and a spacer of 2 px or less on a side are no GIF to replace. Any GIF warns; the rule cannot tell whether it is animated. A file named in several places of the page counts once, and `gifPlaces` gives the places.
- **Fix:** Convert animated GIFs to `<video>` elements (up to 90% smaller)

---

<a id="links"></a>

### Links (31 rules)

Analyzes internal and external links, anchor text, broken links, and link quality.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `links-broken-internal` | No Broken Internal Links | 15 | fail | Fails on internal links that return 404, 410 or 5xx; not measured when none is broken and some got no answer or refused the check (401, 403) |
| `links-external-valid` | External Links Valid | 1 | warn | Checks external links are accessible |
| `links-external-redirect` | External Links That Redirect | 2 (advisory) | warn | External links whose address redirects, listed with the URL each ends at |
| `links-internal-present` | Internal Links Present | 1 | warn | Checks page has internal links |
| `links-nofollow-appropriate` | Nofollow Used Appropriately | 1 | warn | Paid and user-content links carry `sponsored`, `ugc` or `nofollow` |
| `links-anchor-text` | Descriptive Anchor Text | 1 | warn | Checks for descriptive anchor text; an image link's alt text is its text |
| `links-depth` | Page Depth | 4 | warn/fail | True click distance from the crawl entry point (requires --crawl) |
| `links-dead-end-pages` | No Dead-End Pages | 1 | warn | Checks page has outgoing internal links |
| `links-https-downgrade` | No HTTPS Downgrade Links | 1 | warn | Checks HTTPS pages don't link to HTTP |
| `links-external-count` | External Links Count | 1 | warn | Warns if >100 external links; links to other hosts of the site's own domain and links that open an app (`whatsapp:`) are not counted |
| `links-invalid` | No Invalid Links | 1 | warn | Detects links that lead to no page: empty, `#` (the top of the page), javascript: or malformed hrefs, a misspelt `ttps://` among them; a `#` link with the text of the page's H1 ("you are here"), or the one `#` line of a table of contents, is left out |
| `links-malformed-href` | Malformed Link Addresses | 3 (advisory) | warn | Hrefs the URL parser accepts but that are mistyped: `www.` with no scheme, `http//`, `https:/`, backslashes in the path |
| `links-tel-mailto` | Valid Tel & Mailto Links | 1 | warn | Validates tel: and mailto: link formats; short numbers of 3 to 6 digits are valid, `mailto://` is not |
| `links-redirect-chains` | No Redirect Chains | 1 | warn/fail | Samples up to 20 internal link targets: 1-2 redirect hops warn, 3 or more fail |
| `links-avoidable-redirect` | Internal Links Redirected for URL Form | 2 (advisory) | warn | Internal links whose redirect only changes a trailing slash, letter case or http to https (in a crawl also the query's parameter order); read from the crawl's own checks, else from the status check of every link |
| `links-orphan-pages` | Inbound Internal Links | 6 | fail | No internal page links here (requires --crawl), nor to another form of the page whose canonical names it; one linking page passes, judged by `links-weak-inbound`. The pages that fail are those a crawl read from the sitemap; `crawl-sitemap-orphan-urls` lists every unlinked sitemap URL |
| `links-localhost` | No Localhost Links | 8 | fail | Detects links whose host is localhost, `*.localhost`, 127.0.0.0/8, 0.0.0.0 or ::1, or that use a common dev-server port (:3000, :8080, :5173 and others) on a private host or the site's own domain; the words in a path do not count |
| `links-local-file` | No Local File References | 8 | fail | Detects `file:` URLs, Windows drive paths (`C:\`) and Windows network paths (`\\host\share`) in `href` or `src`; site routes such as `/home/` pass |
| `links-broken-fragment` | No Broken Fragment Links | 6 | warn | Detects #anchor links with no matching ID; not measured where a script of the page answers them |
| `links-excessive` | Reasonable Link Count | 5 | warn/fail | Warns above 1,000 links to other addresses and fails above 3,000; links to places on the page itself (`#install`) are counted apart, in `samePageLinks` |
| `links-onclick` | No Onclick Navigation | 5 | fail | Detects onclick-based navigation with no crawlable href: an `<a>` whose href a crawler can follow passes, and so does a handler whose address another link of the page names |
| `links-whitespace-href` | No Whitespace in Hrefs | 4 | warn | Detects href values of nothing but whitespace; whitespace around an address is advisory |
| `links-non-http-protocol` | No Non-HTTP Protocol Links | 4 | warn | Detects anchor links using protocols other than HTTP(S), tel: or mailto: (e.g. ftp:, file:, intent:) |
| `links-inbound-all-nofollow` | Inbound Links All Nofollow | 2 | warn | Every inbound internal link is nofollow, so no link equity reaches the page (requires --crawl) |
| `links-inbound-mixed-follow` | Mixed Follow/Nofollow Inbound Links | 2 | warn | Page receives both followed and nofollowed internal links, suggesting inconsistent nofollow usage (requires --crawl) |
| `links-inbound-low-quality` | Inbound Links Passing No Link Equity | 3 | warn | Every inbound internal link is nofollow or comes from a page canonicalized elsewhere (requires --crawl) |
| `links-inbound-anchor-text` | Descriptive Inbound Anchor Text | 2 | warn | All followed inbound internal links use generic anchor text like "click here" (requires --crawl) |
| `links-nofollow-internal` | Nofollow On Internal Links | 4 | warn | Same-host links must not carry rel=nofollow, except to an action, a visitor's own page, an address that only passes the visitor on (a temporary redirect) or one robots.txt disallows; paid (`rel=sponsored`) and empty hidden links are left out |
| `links-weak-inbound` | Single Inbound Link | 3 | warn | A non-entry page is linked with a followed link from more than one distinct page (requires --crawl); a noindex page, one whose canonical names another page, an internal search result (`url-internal-search`), or an error shown with status 200 (`technical-soft-404`) is not judged |
| `links-chrome-inbound` | Chrome-Only Inbound Links | 4 | warn | At least one inbound link sits outside nav, header, and footer (requires --crawl) |
| `links-unreachable-pages` | Pages No Click Path Reaches | 3 | warn | Pages that link to this one can be reached by clicking from the start page or the host's home page (requires --crawl). Advisory |

#### links-broken-internal
- **What it checks:** Each distinct internal link target on the page, with fragments stripped and links to the page itself skipped. Each target gets a HEAD request, confirmed with GET when HEAD fails. 404, 410 and 5xx fail, and so do a host name that does not resolve and a refused connection. When none is broken and a target gives no answer (timeout or another network error) or answers another 4xx, such as 401 or 403, the page is not measured (`could-not-verify`): the message says how many could not be verified, and `uncheckedLinks` and `refusedLinks` list them. A mail address Cloudflare hid (`/cdn-cgi/l/email-protection`) is left out while the script that restores it is on the page. In a crawl, a target the crawl already fetched or checked is judged by what that exact URL answered then, following its redirects, with no new request: a page linked as `/b` is judged by `/b`, even when the crawl audited the same page as `/b/`. One that answered 500, 502 or 504 is asked once more, since such an error is often gone a minute later: `answeredOnSecondTry` counts the links that answered then. When the error stays, the message calls it a server error. A link that redirects to a broken address is listed with that address (`finalUrl`). One the crawl saw redirect in a loop is listed in `loopingLinks`, apart from those without an answer: `links-redirect-chains` fails it.
- **Fix:** Update or remove links returning 404. Point to correct destination URLs. Behind a server error, repair the page, not the link.

#### links-external-valid
- **What it checks:** Every external link on the page. The run checks each target once (HEAD, then GET when HEAD fails) before rules run, so a link on many pages is one request. A target that is gone (404, 410, a domain that does not resolve) warns. A 500, 502 or 504 is asked once more after the other links, and the second answer counts. A server error that stays warns on another host of the audited domain. On anybody else's site it is listed as could not verify, since walls against bots answer that way too. A refusal (401, 403, 429, 999) or no answer is also listed as could not verify, never as broken. When no link is broken, a page passes only if every external link on it was answered; otherwise it is not measured (`could-not-verify`). A host name counts as not resolving only when a DNS server says it has no address; a DNS server that fails or does not answer leaves the link as could not verify. When a redirect led to the missing name, the message gives that name: the linked address works. Settled answers are cached for `[external_links] cache_ttl_days`; `audit --refresh` checks again. Options: `max_urls` (2000) and `max_seconds` (300) bound a crawl's checks; a single page gets 30 seconds.
- **Fix:** Fix or remove dead external links.

#### links-external-redirect
- **What it checks:** The same run-wide check of each external target that `links-external-valid` reads, so it sends no request of its own. A target whose answer came from a different URL than the one linked (the request followed one or more redirects) warns, and the details list each link with the URL it ends at and that URL's status; the message names the first. A redirect that only answers this visit does not count: to a sign-in or share form, to the same URL with parameters added, or to the same path with a language in front (`/plus` to `/en-US/plus`) or from a home page to the one for a country (`/` to `/uk/en`), both listed in `languageRedirects`. Nor does a share button (`facebook.com/sharer`, `x.com/share` and the like), with an address in it or not, or a link that ends at such a form filled in with this page's address, as a blog platform's own share links do. Neither does a link that answers 303 (See Other), which sends the visitor on without replacing the address; `answeredSeeOther` counts them. Nor does a permanent share address (`youtu.be`, `wa.me`, `m.me`, `doi.org`, `hdl.handle.net`, `join.slack.com`, `discord.gg`, `maps.app.goo.gl`, `goo.gl/maps`) or an app link (`*.go.link`, `*.onelink.me`, `*.app.link`), or a documentation's address for its newest version (`/stable/` to `/6.1/`), counted in `shareAddresses`. A link that led the check to an error page or a bot check is never told to point there: it is listed in `errorPageRedirects`, and leaves a page without another finding not measured. So does a link whose site refused the check at the link's own address (HTTP 403, 999), listed in `refusedLinks`. A link whose redirect ends at a page that is gone is counted under `links-external-valid`, and listed here in `gonePageRedirects`. An answer from the link cache says where the link ends too, and counts like a fresh one; `audit --refresh` checks again. When no link redirects, a page passes only if every external link on it was answered. Otherwise it is not measured, and `noAnswer` counts the links that gave no answer or were past the budget. No external links, or checking turned off: not measured. A link to the audited site itself under its other name (with or without `www.`) is said to be one, and counted in `toOwnOtherName`. Credentials in a link are left out of the report. Advisory
- **Fix:** Point each link at the URL it ends at, after checking that page is still the one you meant. Leave partner and campaign links as they are

#### links-anchor-text
- **Bad:** "click here", "read more", "link" and the same in Turkish, German, French, Spanish, Italian and Portuguese (the list of `a11y-link-text`), or a linked image with no alt. **Good:** Descriptive text explaining the destination. An image link's text is the image's `alt`, so a linked image with alt text is not empty. A word that can be a name ("Page", "Link", "Website") passes when it is the target's: the last step of its path (`/components/page`), or the heading a link within the page leads to. A link that holds only an invisible character, such as a zero-width space, has no text. When every such link is already charged to `a11y-aria-labels` (no name) or `a11y-link-text` ("click here"), this rule is not measured and says so.

#### links-depth
- **What it counts:** the fewest followed `<a>` links from the start page. A link to a URL that redirects reaches the page it leads to with the same click. A page that only an hreflang, a rel=next, a canonical or the sitemap names has no depth, and is not measured.
- **Fix:** Restructure navigation so all important pages are within 3 clicks of the homepage.
- **In a crawl of several hosts:** a page on another host than the start page's is judged from its own host's home page when that is nearer, or when no link leads to it from the start page. `depth` stays the distance from the start page; `depthOnHost` is the one judged.

#### links-dead-end-pages / links-internal-present
- **Not measured (`needs-render`)** without a render when the HTML has no internal link and is a shell a script fills, by the signs `js-ssr-check` reads: an empty framework root or a "JavaScript is required" note with little text, or next to no text and scripts that may add some.
- **Fix:** Add navigation links, related content, or breadcrumbs.

#### links-redirect-chains
- **What it leaves out:** a link that ends at the sign-in form, a temporary redirect from the site's own sign-in to another host's ("Sign in with …") or to a page of the visitor's own (an empty basket in front of the checkout), and one that a temporary redirect sends to the same path with a language in front (`/privacy/` to `/en-US/privacy/`), a share button (`?share=mastodon`), and an account page that a temporary redirect answers: the link names the right address. `redirectedForThisVisit` counts them. A link that ends at a 404, 410 or 5xx is `links-broken-internal`'s.
- **Warn:** 1-2 hops. **Fail:** 3+ hops. **Fix:** Update links to point to final destination URL. Where an inner address ends at the home page, find the page the link means instead. Where one ends at the section above it (`/blog/a` to `/blog`), its page may be gone: see whether the section still says what you link to.

#### links-avoidable-redirect
- **What it checks:** Where each internal link's redirects end. In a crawl, every link the crawl fetched or status-checked in that exact form is read from what it answered then, with no request of its own; of the rest, and in a single-page audit, the first 20 are followed hop by hop with `links-redirect-chains` (one check per hop, shared by both rules), and the others are read from the status check `links-broken-internal` makes of every link. A link whose redirects end at a URL that differs only in scheme (http to https), the letter case of the path, or a trailing slash warns; the message names the first link and what changed. In a crawl, a query that differs only in what the crawl's page key ignores (parameter order, dropped parameters) counts too: the redirect rules leave such a hop out of the page it reaches (`redirect-type`, `redirect-broken`), so this is where the link is named. A redirect to another host, path or query is a real move and is left to `links-redirect-chains`, and so is a loop. A link that ends at a 404, a 410 or a server error is left to `links-broken-internal`. Pages without internal links are not measured, and so is a page where no link checked answered. Advisory
- **Fix:** Write each link the way the server serves the page

#### links-localhost / links-local-file
- **On a development server:** a page audited at a loopback address (`localhost`, `*.localhost`, 127.0.0.0/8, 0.0.0.0, ::1) links to itself with every link, so `links-localhost` is not measured there. The names of this computer count as one host. A link from it to another port of this computer (`http://localhost:5173/app.js` on a page at port 3000) still fails.
- **Warns only** when every one found is an `<a>` whose text is the address itself or its path, as in a tutorial: it may be the reader's own server.
- **What they check:** `links-localhost` parses each link and matches its host (localhost, `*.localhost`, 127.0.0.0/8, 0.0.0.0, ::1) and the common development ports; a port counts on a private address, a name no public DNS answers for (`web`, `nas.local`) or the page's own domain at a port the page is not on, since another public host may serve anything on 8080. Relative links stay on the page's own host and are skipped, and a word such as "localhost" in a path does not count. `links-local-file` flags only references that name a file on someone's own machine or network: `file:` URLs in any case, Windows drive paths (`C:\`, `D:/`) and Windows network paths (`\\host\share`, read from the raw attribute). Site routes such as `/home/` or `/Users/` pass.
- **Fix:** Remove development links (localhost, 127.0.0.1, file://) before deploying to production.

#### links-broken-fragment
- **What a script answers:** not measured when an inline script reads the fragment (`location.hash`), or another element is marked as its anchor (`<div data-anchor="puzzle-300">`, `<section data-name="contact">`). Nor when an inline script picks the link by its address (`a[href="#chat"]`), the link carries an attribute a script acts on (`data-filter`, `data-media`, `data-toggle` and the like), or the fragment is an address of a script's own pages (`#/portal/signup`); fragments neither covers are still reported. Without a render, a finding says that a target a script adds later was not seen.
- **Fix:** Ensure `#anchor` links have a matching `id` attribute on the target element.

#### links-onclick
- **What it checks:** Elements whose `onclick` sets the address (`location = `, `location.href = `, `location.assign()`, `location.replace()`, with `window.` or `document.` in front or not). Reading the address, as a "copy link" button does, is none, nor is a function handed on for later. An `<a>` fails only when its `href` is missing, empty, a bare `#fragment` or not an http(s) URL once resolved against the page: Google crawls `<a>` elements with an `href` and lists `<a href="/shoes" onclick="...">` as a link it can parse. A `span`, `div` or `button` that navigates this way fails. Neither fails when the page links the same address elsewhere, as a card with a linked title does: the handler's whole address has to stand in quotes for that; one put together with a variable fails. `location.reload()` names no address and does not count.
- **Fix:** Use proper `<a href="...">` links instead of `onclick` handlers for navigation.

#### links-whitespace-href
- **What it checks:** An href of nothing but whitespace, which leads back to the page itself, warns. Whitespace around an address is stripped by every browser before it is read, so it is listed as advisory. A no-break space is not stripped: it becomes part of the address and breaks the link, so that warns. Text or markup where the address belongs is named as such.
- **Fix:** Trim whitespace from href attribute values.

#### links-malformed-href
- **What it checks:** Every `<a href>` for mistakes a browser parses without complaint: `www.` with no `https://` and `http//` with no colon (both resolve as a path on the current site), anything but two slashes after `http:` or `https:` (on an https page `https:/example.com` becomes the path `/example.com`), and backslashes in an http(s) or relative href before its query or fragment (a browser reads those as slashes, and keeps one in the query or fragment as typed). The message names the first and the URL it really leads to. Hrefs with another scheme (`mailto:`, `tel:`) are not read. Pages without links are not measured. Advisory
- **Fix:** Write each link as a full URL or a path, with forward slashes

#### links-non-http-protocol
- **What it checks:** Anchor hrefs whose scheme is not `http:`, `https:`, `tel:`, `mailto:` or `javascript:`, such as `ftp:`, `file:`, `intent:`, `chrome:` or `data:`. Browsers hand these to external handlers. links-tel-mailto validates `tel:` and `mailto:` links, and links-invalid covers `javascript:` and misspelt `http(s)` schemes (`ttps://`, `httpshttps://`). A phone number behind an unknown scheme (`te:+90 …`) is named as `tel:` mistyped
- **Fix:** Prefer HTTP(S) URLs unless the non-HTTP protocol is intentional

#### links-inbound-all-nofollow / links-inbound-mixed-follow
- **What it checks:** The nofollow state of each internal link pointing at this page, from the crawl's inbound link graph. These two, `links-inbound-low-quality`, `links-inbound-anchor-text` and `links-chrome-inbound` count the links `seomator links` lists: `<a>` links on other pages that name this address, each once whatever URLs redirect to the linking page. Links to a URL that redirects here are not among them, but one outside the navigation is enough for `links-chrome-inbound` to pass (`editorialThroughRedirects`). links-inbound-all-nofollow warns when every inbound link is nofollow, so the page receives no link equity; it never fails. links-inbound-mixed-follow warns when the page receives both followed and nofollowed links. Pages with no inbound links pass; links-orphan-pages covers them. Crawl mode only; not measured in a single-page audit
- **Fix:** Decide whether internal links to this page should be nofollowed and apply it consistently

#### links-orphan-pages / links-weak-inbound
- **What they check:** How many pages link to this one. A link to a URL that redirects here counts, since it leads here; `throughRedirects` in the details says how many of the pages (`links-orphan-pages`) or links (`links-weak-inbound`) that is, and the rest are the page list's `inlinks`. A URL that only redirects is not judged and is not another linking page: its record repeats the links of the page it leads to. `links-redirect-chains` reports the links that go through a redirect. Nor is a URL that answers 4xx or 5xx judged, by these or by the other inbound-link and depth rules: `links-broken-internal` names the links to it. Crawl mode only
- **Canonicals:** `links-weak-inbound`, `links-chrome-inbound` and `links-inbound-low-quality` do not judge a page, and `links-orphan-pages` does not call one an orphan, when its canonical names another page: that is the page to link to. `links-orphan-pages` counts, for the page named, the links to its other forms (`/form?ref=menu` with the canonical `/form`); `throughCanonicals` says how many of the pages link only that way. A form has the page's content, or its path and title. A different page that names this one does not count, since its canonical may be a mistake; when the page is an orphan, `otherPagesNamingThisCanonical` counts them
- **Orphans with a twin:** when another address holds the same main content and pages link to it, `links-orphan-pages` names it (`linkedTwin`): redirect or canonicalise to that one. When over 10% of the linked pages were not read, the finding says so and does not count against the score
- **After a form:** a page whose address and title both say that a form was sent (`/survey/thanks/`, "Your message was sent") is still named by `links-orphan-pages`, with the advice to take it out of the sitemap instead of linking to it
- **Fix:** Link to the page from relevant pages, by its final URL

#### links-unreachable-pages
- **What it checks:** Pages that have inbound links, all of them from pages nobody can click to from the start page: usually a language version that only hreflang or the sitemap names. On a host besides the start page's, its home page is a way in too. A page with no inbound links is `links-orphan-pages`' finding, and one linked only with nofollow is `links-inbound-all-nofollow`'s. Not judged: noindex pages, pages whose canonical names another, and every page when over 10% of the linked pages were not read. Links that a script adds are seen only with `--render`. Crawl mode only. Advisory
- **Fix:** Link to the first page of the group from a page visitors can reach, for example with a language menu made of ordinary links

#### links-inbound-low-quality
- **What it checks:** Whether any inbound internal link passes link equity. A link passes equity only when it is followed and its source page is not canonicalized to another URL; a canonical to the source's own `www.` or `https` form, or to this very page, is none. Links from error pages are left out. Warns when no inbound link passes. Pages with no inbound links pass; links-orphan-pages covers them. Where many linked pages were not read, this and `links-inbound-all-nofollow` say so and do not count against the score. Crawl mode only
- **Fix:** Earn followed links from indexable, self-canonical pages so the URL receives internal link equity

#### links-inbound-anchor-text
- **What it checks:** Anchor text of followed inbound internal links. An anchor is generic when it is empty (a linked image without `alt`; with one, the alt is the anchor), a generic image name ("arrow", "logo"), the anchor the same page gives to three or more addresses, shorter than 2 characters, or exactly a phrase from the list links-anchor-text uses ("click here", "Devamını oku", "Weiterlesen", …). Warns only when every followed inbound link is generic. For a text that leads to several pages the message says so, and the details name some of the others. A page of a series passes, `/blog/2` too when the page confirms the series; a noindex page, or one whose canonical names another page, is not judged. Crawl mode only
- **Fix:** Use descriptive anchor text on internal links pointing to this page

---

<a id="images"></a>

### Images (16 rules)

Checks alt attributes, dimensions, lazy loading, optimization, and accessibility.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `images-alt-present` | Image Alt Attribute Present | 20 | fail | Checks all images have alt attribute. One no browser draws (the fallback inside a `<video>`, a slider's hidden record of a file) is counted apart |
| `images-alt-quality` | Image Alt Text Quality | 15 | warn | Alt text that is a generic word, numbered or not, in English, Turkish or German ("image", "Görsel 1", "arrow right"), "product image", a file name, a bare number, punctuation only, or one word repeated (articles and prepositions do not count, nor does a title the page writes too). The site's own name is never generic |
| `images-dimensions` | Image Dimensions | 15 | warn | Images have width and height attributes, or CSS on the page that holds their place, a parent's padding in percent included; says which dimension is missing. The fallback inside a `<video>`, `<audio>` or `<object>` is left out |
| `images-lazy-loading` | Image Lazy Loading | 10 | warn | Images below the first screen use lazy loading, except one its author asked for early and the likely LCP image |
| `images-modern-format` | Modern Image Formats | 10 | warn | Suggests WebP/AVIF for images, by the format browsers get: a `<picture>` source and an image service's conversion count. Not measured when only the service knows |
| `images-size` | Image File Size | 10 | warn | Image files over 200 KB, by the size each image's server states. Judges the file common screens load: `src`, or one of the `srcset` or `<picture>`. Not measured when no server states a size, when the only files to weigh are gone, when a server states none for a file loaded in place of `src`, or when the request budget left images unread, and none read was over |
| `images-responsive` | Responsive Images | 10 | warn | A large image, not a vector one, has a `srcset` or a `<picture>`: 300px or more in either written dimension, or 100 KB or more when it writes none |
| `images-broken` | No Broken Images | 15 | fail | Every image loads, and so does the `srcset` or `<picture>` file screens load in its place: no 404, 410, 400, 5xx or dead domain. Not measured when the request budget left images unread and none read was broken |
| `images-oversized-delivery` | Images Sized For Display | 5 (advisory) | warn/fail | Needs `--cwv`. Each image against the largest box it is shown in, at a 2x pixel ratio (with `object-fit: cover`, against the size that fills the box): waste over 4 KiB warns, over 200 KiB in total fails. Lazy images the render never scrolled to had not loaded: a single-page audit reads the size of the first 20 of them from the start of each file, a crawl does not, and the message counts those not judged |
| `images-loaded-not-shown` | Images Downloaded but Not Shown | 3 (advisory) | warn | Loaded images that are hidden or have no box once the page settled (requires render; not measured without --render) |
| `images-figure-captions` | Figure Captions | 5 | warn | Checks figure elements have figcaption |
| `images-filename-quality` | Image Filename Quality | 5 | warn | Names that say nothing: `IMG_001.jpg`, `image_540.webp`, a screenshot's own name (`screenshot-editor.png` says more and passes), a bare hash or id. An address that ends without a file name is not judged. The file behind an image service is judged, one on another domain is not: the message counts those and names up to three hosts. Not measured (`not-applicable`) when every image is on another domain, or none has a file name |
| `images-inline-svg-size` | Inline SVG Size | 5 | warn | Checks inline SVGs aren't too large (>5KB) |
| `images-picture-element` | Picture Element Validation | 10 | fail | Validates picture elements have img fallback |
| `images-alt-length` | Image Alt Text Length | 6 | warn/fail | Alt text over 125 characters warns; over 250 fails |
| `images-background-seo` | Background Images SEO | 5 | warn/fail | Counts the image files behind CSS backgrounds (`background` or `background-image`) in inline styles, each file once: 2 to 5 warn, more than 5 fail when any is in the page's content |

#### images-alt-present / images-alt-quality
- **Fix:** Add descriptive alt text to all images: `<img alt="Red running shoes on white background">`
- **Bad:** "image", "photo", filename. **Good:** Descriptive explanation of image content.
- **What counts as generic:** An alt made only of words that name a kind of picture, with or without a number: "image", "thumbnail", "media", "logo", "icon" and the like, the Turkish "görsel", "resim", "fotoğraf", "ikon", "önizleme" and the German "Bild", "Medien", "Vorschaubild", "Symbol". An arrow with its direction ("arrow right", "Pfeil rechts", "sağ ok") counts too. Beside any other word they are fine: "Görsel arama sonuçları", "Facebook icon".
- **Decoration:** For an arrow, a chevron or an icon the finding advises `alt=""`, or, when it is all a link or button holds, saying what that does. An empty alt passes both rules.

#### images-alt-length
- **Thresholds:** alt text over 125 characters warns, over 250 fails. There is no minimum length; images without alt text are left to images-alt-present.
- **Fix:** Shorten it, and put a longer description in the page's text or a `<figcaption>`. HTML has dropped `longdesc`.

#### What a finding lists
Each finding names up to ten images in the JSON report and up to five in the console, `images-figure-captions` and `images-picture-element` included. An image the page repeats takes one place, with a `count`. The console shows the file behind an image service: `arrow.svg`, not `/_next/image?url=…`. The console, Markdown, HTML and LLM reports print how to fix it under the finding; in the JSON report the advice is `details.suggestion` or `details.recommendation`, where the rule gives one.

#### Lazy-loaded images
- **What the image rules read:** When `src` is missing or a placeholder (a `data:` image, or a file such as `blank.gif`, `w-lazy-load.jpg` or `photo_1x1.jpg` beside a lazy attribute), the address in `data-src`, `data-lazy-src`, `data-original`, `data-srcset` and similar attributes, a `<picture>` source, or the `<noscript>` copy next to it, or right after up to three elements that hold nothing but the placeholder. An image found through that copy is described by it: its `srcset`, `sizes`, alt, width and height, with the placeholder's used for what the copy leaves out. The two tags are one image. An inline `data:` image with no other address is left out, and so is an `<img>` inside a `<template>`, which the page does not show; a declarative shadow root (`shadowrootmode`) is part of the page.

#### images-dimensions
- **What it checks:** Whether anything the HTML holds keeps the image's place while it loads: both attributes, or, in its `style` or the page's `<style>` blocks, a width and a height, one of them with an `aspect-ratio`, `position: absolute` or `fixed`, or a full height in a parent whose own height is set. So does a box that holds only the image, has a known width and height (an `aspect-ratio` counts) and cuts off what is larger (`overflow: hidden`). Rules nested in another rule (`.card { img { … } }`) are read too. Rules are read in the order a browser applies them, at widths from 360 to 2000 px: a size only some screens get holds nothing. `width="100%"` or `height="auto"` as attributes hold nothing either. An image that no width displays because two media queries exclude each other (hidden from 1024 px, in a box shown from 1280 px) moves nothing and is left out (`neverShown`). One hidden at every width is still judged, for a script may show it: a tab, a menu.
- **External stylesheets are not read.** When the page has one and is recognised as built with Tailwind CSS or Bootstrap, by the stylesheet's address or by class names only that framework writes (`md:flex`, `size-4`; `col-md-6`, `img-fluid`), its class names are taken as that framework defines them: `h-6 w-6`, `aspect-video w-full`, `absolute inset-0`, or `h-full w-full` in a box of a set height. `w-100 h-100` in Bootstrap is all of the box, which holds nothing when nothing sizes the box. The message says how many images pass by class name alone and by which framework (`heldByClassNames`, `classNamesOf`). An image sized by any other class of an external stylesheet still warns, although it may not move: put the two attributes on it, which is right either way.
- **What the message says:** Which dimension is missing: a width, a height, or either. An image with a height and no width pushes aside what stands next to it in a row; nothing below it moves.
- **Fix:** Add `width` and `height` attributes to all images, or give them a fixed size or an `aspect-ratio` in CSS.

#### images-lazy-loading
- **What it checks:** Images after the first three, and any in a footer that a full screen comes before, outside the header and menu and below the first screen, without `loading="lazy"` or a lazy loader's attributes (`data-src`, `data-lazy-src`, `data-lazy-srcset` and the like). Such an attribute counts when it names another file than `src`: the same file in both loads at once. With `--render` the first screen is the measured one (`details.positions` is `measured`). Without it, it is estimated from the HTML for a laptop and a phone: text fills it by its length, a wide image by its height, three content images fill it, and icons, logos and thumbnails fill nothing; an image without a size whose file or class calls it an icon is one. `sizes` says how wide an image is drawn before its `width` attribute does, where it is the narrower. An image the estimate puts on the first screen is counted in `likelyOnFirstScreenCount`, not named; on a page with little text a small icon further down can be among them.
- **Order:** The largest images come first. Those at most 64 px large come last, and the message counts them: there is little to gain from them. An image in a box of no height or width, which a script opens, is not taken for small.
- **Left out:** a spinner (`loader.gif`), an image with `loading="eager"` or `fetchpriority="high"`, one the page preloads with high priority, the LCP image a render measured, and without a render the first large image right after the H1.
- **Fix:** Add `loading="lazy"` to images below the initial viewport. Never on above-fold images.

#### images-modern-format
- **What it checks:** The files browsers load. A JPEG or PNG is not counted as old when it is the fallback of a `<picture>` with a WebP or AVIF source for every screen, or when an image service converts it: `/_next/image`, Vercel, Netlify, `format:webp`, `f_auto`, `auto=format` and similar. An image the run's image check was sent as WebP or AVIF counts as that, whatever its name.
- **Not known:** A HubSpot address (`/hs-fs/hubfs/logo.png?width=150`) and a Shopify one (`/cdn/shop/files/photo.jpg`, `cdn.shopify.com/s/files/…`) keep the name of the upload, while the service may convert the file for the browser. Such an image is counted in `unknownFormatCount`, unless its server was asked and sent an old format, which then counts. A page with no other old format is not measured (`could-not-verify`).
- **Fix:** Convert to WebP or AVIF (30-50% smaller than JPEG/PNG).

#### images-size
- **What it checks:** The heaviest file that six common screens load for each image: a 430 px phone at 3x, an 820 px tablet at 2x, a 1536 px laptop at 1.25x, a 1440 px laptop at 1x and 2x, and a 1920 px monitor. That is `src`, or what `srcset`, `sizes` (`calc()`, `min()`, `max()` and `clamp()` included) or a `<picture>` gives them. The widest such file costs one request a crawl when it is not `src`, and none in a run without `images-size` and `images-broken`; narrower ones are asked for `images-size` only, when `src` is over 200 KB, no screen loads it and the widest is not over. Another width of the same picture is another file: a narrower one can be the heavier one, so its size is never guessed. An address also used without `srcset` is judged as it is.
- **A size HEAD does not state:** A server need not state one to HEAD. Such a file is asked for once more with GET, whose body is not read. These requests come after every other image check, the files on most pages first, spaced per host and within the time `images-broken` gives them (`max_seconds`). Where that time ends first, or the server refuses, the message says for how many images (`sizeNotAskedCount`).
- **What it does not know:** A plain image whose server states no size to GET either is left out, and the message says how many there are. When the server states none for a file loaded in place of `src`, the rule is not measured. When that file is gone, `src` is not weighed in its place, and the message says for how many images. That file is asked within the budget of `images-broken`: for a page's first 20 images in its place among the other images by the pages that show it, past them after every image itself. Outside the budget it is asked only for one of the first 20 whose `src` is over 200 KB and loaded by no screen. Where the budget ends first, `src` is judged and the message says for how many; it also says for how many images narrower files were not asked for.
- **Fix:** Compress or resize the image, or serve WebP or AVIF.

#### images-responsive
- **What it checks:** Images with neither `srcset` nor a `<picture>`. An address used twice, once without either, still warns: every screen loads the one file there. One of 300px or more in either written dimension warns. One that writes no size, outside the header and menu, is judged by the file size its server states: 100 KB or more warns. When that size is not known, the rule is not measured and never calls the image fine. A file whose server states less than 8 KB, such as a logo, is left out whatever size it writes: that is the saving under which Lighthouse says nothing of an image.
- **Fix:** Add `srcset` and `sizes` attributes for different screen sizes.

#### images-broken
- **What it checks:** Every image on the page. A `src` that a framework still has to fill in (`{{item.image}}` inside `ng-repeat`, `v-for`, `x-if` and the like) names no image, here and in the other image rules; without such an attribute around it, it is reported. The run asks each image URL once, before rules run (HEAD, then GET when HEAD fails, or when it states no size), so a logo on every page is one request; `images-size` and `images-responsive` read the same answers. An image that is gone (404, 410, 5xx, a domain that does not resolve) or whose address its server rejects (400) fails. So does an image whose `src` loads but whose `srcset` or `<picture>` makes screens load a file that does not; the finding names that file and the image it is loaded for. A refusal (401, 403, 429) or no answer in time is counted as could not verify and changes nothing. In a crawl, images on another host are asked while the pages are fetched, the site's own after them. The first 20 images of a page are always asked. The rest, most shown first and then those that complete a page soonest, take about a third of a host's turns between those and go on after them at the crawl's own pace for each host (`per_host_delay_ms` and Crawl-delay), and stop when `max_seconds` has passed, the crawl's time limit ends or a host keeps rate-limiting. A page with images left unread is not measured unless one that was read is broken, and the result says how many were not checked.
- **Configure:** `[rule_options."images-broken"]` `max_per_page` (200 images of one page), `max_urls` (5000 unique images past the first 20 of each page, per crawl) and `max_seconds` (10, how long a crawl goes on asking for those once the first 20 of every page are done; raise it to check every image of a large site). A single page gives them 30 seconds. The requests for scripts, stylesheets and the images that are no `<img>` come after these, with `max_per_page` and `max_urls` of their own (each address a redirect leads to counts as one) and one time limit for all of them: 30 seconds, or half of the time a crawl's pages took when that is more. A host that has not answered one file gets 30 seconds, or a tenth of that time. `max_seconds` does not change it, and `--max-duration` ends it. The files on most pages are asked for first, so the ones left out are on the fewest pages. Each host is asked for as many files at once as a crawl asks it for pages (`per_host_concurrency`), under the site's `Crawl-delay`; a `per_host_delay_ms` above the default 200 is kept between files too. A file gets 10 seconds, its body included, and up to 5 redirects. A host that gives no answer to 3 files in a row (silence, a body that does not end, a 5xx) is left alone. One that answers 429 gets a pause (its `Retry-After`, up to 30 seconds, else 2 seconds), then one file; when that is answered, the others follow, half as many at once; every 10 answers in a row bring the pace a step back, up to the one it started with, and later when that is refused at once. A file that was refused is asked for up to 3 times, with no other file beside it; one that answers 429 again while others were answered stays unverified, and does not slow its host down. When it is refused, there is a second and last pause (4 seconds without a `Retry-After`), and when two more files are refused the host is left alone. A host that asks for a longer pause, or for one past the time limit, is left alone at once. How many files were left out, and why, is in the run's coverage and on the Files screen.
- **Fix:** Fix or remove image references that do not load.

#### images-figure-captions
- **What it checks:** Each `<figure>` that holds an image has a `<figcaption>`, a name of its own or alt text on its images. An image the author hides from screen readers, with `aria-hidden="true"` on it or around it, needs none; nor does a loading icon with an empty alt, or the picture of a link or button that has words of its own. A hidden copy of a figure the page also shows counts once.
- **Fix:** Add `<figcaption>` inside `<figure>` elements to describe the content.

#### images-filename-quality
- **What it checks:** The name of the file, read through an image service (`/_next/image?url=…`, Cloudflare, Notion and others). It says nothing when it holds only words like "image", "screenshot", "untitled", "görsel" or "Bildschirmfoto" and numbers, a layer name with its number (`Frame-427319542.png`), a number alone after a CMS id or before a size (`14923_mini.jpg`), or a hash, UUID or id. A source file counts once (`poorFilenameCount`, of `totalFiles`), at every width a service gives it; the list's `count` says in how many places the page shows it. An id before a real name, or a size after it, changes nothing: `659415b4…_Linkedin.svg` passes and `65ea4898…_image 42.avif` does not. When one file is the finding, the message names it.
- **Other domains:** A file on another registrable domain than the page (Gravatar, Medium, Sanity) is not judged, because the service that serves it usually names it. The message says how many there are (`otherDomainFiles`). A site's own CDN on a second domain is among them; one on a subdomain is judged.
- **Fix:** Descriptive names, for images meant to be found in image search; icons and decoration do not need them. Where the CMS wrote the name, set it there or upload the file again.
- **Bad:** `IMG_001.jpg`, `DSC1234.png`, `image_540.webp`. **Good:** `red-running-shoes.jpg`, `team-photo.webp`

#### images-inline-svg-size
- **Threshold:** >5KB should be external files. **Fix:** Move large SVGs to external files for caching.

#### images-picture-element
- **Fix:** Every `<picture>` must contain an `<img>` element as fallback.

#### images-background-seo
- **What it checks:** Elements whose inline `style` sets an image with `background-image` or the `background` shorthand, excluding data URLs, gradients and the marks some editors put on a page's anchors (an empty `<a>` with an id and no `href`). Left out, and counted in `leftOutCount`, are pictures search does not lose: on an element hidden from screen readers (`aria-hidden="true"` on it or around it), on a `<video>`, on an `<img>`, a `<picture>` or a video player's cover (`<lite-youtube>`), a 1x1 or blurred copy shown while the file loads, or of a file the page also shows as an `<img>`. One passes, 2 to 5 warn, more than 5 fail. When every one stands outside the page's content (its `<main>`, articles, sections and header; on a page that marks none, a menu, a sidebar or a control), more than 5 warn too, and the message says so. Backgrounds set in stylesheets are not seen.
- **Fix:** Use `<img>` tags instead of CSS `background-image` for content-relevant images so search engines can index them.

#### images-loaded-not-shown
- **What it checks:** From the render's image-sizing probe, once the page settled: `<img>` elements that finished downloading but have no box on screen, `display: none` or `visibility: hidden`, such as closed tabs, later carousel slides and collapsed menus. Images of 2 px or less on a side (tracking pixels, spacers) are not counted, nor are images written in the page (`data:`) and the one the browser painted as the LCP element, and images not loaded yet are neither shown nor counted. A file is counted once, and not at all when another `<img>` that loads with the page shows it; a copy with `loading="lazy"` more than 1250 px below the screen would not have loaded, so it does not excuse the hidden one. Any such image warns, and the message names the first. The details list up to ten of them (a URL over 300 characters is shortened), with what they weighed (`sampleTransferBytes`, the bytes received) when the render's network ledger sized them. Not measured without a render, or when no image had loaded. Advisory
- **Fix:** Add images that start hidden when they are shown, or give those without it `loading="lazy"`. Where the listed ones have it already (`alreadyLazy`), the recommendation says so: a script hid them after they had loaded

---

<a id="security"></a>

### Security (27 rules)

Validates HTTPS, security headers, mixed content, SSL, and leaked secrets.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `security-https` | HTTPS | 10 | fail | Checks site uses HTTPS |
| `security-https-redirect` | HTTP to HTTPS Redirect | 8 | warn/fail | Checks HTTP redirects to HTTPS |
| `security-hsts` | HSTS Header | 6 | warn/fail | Checks Strict-Transport-Security on HTTPS pages: missing fails, max-age under a year warns; not measured on HTTP pages (`security-https` reports them) |
| `security-csp` | Content-Security-Policy | 4 | warn | Checks Content-Security-Policy header |
| `security-x-frame-options` | X-Frame-Options | 5 (advisory) | warn/fail | Checks X-Frame-Options or CSP `frame-ancestors`; a `frame-ancestors` that allows any site fails |
| `security-x-content-type-options` | X-Content-Type-Options | 4 (advisory) | fail | Checks X-Content-Type-Options: nosniff |
| `security-external-links` | External Link Security | 3 (advisory) | warn | Checks target="_blank" has noopener/noreferrer |
| `security-form-https` | Form HTTPS | 5 | warn/fail | Flags forms that submit to an insecure http:// URL, by their `action` or a submit button's `formaction` |
| `security-mixed-content` | Mixed Content | 8 | warn/fail | Flags http:// subresources loaded by an HTTPS page |
| `security-permissions-policy` | Permissions-Policy | 2 | warn | Checks for Permissions-Policy header |
| `security-referrer-policy` | Referrer-Policy | 2 | warn | Checks that a Referrer-Policy is set by header or meta tag |
| `security-coop` | Cross-Origin-Opener-Policy | 3 | warn | Isolates the page from windows that open it |
| `security-csp-xss` | CSP Strength Against XSS | 6 | warn/fail | Grades whether the CSP actually constrains script execution |
| `security-info-disclosure` | Software Version Disclosure | 3 | warn | Headers do not advertise server software and version |
| `security-paste-blocking` | Inputs Allow Pasting | 2 | fail | Input fields do not prevent pasting |
| `security-trusted-types` | Trusted Types | 2 | warn | CSP requires Trusted Types for DOM XSS sinks |
| `security-leaked-secrets` | Leaked Secrets | 10 | warn/fail | Scans HTML and inline scripts for API keys, tokens and passwords left in public view |
| `security-password-http` | Password Input on HTTP | 10 | fail | Detects password fields on non-HTTPS pages |
| `security-protocol-relative` | Protocol-Relative URLs | 6 | warn | Detects `//example.com` URLs |
| `security-cookie-flags` | Cookie Security Flags | 10 | warn/fail | Checks Set-Cookie for Secure, HttpOnly and SameSite |
| `security-cookie-lifetime` | Cookie Lifetime | 4 | warn | Flags cookies beyond the 400-day browser cap |
| `security-ssl-expiry` | SSL Certificate Health | 8 | warn/fail | Reads the certificate of the host that served the page: expired, not yet valid or untrusted fails, about to expire warns, then fails; an HTTP page counts under `security-https` |
| `security-ssl-protocol` | TLS Protocol Configuration | 6 | fail | Reads the TLS version the host negotiates: TLS 1.2 and 1.3 pass, older fails |
| `security-hsts-directives` | HSTS Directives | 2 (advisory) | warn | HSTS header has `includeSubDomains` and `preload` |
| `security-sri` | Subresource Integrity | 3 | warn | Scripts and stylesheets served by a public CDN at an exact version have an integrity hash; other cross-origin files, and the files jsDelivr builds on request (`/combine/`, `/+esm`, a package's default file), are not judged |
| `security-obfuscated-script` | Obfuscated Inline Script | 4 | warn | No long, high-entropy inline script hides its text or names and calls eval, Function, or atob |
| `security-brand-impersonation` | Brand Sign-In Destination | 6 | warn | Brand sign-in links point at the brand, this site or a known sign-in service |

#### security-https / security-https-redirect
- **On a development server:** an audit of a loopback address (`localhost`, `*.localhost`, 127.0.0.0/8, 0.0.0.0, ::1) cannot show how the live site is served. These rules are not measured there, reason `not-applicable`, and say so: `security-https`, `security-https-redirect`, `technical-www-redirect`; `security-ssl-expiry` and `security-ssl-protocol` over `http://` (over `https://` they read the certificate the server sends); `security-hsts` and `security-hsts-directives` when no header is sent; `security-password-http` on a page with a password field; `security-form-https` when the only `http://` action is the server itself; `core-canonical-http-mismatch` when the protocols differ; and `crawl-sitemap-domain` when the sitemap names one other host throughout, the live one. A private-network address (192.168.x) or a staging name is judged as any site is.
- **What `security-https-redirect` checks:** The first response of the audited URL's path over `http://`, without following it. In a crawl the origin is asked once, at the start URL, and every page reads that answer. Not measured (`could-not-verify`) when the `http://` address gives no answer: a closed port 80 serves nothing unencrypted. The same holds for `technical-404-page`, `technical-www-redirect` and the robots.txt and sitemap rules when their own request times out or the run's time ends first.
- **Fix:** Install SSL certificate, set up 301 redirect from HTTP to HTTPS.

#### security-hsts
- **What it checks:** The `Strict-Transport-Security` header of the response that served the page. A missing header or one without a valid `max-age` fails, and so does `max-age=0`, which switches HSTS off; a `max-age` under a year (31536000 seconds, as Lighthouse's `has-hsts` audit asks) warns, since a staged rollout starts low. A page served over HTTP is not measured (`not-applicable`): browsers ignore the header over HTTP, and `security-https` reports the page.
- **Fix:** Add `Strict-Transport-Security: max-age=31536000; includeSubDomains`

#### security-csp
- **What it checks:** A missing policy, or one sent only as `Content-Security-Policy-Report-Only`, warns. An enforced policy warns when it lacks `default-src`, `script-src`, `style-src`, `img-src` or `frame-ancestors`. `default-src` covers the three fetch directives, and `X-Frame-Options: DENY` or `SAMEORIGIN` covers `frame-ancestors`. A policy in a `<meta>` tag does not replace the header (`frame-ancestors`, `report-uri` and `sandbox` do nothing there), so it still warns, and the message says what that policy covers.
- **Fix:** Add `Content-Security-Policy` header restricting resource sources.

#### security-x-frame-options
- **What it checks:** Whether the page may be framed by other sites: `X-Frame-Options: DENY` or `SAMEORIGIN`, or a CSP `frame-ancestors` directive. Neither fails, `ALLOW-FROM` warns (obsolete), another value fails. The same value sent twice is one value, and two that differ fail. A `frame-ancestors` of `*`, a wildcard host (`https://*`, `http://*:443`) or a bare scheme (`https:`) allows any site and fails, even with `X-Frame-Options`, which browsers ignore when `frame-ancestors` is set; for the same reason a `frame-ancestors` that restricts framing passes whatever `X-Frame-Options` says. Advisory: clickjacking harms pages with actions a framed click could trigger, which one page does not show, and Lighthouse's clickjacking audit has weight 0.
- **Fix:** Add `X-Frame-Options: DENY` or `SAMEORIGIN` to prevent clickjacking.

#### security-x-content-type-options
- **What it checks:** The page's `X-Content-Type-Options` header is `nosniff`; missing or another value fails. Of several values (`nosniff, nosniff`, a header sent twice) a browser reads the first, and so does the rule. Advisory: the harm needs files served with the wrong MIME type (often user uploads), which one page cannot show, and Lighthouse has no audit for it.
- **Fix:** Add `X-Content-Type-Options: nosniff` to prevent MIME sniffing.

#### security-external-links
- **What it checks:** External links with `target="_blank"` and neither `noopener` nor `noreferrer` in `rel` warn. Advisory: current browsers treat `target="_blank"` as `noopener` on their own (WHATWG HTML; Chrome 88, Firefox 79, Safari 12.1), so the rel matters only for older browsers. Details name each link by its text, or by the alt text of its images.
- **Fix:** Add `rel="noopener noreferrer"` to all external `target="_blank"` links.

#### security-mixed-content
- **What it checks:** What an HTTPS page loads over `http://`: scripts, stylesheets, frames, objects, images, audio and video by their attributes, images in a `srcset` or `<picture>`, and in a `<style>` its `@import`, fonts and `url()` images. Browsers block scripts, stylesheets, frames, objects, fonts and `srcset` images, which fails; they upgrade the rest to HTTPS, which warns. With `upgrade-insecure-requests` in an enforced Content-Security-Policy, in the header or a meta tag, the browser asks for all of them over HTTPS: the rule passes and lists them. A Report-Only policy changes nothing.
- **Fix:** Replace all HTTP resource URLs with HTTPS on HTTPS pages.

#### security-permissions-policy
- **Fix:** Add `Permissions-Policy: camera=(), microphone=(), geolocation=()`

#### security-coop
- **Fix:** Send `Cross-Origin-Opener-Policy: same-origin`.

#### security-csp-xss
- **Note:** Not measured when the response has no Content-Security-Policy, or one with neither `script-src` nor `default-src` (`frame-ancestors` alone, say); `security-csp` reports the missing policy or directives. `'unsafe-inline'` without a nonce or hash, `*`, `http:`, `https:` and `data:` in `script-src` fail: `<script src="data:…">` carries its code in the address. A list of hosts in `script-src` warns, with or without a nonce: most such lists can be bypassed (Lighthouse). Beside `'strict-dynamic'` hosts and `https:` are fallbacks that current browsers ignore, and are not judged. A policy sent only as `Content-Security-Policy-Report-Only` stops no script: it is graded as what it would do once enforced, and the message says so (`reportOnly`).
- **Fix:** Drop `'unsafe-inline'`/`'unsafe-eval'` or pair them with a nonce or hash; set `object-src 'none'` and `base-uri 'none'`.

#### security-info-disclosure
- **Fix:** Remove `X-Powered-By` and `X-AspNet-Version`; strip the version from `Server`. A bare `Server: nginx` passes.

#### security-paste-blocking
- **Fix:** Remove `onpaste` handlers that call `preventDefault()` or `return false`.

#### security-trusted-types
- **Note:** Only graded on sites that already ship a CSP. A report-only policy is judged the same, and the message says that it blocks nothing.
- **Fix:** Add `require-trusted-types-for 'script'` to the Content-Security-Policy.

#### security-referrer-policy
- **What it checks:** The policy a browser applies: of several values in the header, the last one it knows. A meta tag holds one value.
- **Fix:** Add `Referrer-Policy: strict-origin-when-cross-origin`

#### security-leaked-secrets
- **Detects:** AWS keys, API tokens, OAuth client secrets, private keys, database URLs in page source. An email, phone or SMS link with `https://` put before it (`https://mailto:ann@example.com`) is not read as a login. A Google API key or a Firebase address is meant for the browser, so it warns: limit the key to the website and to the APIs it needs. A Google OAuth client ID is public and only listed in the details. A key counts where one can start, not in the middle of an embedded font or a class name; a private key needs a body after its `BEGIN` line; a login on a reserved host (`example.com`, `.test`) or written `username:password` is an example in a manual. A Stripe test key warns: it moves no money.
- **Fix:** Remove secrets immediately and rotate compromised credentials.

#### security-password-http
- **Fix:** Never serve login forms over HTTP. Ensure all password fields are on HTTPS pages.

#### security-protocol-relative
- **What it checks:** Files the page loads from a `//` address. A `dns-prefetch` or `preconnect` hint loads nothing and is not counted.
- **Fix:** Replace `//example.com/file.js` with `https://example.com/file.js`.

#### security-ssl-expiry
- **What it checks:** The certificate itself. The run opens one TLS connection to each host that served a page, reads what the host presents, and shares the reading with every page of that host; it sends no HTTP request. The message gives the time left, the expiry date and the issuer; the details add the lifetime, the names it covers and the two limits below. `cert_days_left` keeps the number for [comparisons](./STORAGE-ARCHITECTURE.md#page-metrics).
- **Fails:** an expired certificate, one that is not valid yet, one that is not trusted for the host, less than 2 days left (or a thirtieth of the certificate's lifetime, if that is less).
- **Warns:** less than 14 days left, or a sixth of the lifetime if that is less.

  | Certificate lifetime | Renews automatically with | Warns under | Fails under |
  |---|---|---|---|
  | 398 days | (often renewed by hand) | 14 days | 2 days |
  | 90 days | 30 days left | 14 days | 2 days |
  | 45 days | 15 days left | 7.5 days | 1.5 days |
  | 30 days | 7 days left | 5 days | 1 day |
  | 14 days | 3 days left | 2.3 days | 11 hours |
  | 6 days | 3 days left | 1 day | 5 hours |

  The share of the lifetime keeps a certificate that renews on schedule from ever warning: Let's Encrypt [asks for renewal](https://letsencrypt.org/docs/integration-guide/) with a third of the lifetime left (half, under 10 days), and Cloudflare's shorter certificates [renew](https://developers.cloudflare.com/ssl/reference/certificate-validity-periods/) with about a fifth. Under a sixth, a renewal was missed.
- **Not measured:** a page served over HTTP has no certificate (`not-applicable`; counted under `security-https`, which fails it). The certificate could not be read (`could-not-verify`): no answer in time, a refused connection, or an address the network guard refuses. The score does not move.
- **Note:** A site whose certificate has already expired, or is not trusted, normally cannot be audited: the page request is refused and the run ends with the `tls` error, which names the expiry date and the issuer of an expired certificate. The rule reports it when Node was told not to verify (`NODE_TLS_REJECT_UNAUTHORIZED=0`) and when `analyze` reads a stored crawl of the site.
- **Configure:** `[rule_options."security-ssl-expiry"]` `warn_days` (14) and `fail_days` (2). They replace the number of days; the share of the lifetime still applies, so `warn_days = 30` warns a month ahead on a yearly certificate and 15 days ahead on a 90-day one.
- **Fix:** Renew the certificate and load the new one on every server or CDN that answers for the host. If it renews automatically, find out why the last renewal did not happen.
- **HSTS:** up to 8.1 this rule judged the `Strict-Transport-Security` header. `security-hsts` reports a missing header, a missing or invalid `max-age` and one under a year.

#### security-ssl-protocol
- **What it checks:** The TLS version negotiated on the connection `security-ssl-expiry` reads, which is the newest both sides know. TLS 1.2 and 1.3 pass; TLS 1.0 and 1.1 fail. It does not test whether a server that offers TLS 1.3 also still accepts an old version. Node refuses to connect below TLS 1.2 unless started with `--tls-min-v1.0`, so a site that offers nothing newer usually ends the run with an error instead.
- **Not measured:** a page served over HTTP (`not-applicable`; `security-https` reports it), and a host whose certificate could not be read.
- **Fix:** Turn on TLS 1.2 and 1.3 on the server or CDN, and turn off 1.0 and 1.1.

#### security-hsts-directives
- **What it checks:** Whether the `Strict-Transport-Security` header has `includeSubDomains` and `preload`; either one missing warns. `preload` is asked of a registered domain only (`example.com`): the preload list takes no subdomain, `www.` included. Advisory: both are a choice, and `preload` is hard to undo. `security-ssl-protocol` gave this advice up to 8.1. Of a header sent twice, the first counts, as browsers read it, here and in `security-hsts`. Not measured without the header, which `security-hsts` fails, or on a page served over HTTP, which `security-https` fails.
- **Fix:** Once every subdomain works over HTTPS, send `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`.

---

<a id="technical"></a>

### Technical SEO (20 rules)

Validates robots.txt, sitemap, status codes, URL structure, and analytics tag setup.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `technical-robots-txt-exists` | Robots.txt Exists | 1 | fail | Checks /robots.txt is accessible |
| `technical-robots-txt-valid` | Robots.txt Valid Syntax | 1 | warn/fail | Validates robots.txt syntax |
| `technical-robots-txt-redirects` | Robots.txt Within Five Redirects | 1 (advisory) | warn | robots.txt redirects in a loop, or more than five times |
| `technical-sitemap-exists` | Sitemap Exists | 1 | warn/fail | Checks for XML sitemap |
| `technical-sitemap-valid` | Sitemap Valid Structure | 1 | warn/fail | Validates sitemap format and entries |
| `technical-url-structure` | URL Structure | 1 | warn/fail | Checks URL format (hyphens, length, special characters) |
| `technical-trailing-slash` | Trailing Slash Consistency | 1 | warn | Warns when one internal path is linked both with and without a trailing slash |
| `technical-www-redirect` | WWW Redirect | 1 | warn/fail | Validates www/non-www consistency |
| `technical-404-page` | Custom 404 Page | 1 | warn/fail | Checks for custom 404 page |
| `technical-amp-pairing` | AMP Pairing | 5 (advisory) | warn/fail | An `amphtml` page that does not load, or names no canonical back, fails; one indexable on its own warns. An AMP page with the same canonical as this page passes |
| `technical-soft-404` | Soft 404 Detection | 10 | fail | Detects pages returning 200 but showing error content |
| `technical-server-error` | Server Error Detection | 10 | fail | Detects 5xx server errors |
| `technical-4xx-non-404` | 4xx Client Error Detection | 8 | warn/fail | Detects 4xx errors other than 404 (403, 410, etc.) |
| `technical-timeout` | Response Timeout Check | 8 | warn/fail | Grades the page's response time: 3 seconds or more warns, over 10 seconds fails |
| `technical-bad-content-type` | Content-Type Header Check | 8 | warn/fail | Checks pages serve correct Content-Type header |
| `technical-empty-html` | Empty HTML | 10 | fail | Detects 200 responses with missing or empty HTML content |
| `technical-form-get-method` | Form GET Method | 4 | warn | A form that sends an email address, a phone number or a password with GET puts it in the URL |
| `technical-duplicate-gtm` | Multiple Google Tag Manager Containers | 1 | warn | Detects more than one distinct Google Tag Manager container on the page |
| `technical-duplicate-ga` | Multiple Google Analytics Properties | 1 | warn | Detects more than one distinct Google Analytics property ID (UA- or G-) on the page |
| `technical-consent-mode` | Google Consent Mode | 3 | warn | A Google tag is paired with a consent update |

#### technical-robots-txt-exists / technical-robots-txt-valid
- **What it checks:** A web page served at `/robots.txt` with status 200 (a single-page app's shell) is no robots.txt: `technical-robots-txt-exists` fails, and the syntax is not measured. A 5xx fails too, for what it is: whether the file is there is not known, and a crawler that gets one has to take the whole site for disallowed (RFC 9309, section 2.3.1.4). No answer, a 429, a bot protection page, or a 401 or 403 the start page now gives as well is not measured. `Content-Signal`, `Content-Usage` and `License` are known directives. An empty file, or one with only comments, is valid (RFC 9309) and passes: it disallows nothing, and the message says that it is empty. So is a file with only `Sitemap` lines, or a `User-agent` without rules. Rules in a file without a `User-agent` fail. A line of a name the standard does not define is passed over by crawlers and listed in `details.otherRecords`; one that is a slip of a known name (`dissalow`), or that has no name at all, warns.
- **Fix:** Create robots.txt with proper User-agent, Allow, Disallow, and Sitemap directives.

#### technical-robots-txt-redirects
- **What it checks:** How many redirects lead to robots.txt. A crawler has to follow five and may stop there ([RFC 9309, section 2.3.1.2](https://www.rfc-editor.org/rfc/rfc9309.html)); [Google](https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt) then reads the file as a 404, so none of its rules apply. More than five warns, and so does a loop. `technical-robots-txt-exists` takes no reading of a loop and passes a file at the end of a long chain, since the audit follows up to 20 redirects. A robots.txt that answers with a server error or not at all is not measured here. Redirects that end at a 404 pass, and the message says so: there is no file whose rules could go unread.
- **Fix:** Answer `/robots.txt` with the file itself and status 200, or redirect to it once.

#### technical-sitemap-exists / technical-sitemap-valid
- **What it checks:** The sitemaps robots.txt names, and `/sitemap.xml` only when it names none or none of them is there. So an ordinary page at `/sitemap.xml` is not judged as the sitemap of a site that names another. technical-sitemap-valid judges one file entry by entry: the first named sitemap the audit read, on whatever host. It also names every other sitemap the audit read, of robots.txt or of a sitemap index, that breaks off, is no sitemap or cannot be unpacked. technical-sitemap-exists warns when robots.txt names a sitemap that is not served, or an index one that answers 404 or 410, although others are there. One of an index that answers 403 or another 4xx may be refused to this audit alone: technical-sitemap-exists is then not measured, and names it. An index that another index lists is named by technical-sitemap-valid, since Google reads only sitemaps from an index. When robots.txt gives no answer (or a 429 or 5xx), technical-sitemap-valid judges `/sitemap.xml` only if it is a sitemap (a text file with one address on each line is one too, and passes), and technical-sitemap-exists does not call a sitemap missing: both are not measured instead, since robots.txt may name another. The same holds when the sitemap's own address answers 5xx or with a bot protection page: the message gives the status. A gzip file (`sitemap.xml.gz`) is judged by the XML in it, as the crawl reads it. technical-sitemap-valid fails a file without a `<urlset>` or `<sitemapindex>`, one without entries (the message says that it is empty), and a gzip file that cannot be unpacked; it warns when a sitemap with entries has other mistakes, such as a `&` that is not escaped (the file is then no XML), a `<url>` that is not closed or one without a `<loc>`, or when the sitemap robots.txt names answers 200 and cannot be read. Without any sitemap it is not measured; technical-sitemap-exists reports that. A sitemap the audit has read is there: technical-sitemap-exists does not ask for it again. A web page that answers 200 at the sitemap's address (an app's shell, a sign-in page) is no sitemap: technical-sitemap-exists fails when no other sitemap is found, and the rules that read the sitemap treat the site as one without a sitemap. When robots.txt names a web page and there is another sitemap, technical-sitemap-valid fails the named one. An RSS or Atom feed that robots.txt names is read by search engines too, and its structure is not checked.
- **Fix:** Create sitemap.xml with all canonical URLs. Validate format and lastmod dates.

#### technical-url-structure
- **What it checks:** The path as it reads, with its letters decoded: `/t%C3%BCrk%C3%A7e` is `/türkçe`, 7 characters, and passes. Underscores between two letters or digits fail, as `url-underscores` reads them (`/a_b`, not `/_next` or `/a-_b`). Uppercase letters are `url-uppercase`'s finding. A path over 100 characters, two hyphens in a row, special characters (a space, `%`, `+`, an encoded slash) and a server-side file extension warn. Characters outside ASCII are reported once, by `url-non-ascii`. The limit of 2,048 characters is for the encoded URL, as it is sent.
- **Good:** Hyphens, descriptive. **Bad:** Underscores, special characters.

#### technical-trailing-slash
- **What it checks:** The distinct internal paths the page links to. Warns when the same path is linked both with and without a trailing slash. Different paths in different forms pass. The root path, file paths and links to the page itself are skipped.
- **Fix:** Link each page in the form the server serves, and redirect the other form to it.

#### technical-www-redirect
- **What it checks:** Where the `www.` form and the bare name of the host lead, at the audited URL's path, and which one the page's canonical names. In a crawl both names are asked once, at the start URL. A page without a canonical passes when both lead to one host, and fails when each serves the site itself, or when one leads to a third host, which the message names. A canonical on another site says nothing about the two names and is not compared. An error at the `www.` form of a subdomain (`www.blog.example.com`) passes.
- **Fix:** Set up 301 redirect so www and non-www resolve to one canonical form.

#### technical-404-page
- **What it checks:** What an address that cannot exist answers. 200 fails, whether the address answers itself or redirects to a page that does (a sign-in page, say); the message then names that page. A 5xx is asked once more. A 500 that stays warns: the site's code fails on such an address. A 502 or higher that stays is not measured (`could-not-verify`); so is a bot protection page or a 429. After a 401 or 403 the start page is asked for once more, once a run: when it is refused as well, the site turns this audit away and the check is not measured; when it opens, the 401 or 403 warns. A 404 page with little text and no navigation fails; the message calls it the server's default page only when it carries the server's own words.
- **Fix:** Answer 404 for addresses that do not exist, with a helpful custom page that has navigation links to main content.

#### technical-soft-404
- **What it checks:** A page that answers 200 and says that it does not exist, in English, German, Spanish, French, Italian, Dutch, Portuguese or Turkish. The title or the first H1 has to be such a phrase as a whole, beside a site name ("Page not found | Shop", "404 - Sayfa bulunamadı"), on a page under 500 words; or the text says so on a page under 100 words. In the languages other than English, an error number alone ("Fehler 404"), a phrase that goes on after a colon ("Page introuvable : que faire ?") and a page marked up as an article need a page under 100 words too, since articles about the error start that way. An English phrase in a condition ("when the file does not exist") does not count; the condition ends with its sentence, paragraph or list item. A server error shown with status 200 fails too, and is named as one: a title or H1 that is "Internal Server Error", "500 - Sunucu Hatası" or the like, on a page under 500 words. From 100 words up the title and the H1 both have to say it, and the text has to speak to the visitor ("try again later"). A heading that goes on to a subject ("502 Bad Gateway: How to Fix It"), an article, a documentation page and a help page are left out. An entry that explains the error passes: its H1 asks what the error is, and its text names HTTP.
- **Rules that ask for content:** are not measured on a page that says with more than one sign that it is an error page; see "Answers that are no page" at the top.
- **Options:** `min_words`, `min_words_body`, `extra_title_phrases` and `extra_body_phrases` (for another language, or your CMS).
- **Fix:** Return proper 404 status codes for pages that don't exist, and 5xx where the server failed. Don't serve error content with 200.

#### technical-server-error / technical-4xx-non-404 / technical-timeout
- **What it checks:** The audited page's status and response time. technical-server-error fails on 5xx. technical-4xx-non-404 fails on 401, 403 and other 4xx codes, and warns on 410 and 429. A 202, 400, 403, 405 or 429 that carries the page or header of a bot protection service is not measured (`could-not-verify`): it is what the service gave this audit, not what the site gives visitors. An application firewall's refusal sent with 200 is one too, when the whole answer is its "Request Rejected" page with a support ID; sent with 403 it fails, since it refuses the address to every visitor. No content rule runs on such a page either. technical-timeout warns at a response time of 3 seconds or more and fails above 10 seconds; a page that slow is timed once more after the crawl (see `perf-response-time`), and is not measured when it answers in under 3 seconds then. A single-page audit of a page that returns 4xx or 5xx stops with exit code 2 (`http-error`), so the two status rules report findings in crawls.
- **Fix:** Investigate and fix server errors (5xx), access issues (403), gone pages (410), and timeout issues.

#### technical-bad-content-type
- **Fix:** Configure server to send `Content-Type: text/html; charset=utf-8` for HTML pages.

#### technical-empty-html
- **What it checks:** Pages that return HTTP 200 with an empty response body, or with a document whose `<head>` and `<body>` are both empty. Such a page gives users and search engines nothing to see or index
- **Fix:** Investigate why the server returns no HTML; restore the content or serve a 404/410 if the page should not exist

#### technical-form-get-method
- **What it checks:** Forms with a written `method` or `action` that submit by GET (the default) and hold an email, telephone, password or card field. The value ends up in the URL, in server logs and in referrers. A search or filter form belongs in the URL and passes; a form with neither attribute, or with an empty `action`, is submitted by a script and passes. So does a form the browser cannot send: `onsubmit` returns false, the private field has no `name`, or there is no submit button and more than one field. A script may still take over a form that warns; the page does not show whether it does
- **Fix:** Set `method="post"` on the form

#### technical-consent-mode
- **What it checks:** A page that loads a Google tag, or calls `gtag()`, also names a consent parameter or calls `gtag('consent', …)`. A connection hint, an ID in the page's data and a code sample load nothing. Not measured when the consent call may be where the page does not show it: only a Tag Manager container, an ID that a script reads, or a `gtag()` that is defined and never called. A container beside code for Universal Analytics alone is not measured either, and the message says that code can go. A page whose only Google tag is Universal Analytics warns that the code does nothing any more, whatever other analytics tool it has; one that sends hits with a script of its own is not told to call `gtag`.
- **Fix:** Call `gtag('consent', 'default', …)` with `ad_storage`, `ad_user_data` and `ad_personalization` before the tag loads.

#### technical-duplicate-gtm / technical-duplicate-ga
- **What it checks:** More than one distinct Google Tag Manager container ID (`GTM-`), or more than one distinct Google Analytics property ID (`UA-` or `G-`), in the page HTML and, with `--render`, in the tags the page's scripts added. This is usually a configuration error, such as a plugin adding a second snippet. An ID that only `ga('require', 'GTM-…')` names is an experiment of Google Optimize, not a container. A `G-` ID has at least eight characters and a digit, or ten letters that are a whole string or an `id=` value, so `G-III` is a name; structured data is not read, and the `measurementId` of a Firebase app counts only when the page loads Firebase Analytics. A page with a container, no property and no render is not measured by technical-duplicate-ga
- **Fix:** Verify all containers/properties are intentional; consolidate into a single one where possible

---

<a id="crawl"></a>

### Crawlability (41 rules)

Validates indexability signals, sitemap conflicts, canonical chains, and pagination.

The cross-page rules (`crawl-sitemap-orphan-urls`, `crawl-pagination-isolated`, `crawl-sitemap-non-200`, `crawl-sitemap-non-canonical`, `crawl-sitemap-disallowed`, `crawl-sitemap-cross-duplicates`, `crawl-canonical-to-noindex`, `crawl-canonical-to-disallowed`, `crawl-canonical-chain`, `crawl-canonical-loop`, `crawl-hreflang-to-noindex`, `crawl-hreflang-to-disallowed`, `crawl-hreflang-disallowed-target`, `crawl-hreflang-incoming-conflict`, `crawl-hreflang-reciprocity`, `crawl-hreflang-target-canonicalized`, `crawl-isolated-url`, `crawl-canonical-form-drift`) read data that only a multi-page crawl records, so they measure only with `--crawl`. In a single-page audit they report as not measured (weight 0, excluded from the score). `crawl-canonical-form-drift` also needs at least two crawled pages.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `crawl-schema-noindex-conflict` | Schema + Noindex Conflict | 15 | fail | Rich result schema of the page itself (Product, Article, Event) on noindexed pages |
| `crawl-pagination-canonical` | Pagination Canonical | 10 | warn/fail | Paginated pages have self-referencing canonicals |
| `crawl-sitemap-domain` | Sitemap Domain Validation | 15 | warn/fail | Sitemap page URLs, read through any index, sit on the audited host; over 10% elsewhere fails; `http://` addresses of an https site warn, and so do addresses on the `www.` or bare form of the host when it redirects to the site's; not measured without a sitemap |
| `crawl-noindex-in-sitemap` | Noindex in Sitemap | 15 | warn/fail | A noindex page is listed in the sitemap; not measured when the site has no sitemap or it could not be read. In a crawl, a sitemap URL the crawl only checked that answered 2xx with a noindex `X-Robots-Tag` fails every page |
| `crawl-indexability-conflict` | Indexability Conflict | 15 | warn | Googlebot's robots.txt group disallows the page, whether or not the page also carries noindex |
| `crawl-canonical-redirect` | Canonical Redirect Chain | 15 | warn/fail | Canonical URL redirects (1-2 hops warn, 3 or more fail), or it or the address it leads to returns 4xx/5xx; each hop is asked with HEAD, then GET when HEAD is refused. Not measured without a canonical |
| `crawl-sitemap-url-limit` | Sitemap URL Limit | 6 | warn/fail | A sitemap file lists over 40,000 URLs (warn) or 50,000 (fail); each file behind an index is judged on its own |
| `crawl-sitemap-size-limit` | Sitemap Size Limit | 5 | warn/fail | A sitemap file is over 40 MB (warn) or 50 MB (fail) uncompressed; each file behind an index is judged on its own |
| `crawl-sitemap-duplicate-urls` | Sitemap Duplicate URLs | 6 | warn | A page URL appears more than once across the fetched sitemap files |
| `crawl-sitemap-orphan-urls` | Sitemap Orphan URLs | 7 | warn | Sitemap URLs that no page reached by links from the start page links to (requires --crawl). Reported without a score when the crawl left more than a tenth of the linked pages unread: the link may be on one of them. Other sitemap files (`.xml`, `.xml.gz`) listed as if they were pages are counted in `sitemapFilesListed` and are no orphans |
| `crawl-indexable-not-in-sitemap` | Indexable Page In Sitemap | 5 (advisory) | warn | Crawl: a 200, indexable, self-canonical page missing from the sitemap; where another address has the same content, the advice is to choose one (`sameContentAt`). Not measured when the sitemap was read only in part, or for a later page of a series |
| `crawl-blocked-resources` | Blocked Resources | 7 | warn | CSS/JS blocked by robots.txt: a rule for the file type; a rule for a directory that usually holds them is advisory |
| `crawl-blocked-images` | Blocked Images | 7 | fail | Image URLs disallowed by robots.txt cannot be crawled for image indexing |
| `crawl-crawl-delay` | Crawl Delay | 5 | warn | Crawl-delay above 10 seconds for `*`, Googlebot or Bingbot in robots.txt |
| `crawl-sitemap-in-robotstxt` | Sitemap in robots.txt | 6 | warn | Sitemap not referenced in robots.txt |
| `crawl-sitemap-lastmod` | Sitemap lastmod Quality | 5 | warn | No sitemap entry has a lastmod, or values are invalid, future-dated, or 90% on one day. When not every sitemap file was read, only invalid and future dates are reported |
| `crawl-sitemap-hreflang` | Sitemap Hreflang Alternates | 4 (advisory) | warn | The `xhtml:link` hreflang alternates in this page's sitemap entry: valid codes, full URLs, each listed in the sitemap and linking back, none disallowed by robots.txt |
| `crawl-pagination-broken` | Pagination Broken Links | 6 | fail | A `rel="next"` or `rel="prev"` href does not parse as a URL; the targets are not fetched |
| `crawl-pagination-loop` | Pagination Loop Detection | 6 | fail | `rel="next"` or `rel="prev"` points back to the page itself |
| `crawl-pagination-sequence` | Pagination Sequence Validation | 5 | fail | `rel="next"` and `rel="prev"` point to the same URL |
| `crawl-pagination-noindex` | Pagination Noindex Check | 6 | warn | Paginated pages have noindex |
| `crawl-pagination-orphaned` | Pagination Orphaned | 5 | warn | A URL shaped like a paginated page (such as `?page=N` or `/page/N`) has no `rel="next"` or `rel="prev"` tag |
| `crawl-pagination-isolated` | Pagination URL Without Incoming Links | 5 | fail | Paginated URL has no incoming internal anchor links (requires --crawl) |
| `crawl-sitemap-non-200` | Non-200 URLs in Sitemap | 10 | warn/fail | Sitemap URLs the crawl fetched or status-checked; 4xx/5xx fail, 3xx warns; timeouts alone are not measured (requires --crawl) |
| `crawl-sitemap-non-canonical` | Canonicalised URLs in Sitemap | 7 | fail | Sitemap URLs whose canonical (element, or `Link` header on a checked URL) resolves to a different URL (requires --crawl) |
| `crawl-sitemap-disallowed` | Disallowed URLs in Sitemap | 7 | fail | Sitemap URLs disallowed by robots.txt (requires --crawl) |
| `crawl-sitemap-cross-duplicates` | URLs in Multiple Sitemaps | 2 | warn | URLs declared by more than one sitemap document of the same kind (requires --crawl) |
| `crawl-canonical-to-noindex` | Canonical Points To Noindex URL | 8 | fail | Canonical target is itself noindex (requires --crawl) |
| `crawl-canonical-to-disallowed` | Canonical Points To Disallowed URL | 8 | fail | Canonical target is disallowed by robots.txt (requires --crawl) |
| `crawl-canonical-chain` | Canonical Chain | 6 | warn | Canonical target is itself canonicalized elsewhere (requires --crawl) |
| `crawl-canonical-loop` | Circular Canonical Chain | 8 | fail | Canonical targets form a loop with no final destination (requires --crawl) |
| `crawl-hreflang-to-noindex` | Hreflang To Noindex URLs | 8 | fail | Outgoing hreflang annotations point to noindex URLs (requires --crawl) |
| `crawl-hreflang-to-disallowed` | Hreflang To Disallowed URLs | 7 | fail | Outgoing hreflang annotations point to robots.txt-disallowed URLs (requires --crawl) |
| `crawl-hreflang-disallowed-target` | Hreflang Points at a Robots-Blocked Page | 7 | fail | Other pages point hreflang at this robots.txt-disallowed page (requires --crawl) |
| `crawl-hreflang-incoming-conflict` | Conflicting Incoming Hreflang Annotations | 7 | fail | Other crawled pages annotate this URL with hreflang codes of different languages; several regions of one language pass (requires --crawl) |
| `crawl-hreflang-reciprocity` | Hreflang Reciprocity | 6 | warn | Crawled hreflang targets do not annotate this page in return (requires --crawl) |
| `crawl-hreflang-target-canonicalized` | Hreflang Targets Are Canonical | 5 (advisory) | warn | A crawled hreflang target names a different URL as its canonical (requires --crawl) |
| `crawl-isolated-url` | Isolated URL | 8 | fail | URL reachable only via canonicals, redirects, hreflang or rel=next/prev annotations, the sitemap, noindex,follow paths, or other isolated URLs (requires --crawl) |
| `crawl-canonical-form-drift` | Canonical Form Drift | 6 | warn | The site's canonicals agree on www and scheme, and on the trailing slash of one address; a page that names another host of the site, or the same host with or without `www.` where the page is served at the other, is reported on itself. Where both forms of the host serve one path, each naming itself, every page warns. Canonicals on another site, and those of error pages, are left out (requires --crawl) |
| `crawl-sitemap-date-drift` | Sitemap Date Drift | 4 | warn | Sitemap lastmod and schema dateModified fall on the same day, local or UTC. The entry is the one for the page's address with its query, tracking parameters left out |
| `crawl-pdf-size` | Linked PDF Size | 3 | warn | Linked PDF files are at most 10 MB; a missing Content-Length is skipped |

#### crawl-schema-noindex-conflict
- **What it checks:** A noindex page whose JSON-LD names a type that gives the page a rich result, each type counted once. `Organization` and `Person`, which many sites print on every page, and `FAQPage` and `HowTo`, for which Google shows no result any more, do not count
- **Fix:** First check whether the noindex is meant. Remove it if the page should be found in search; if not, nothing is lost and the markup may stay or go.

#### crawl-pagination-canonical
- **What it checks:** Page 2 and later of a series. Fails when the canonical names the first page (`/blog/page/3` to `/blog`), warns when it names another page of the series, or when the page is one of a filtered list and the canonical names the list without the filter (`/shop?color=red&page=2` to `/shop`, `details.droppedParameters`). Passes when the canonical is the same page of the same list with only parameters left out (`/shop?page=2`). The first page of a list may name another address (`/shop?page=1` to `/shop`), except where the list counts from 0. One product or article whose URL kept the number of the list it was opened from is not a page of a list. A page is paginated when one of these holds, and every rule that asks reads the same definition: the URL says so (`?page=N`, `?p=N`, `?pg=N`, `?offset=N`, `?start=N`, `?paged=N`, or `/page/N` and its translations, such as `/sayfa/N`, `/seite/N` and `/pagina/N`); the page has a `rel="next"` or `rel="prev"` tag; or the URL ends in a bare number and the page confirms that it counts pages, because its canonical is the same path without the number (`/blog/3` to `/blog`) or a next/prev tag names that path or the same path with another number. A bare number alone proves nothing: `/product/6` and `/blog/2024` are not paginated. Nor is `/t/topic/107/2` with the canonical `/t/topic/107`: when the path before the number ends in a number too, only a next/prev tag or a page parameter makes it a page of a series
- **Fix:** Each paginated page should have its own self-referencing canonical. Never canonicalize all to page 1.

#### crawl-sitemap-domain
- **What it checks:** The page URLs the sitemap lists, read through any sitemap index, against the audited host; the www and non-www forms both count. An address on a subdomain counts too when the file that lists it is on that host (robots.txt may name the sitemaps of several hosts), and so does an entry whose hreflang links name the audited host (`details.ownSitemapHostCount`). A plain text sitemap, one address on each line, is read like an XML one. More than 10% on another host fails, fewer warns. A sitemap that lists no URLs also warns; when no file of it could be read, the finding says which and why, and an RSS or Atom feed, which the audit does not read, is not measured. A sitemap that lists `http://` addresses of a site served on https warns here, once (`details.httpCount`, `httpUrls`): the checks that compare the sitemap with the crawled pages read `http://` and `https://` of one host as one address, on the default ports only. The crawl asks for such a page once, at the `https://` address. A sitemap that lists the other form of the site's host (`example.com` for a site on `www.example.com`, or the other way round) warns here once too, when a listed address redirects to the site's host (`details.otherHostFormCount`, `otherHostFormUrls`), and those checks read the two hosts as one. When both hosts serve the pages, `technical-www-redirect` reports it
- **Fix:** Remove cross-domain URLs from the sitemap. Every URL must be on the host the site is served on, not on the `www.` or bare form that redirects to it, and under the scheme the site is served on.

#### crawl-noindex-in-sitemap
- **What it checks:** Applies only to a page with noindex, read as Google reads it: any `robots` or `googlebot` meta tag, or an X-Robots-Tag that names no crawler or `googlebot`; `none` counts. `core-canonical-to-noindex`, `crawl-pagination-noindex`, `crawl-schema-noindex-conflict`, `crawl-indexability-conflict` and `i18n-hreflang-to-noindex` read it the same way. It reads the sitemap robots.txt names, or `/sitemap.xml` when it names none or that one is not there, and at most the first 3 sitemaps of an index. Fails when the page is listed at its own address, its query included and tracking parameters left out: a sitemap that lists `/` does not list `/?s=word`. Not measured when there is no sitemap, or none of its files could be read. In a crawl it also reads the sitemap URLs the crawl did not reach but checked (`check_sitemap_urls`): their page was never downloaded, so only the first response's `X-Robots-Tag` counts, when the answer was a 2xx and the header says `noindex` or `none` for every crawler or for `googlebot`. Such a URL has no page of its own, so it fails the rule on every page of the crawl, with the URLs in `details.sitemapOnly`. When the time limit, or a host the crawl gave up on, stopped those checks short and nothing failed, the rule is not measured (`could-not-verify`); with the checks off, each page is judged alone
- **Fix:** Either remove the page from the sitemap or remove the noindex directive.

#### crawl-indexability-conflict
- **What it checks:** The page against Googlebot's group in robots.txt (the `*` group when no group names Googlebot). A disallowed page warns either way: with noindex, Googlebot never fetches the page to read the directive; without it, the URL can still be indexed from links. Noindex comes from the `robots` or `googlebot` meta tag or the X-Robots-Tag header. Passes when no robots.txt can be read
- **Fix:** To keep a page out of the index, let crawlers fetch it and serve noindex; a robots.txt Disallow by itself still warns.

#### crawl-canonical-redirect
- **What it checks:** Follows the canonical URL hop by hop, up to six. Each hop is asked with HEAD, and again with GET when HEAD gets an error or no answer, so a server that refuses HEAD is not failed for it. Fails when the canonical, or the address it redirects to, answers 4xx or 5xx. An address that gives no answer or refuses the request (401, 403, 429) is not measured. A page without a canonical is not measured here (`core-canonical-present` reports it).
- **Fix:** Update canonical to point directly to the final destination URL. Where that is a file, a noindex or disallowed page, or another site, name the page's own address instead.

#### crawl-sitemap-url-limit / crawl-sitemap-size-limit
- **What it checks:** Each sitemap file on its own. Behind a sitemap index, every listed sitemap that was fetched is judged (at most 10 are fetched) and the index file itself is not. Each rule judges the largest file: `crawl-sitemap-url-limit` warns above 40,000 URLs and fails above 50,000 (a file of exactly 50,000 passes when another of its series has room, and is not measured when sitemaps of the index were not read, since the list may go on there); `crawl-sitemap-size-limit` warns above 40 MB and fails above 50 MB, measured uncompressed. Both report not measured when the sitemap is an index and none of its sitemaps could be fetched, or when the file is no sitemap
- **Fix:** Split large sitemaps into a sitemap index with multiple smaller sitemaps.

#### crawl-sitemap-duplicate-urls
- **What it checks:** Entries that differ only in a trailing slash or in the case of their escapes (`%c3`, `%C3`) are duplicates too. `duplicates` names them as the file has them, and `otherForms` the earlier spelling.
- **Fix:** Remove duplicate entries from sitemap. Each URL should appear once.

#### crawl-sitemap-orphan-urls
- **What it checks:** Every sitemap URL against the links of the crawled pages. When more than a tenth of the pages the crawl found were left unread (a page limit, a time limit), it lists the URLs no page read so far links to as an advisory warning, which does not count against the score; links to files and to pages robots.txt blocks do not count as unread, and it does not matter whether the page with the link was itself found in the sitemap alone. Addresses on hosts the crawl did not read are left out and counted apart (`outsideCrawlCount`). An address that redirects to a linked page counts as linked.
- **Fix:** Add internal links to sitemap-only URLs, or remove them from the sitemap.

#### crawl-blocked-resources
- **What it checks:** The Disallow rules Googlebot and Bingbot obey, one answer for the site. A rule for the file type (`/*.css$`) warns; one for files by name (`/assets/chat*.js`) is not such a rule, nor is one for another file type (`/wp-content/uploads/*.pdf$`) or for the folder of Shopify's web pixels (`/cdn/wpm/`). A rule for a directory that usually holds CSS or JS (`/wp-includes/`) is advisory, since the rule does not look whether a page loads a file from there; `js-blocked-resources` names the scripts a page does load.
- **Fix:** Unblock CSS and JS in robots.txt so search engines can render pages correctly.

#### crawl-blocked-images
- **What it checks:** Same-origin image URLs matched against robots.txt with the RFC 9309 matcher, as `Googlebot-Image` reads it: its own group, else Googlebot's, else `*`; a disallowed image cannot be crawled, so it will not appear in image search. Each URL is counted once, however often the page shows it. An image at most one pixel wide and high, which counts visits, is left out. Not measured when robots.txt was not fetched.
- **Fix:** Remove the disallow covering the image paths, or move images to an allowed path.

#### crawl-sitemap-in-robotstxt
- **Fix:** Add `Sitemap: https://example.com/sitemap.xml` to robots.txt. Where the audit looked for a sitemap and the site has none, the advice is to create one first.

#### crawl-sitemap-hreflang
- **What it checks:** The `<xhtml:link rel="alternate" hreflang>` children of the audited page's own `<url>` entry (the entry of the URL that served the page, else of the one asked for), the sitemap form of hreflang. Each alternate warns when its code is not an hreflang code or its region is not a country code (as `i18n-hreflang-region` reads it), when its href is not a full URL, when it has no `<url>` entry of its own in the sitemap, when that entry does not list this page back, or when robots.txt disallows it as Googlebot reads the run's reading (not judged on a staging audit). A sitemap read only in part leaves missing entries uncounted rather than flagged, and so does an alternate on another origin, which that site's own sitemap lists (`otherOriginNotListed`). Not measured when the sitemap was not read, the page is not in it, or its entry has no alternates. Only this rule reads sitemap alternates; the scored hreflang rules read the HTML. Advisory
- **Fix:** Give every alternate its own `<url>` entry listing the same set, itself included, with full URLs and valid codes

#### crawl-pagination-broken / crawl-pagination-loop / crawl-pagination-sequence
- **Fix:** Ensure pagination links are valid, non-circular, and sequential.

#### crawl-pagination-noindex / crawl-pagination-orphaned
- **What it checks:** `crawl-pagination-noindex` warns when a page with a `rel="next"` or `rel="prev"` tag carries noindex. `crawl-pagination-orphaned` warns when a paginated page, as `crawl-pagination-canonical` defines it, has neither tag; `?p=N` counts only where the page links to another number of the same list, because WordPress also numbers its posts that way
- **Fix:** Allow paginated pages to be indexed, and declare the series with `<link rel="next">` and `<link rel="prev">`.

#### crawl-pagination-isolated
- **What it checks:** A paginated page, as `crawl-pagination-canonical` defines it (`?page=N`, `/page/N`, or self-declared rel="next"/"prev"), that no internal anchor link points to. `?page=1` whose canonical is the list without the number passes. Crawl mode only. The crawl follows same-host rel="next"/"prev" targets within `max_pages` (after the pages found by links at the same depth), so a series reachable only through those tags is crawled and reported here; details give `paginationTargets`, how many such targets the crawl found and how many it fetched
- **Fix:** Link to the pagination series from ordinary anchors (e.g. a pager in the body), not only rel="next"/"prev" tags

#### crawl-sitemap-non-200
- **What it checks:** Every sitemap URL, read from the first response of that exact URL: the crawl's own fetch, or the status check a crawl makes of sitemap URLs it did not reach (`check_sitemap_urls`, on by default: up to 500 or `max_pages`, on the crawl's origin, allowed by its URL patterns and robots.txt, one URL from each child sitemap in turn), or what a check of a link to it learned in the same run. A URL listed with `http://` on a site crawled over https is read at its `https://` address, and the message says so (`readUnderCrawlScheme`); what the `http://` address itself answers is not asked. The same goes for an address on the `www.` or bare form of the site's host. 4xx and 5xx fail outright; 3xx and timed-out URLs warn. A URL that refused the crawl (401, 403, 429, or a bot protection page under any status) is counted apart (`refusedCount`) and never called broken: a visitor may get the page. A finding also says how many listed URLs were neither crawled nor checked. A check that got no answer is counted as not verified, never as broken. A URL neither crawled nor checked carries no reading (crawl-sitemap-orphan-urls still reports it as an orphan). When the time limit, or a host the crawl gave up on after repeated failures, stopped the checks short of the cap and none found an error, the rule is not measured (`could-not-verify`), and the message says which; with the checks off and no listed URL crawled, it is not measured (`not-requested`); when no listed URL is one the crawl would request (another origin, or kept out by its URL patterns or robots.txt), it is not measured (`not-applicable`). Details break the checks down per child sitemap and name sitemaps that could not be read
- **Fix:** Remove dead URLs from the sitemap, and list final destination URLs instead of redirecting ones

#### crawl-sitemap-non-canonical
- **What it checks:** Sitemap URLs whose canonical link element resolves to a different URL. The sitemap says "index this", the canonical says "index that", and the canonical wins. A sitemap URL the crawl only status-checked is reported when its 2xx answer names another URL as canonical in the HTTP `Link` header; its HTML is not read, so it is otherwise skipped, like URLs the crawl did not visit. A canonical that is the listed address itself never counts, whichever form of the host the page was crawled on, and an address listed in several forms counts once. A sitemap URL that redirects or answers with an error is `crawl-sitemap-non-200`'s finding and is only counted here (`redirectedCount`, `errorPageCount`); a canonical that redirects back to the listed URL is `crawl-canonical-redirect`'s. A canonical whose address the crawl did not fetch is read from what `crawl-canonical-redirect` asks for; where nothing was asked (that rule is off, or the canonical is in a `Link` header), the finding says to check what the target answers first (`targetsNotAsked`). Not measured when the canonical of no listed URL was read
- **Fix:** List only canonical (self-referencing) URLs in the sitemap

#### crawl-sitemap-disallowed
- **What it checks:** Sitemap URLs that robots.txt disallows, a direct contradiction between the two crawl signals. When no robots.txt content was captured and nothing was disallowed anywhere, the rule reports unmeasured rather than a vacuous pass
- **Fix:** Remove the URL from the sitemap or the Disallow from robots.txt; a disallowed page may be indexed blind (URL only)

#### crawl-sitemap-cross-duplicates
- **What it checks:** Page URLs declared by more than one sitemap document of the same kind. An image, news or video sitemap, in which every entry carries that extension, names pages the plain sitemap lists too, and does not count against it (`alsoInMediaSitemapCount`). A URL repeated inside one file counts once here. `crawl-sitemap-duplicate-urls` checks the combined URL list of every fetched sitemap file instead, so a URL listed in two files trips both rules. Informational: crawlers dedupe on their side
- **Fix:** Assign each URL to a single sitemap; overlapping declarations usually mean sitemap ownership is unclear

#### crawl-canonical-to-noindex / crawl-canonical-to-disallowed
- **What it checks:** The page's canonical target is itself noindex, or disallowed by robots.txt, so the page hands indexing to a URL that cannot be indexed or even fetched. Self-referencing canonicals pass. Uncrawled targets report unmeasured. When a noindex target answered with an error, the finding names the error
- **Fix:** Point the canonical at an indexable, crawlable URL, or remove the noindex/Disallow from the target

#### crawl-canonical-chain
- **What it checks:** The canonical target is itself canonicalized to a different URL (A → B → C). Each hop weakens the signal and the final destination may not be the intended one. Loops are reported by crawl-canonical-loop instead. A target that redirects is read at the page it leads to. Where the target answers with an error, the finding says so instead of naming the error page's own canonical; a target that refused the crawl is not measured
- **Fix:** Point the canonical directly at the final destination URL

#### crawl-canonical-loop
- **What it checks:** Following canonical targets leads back to an already-visited URL (A ↔ B), leaving search engines no final destination. A redirect is not a canonical: a URL stands for the page it redirects to, so a page whose canonical redirects back to it is no loop (`crawl-canonical-redirect` reports that canonical), while A ↔ B still fails when one of them is named under an old URL that redirects to it
- **Fix:** Make every page in the loop canonicalize to a single final URL

#### crawl-hreflang-to-noindex / crawl-hreflang-to-disallowed
- **What it checks:** Outgoing hreflang annotations whose crawled targets are noindex or disallowed by robots.txt. The annotation asks for the target to be served while the target cannot be indexed or fetched, so the localized cluster can break down. The crawl follows same-host hreflang targets within `max_pages`, after the pages found by links at the same depth. Targets the crawl never visited are skipped, and so, by `crawl-hreflang-to-noindex`, are those that answered with an error or a bot check: the noindex there is not the target's own (`i18n-hreflang-to-broken` reports the error). `crawl-hreflang-to-noindex` gives `targetsCrawled` of `hreflangCount`; when none were read the rule is not measured
- **Fix:** Remove noindex/Disallow from the hreflang targets, or drop the annotations pointing at them

#### crawl-hreflang-disallowed-target
- **What it checks:** The mirror direction: this page is disallowed by robots.txt while other crawled pages point hreflang annotations at it, so its return tags can never be confirmed
- **Fix:** Remove the robots.txt Disallow for this URL, or remove the hreflang annotations pointing at it

#### crawl-hreflang-incoming-conflict
- **What it checks:** The incoming side of hreflang conflicts: annotations from OTHER crawled pages that target this URL must agree on a single language/region code. The page's own annotations are excluded (i18n-hreflang-conflicting's job), also when the crawl read them again under a URL that redirects to the page. x-default never conflicts, because it is a fallback, not a language claim
- **Fix:** Make every page in the hreflang cluster annotate each member URL with the same single language/region code

#### crawl-hreflang-reciprocity
- **What it checks:** Every crawled hreflang target of this page annotates this page in return (return tags), because annotations are only honoured when mutual. Warns rather than fails, since missing return tags are usually a template gap. Targets the crawl never visited, or that answered with an error, are skipped, and details give `targetsCrawled` of `hreflangCount`; when none were read the rule is not measured. The advice names the side to change: a page that gives its own address without the parameters (`/list?page=3` to `/list`), or gives a target that other pages of its language give too, has the wrong address itself, and so does one whose target redirects (`redirectsTo`). When the target and this page both name one other address for this page's language, the message and `namesInstead` give it: the set has the wrong address, not a missing tag. A page whose canonical names another address (`/a?ref=1` with the canonical `/a`) is not compared (`not-compared`) when the targets annotate that canonical; targets that annotate neither still warn
- **Fix:** Add reciprocal hreflang annotations on the target pages pointing back at this URL, or use the address this page is served at in the whole set. When the target is not this page's translation, correct the annotation on this page instead

#### crawl-hreflang-target-canonicalized
- **What it checks:** Each hreflang target of this page, other than the page itself (under the URL it was asked for or the one that served it), against the canonical the crawl recorded for the target. A target whose page names a different URL as canonical warns, since the annotation then points at a URL Google folds into another one; the message names the first. Targets with no canonical, or a self-canonical, pass. A target the crawl saw redirect to another page is left to `i18n-hreflang-to-redirect` (`redirecting` in the details), and one that answered 4xx or 5xx or redirected in a loop to `i18n-hreflang-to-broken` and `i18n-hreflang-to-redirect` (`failed`). Targets the crawl could not read are counted by why, from the run's robots.txt reading as `crawl-hreflang-to-disallowed` judges them: `robotsBlocked`, `otherOrigin` (another site's), or `notCrawled` (not fetched, or no answer). When none could be read the rule is not measured: not applicable when every target redirects, failed or is disallowed, since other rules report those, otherwise could not verify. The page's own self-annotation is left to `i18n-hreflang-to-non-canonical`. Advisory, crawl mode only
- **Fix:** Point each annotation at the URL its page names as canonical

#### crawl-isolated-url
- **What it checks:** How the crawl discovered this URL (internal link, canonical tag, redirect, hreflang annotation, rel=next/prev link, XML sitemap, or the crawl entry point). Fails when no anchor link points to it (found only via a canonical, a redirect, an hreflang annotation, a rel=next/prev link or the sitemap), when the only page that links to it is the page itself, when every linking page is noindex,follow, or when every linker is itself isolated: no links lead to it from the start page, over redirects and canonical forms too. A link to an address that redirects here counts (`throughRedirects`), and so does one to another form of the page whose canonical names it (`throughCanonicals`), as `links-orphan-pages` counts it. The crawl entry point always passes. Not measured for a page that is noindex or names another page as canonical. When more than 10% as many linked pages were left unread as were crawled, the finding says so and does not count against the score. Crawl mode only
- **Fix:** Link to the page from ordinary anchors on relevant, indexable pages; do not rely on canonicals, redirects or the sitemap for discovery

#### crawl-pdf-size
- **Warn:** A linked `.pdf` reports `Content-Length` above 10 MB. Up to eight PDF links are checked with HEAD. A missing length is skipped. A page with no PDF links passes.

---

<a id="schema"></a>

### Structured Data (25 rules)

Checks for valid JSON-LD, Schema.org markup, and rich snippet eligibility.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `schema-present` | Structured Data Present | 25 | warn/fail | Fails with no JSON-LD, microdata, or RDFa (`typeof`); warns with microdata or RDFa only. Open Graph `property=` tags do not count |
| `schema-valid` | Structured Data Valid JSON | 25 | warn/fail | Each JSON-LD script parses as JSON: some invalid warns, all invalid fails. Not measured without JSON-LD |
| `schema-type` | Structured Data Type Present | 25 | warn/fail | Each JSON-LD script declares @type: some missing warns, none fails. Not measured without JSON-LD |
| `schema-required-fields` | Structured Data Required Fields | 25 | warn/fail | Required properties of Recipe, Event, Course, JobPosting, HowTo, Person, SoftwareApplication, WebApplication and MobileApplication; other types have rules of their own or no requirement. Not measured when the page has none of them |
| `schema-article` | Article Schema | 12 | warn | Article markup has a headline, an author, dates and an image; Google recommends them and requires none |
| `schema-article-missing` | Article Without Article Schema | 4 (advisory) | warn | A blog post, news article, customer story or guide carries Article markup, in any language its English address names; not measured on other pages, developer documentation among them |
| `schema-breadcrumb` | Breadcrumb Schema | 8 | warn | Pages other than the homepage have a BreadcrumbList in JSON-LD, RDFa, or microdata with at least 2 items |
| `schema-faq` | FAQ Schema | 8 | fail | Validates FAQPage structure |
| `schema-local-business` | LocalBusiness Schema | 10 | warn/fail | Validates LocalBusiness for local SEO |
| `schema-organization` | Organization Schema | 8 | warn | Every Organization is named; the homepage's also has a URL and a logo |
| `schema-product` | Product Schema | 12 | warn/fail | Validates Product for e-commerce |
| `schema-review` | Review Schema | 10 | warn/fail | Validates Review/AggregateRating |
| `schema-video` | Video Schema | 10 | warn/fail | Validates VideoObject |
| `schema-website-search` | WebSite Schema | 8 | warn | The homepage has WebSite markup with the name and URL Google uses for the site name |
| `schema-entity-id` | Schema Entity @id | 8 (advisory) | warn | Organization, WebSite, Person, and Business entities use an absolute @id; a review's author or a company's founder needs none |
| `schema-rating-scope` | AggregateRating Scope | 8 | warn | AggregateRating is not on a legal or account URL, and ratingValue is visible |
| `schema-entity-conflict` | Schema Entity Conflicts | 6 | warn | One absolute @id does not carry two logos on pages of one language, or two phone numbers (requires --crawl) |
| `schema-entity-dangling` | Dangling Schema References | 6 | warn | Absolute @id references (publisher, author, isPartOf, about, brand, and others) are declared somewhere in the crawl (requires --crawl) |
| `schema-entity-type-drift` | Schema Type Drift | 5 | warn | One absolute @id keeps the same @type across the crawl (requires --crawl) |
| `schema-entity-split` | Split Schema Identity | 6 | warn | One organization or person name is not published under two absolute @ids (requires --crawl) |
| `schema-main-entity-page` | mainEntityOfPage Address | 3 | warn | mainEntityOfPage in JSON-LD names this page or its canonical. Advisory |
| `schema-google-required` | Google Rich Result Fields | 5 (advisory) | warn | The fields Google Search documents as required for a rich result are there, for the types and fields no other rule reports |
| `schema-vocabulary-terms` | Schema.org Names | 5 (advisory) | warn | Every type and property is one schema.org has, spelled as it does |
| `schema-vocabulary-usage` | Schema.org Property Use | 3 (advisory) | warn | Each property is on a type schema.org lists it for, and holds a type it lists for it |
| `schema-vocabulary-values` | Schema.org Values | 4 (advisory) | warn | Dates, durations, numbers, addresses and enumeration members are in the form schema.org gives them |

#### Which markup these rules read
- `schema-article`, `schema-faq`, `schema-local-business`, `schema-organization`, `schema-product`, `schema-review`, `schema-video`, `schema-website-search` and `schema-rating-scope` read a type from JSON-LD, or, when the page's JSON-LD has none of it, from its microdata and RDFa. `schema-breadcrumb` and `schema-present` read all three. `schema-valid`, `schema-type`, `schema-required-fields` and the `schema-entity-*` rules read JSON-LD only.

#### schema-present
- **Added by a script:** Where the HTML has none and a script of the page names `application/ld+json`, the script may add it. The page is not measured without a render, and with one the rendered page is read.
- **Other vocabularies:** RDFa such as `typeof="foaf:Image"`, which a content management system may write on every image, is not schema.org. A page with nothing else warns, and the message names the types.
- **Fix:** Add `<script type="application/ld+json">` with appropriate schema for the page type.

#### schema-valid
- **Fix:** Fix JSON syntax errors. Validate at https://search.google.com/test/rich-results

#### schema-type / schema-required-fields
- **Fix:** Include `@type` and all required properties for the chosen schema type.
- **Apps:** SoftwareApplication, WebApplication and MobileApplication need `name`, `offers`, and one of `aggregateRating` or `review` ([Google's software app page](https://developers.google.com/search/docs/appearance/structured-data/software-app)). A missing `name` or `offers` fails; only the rating or review missing warns, and the message says that the app is not eligible for the rich result without one. Mark up a rating only when it is real and visitors can see it on the page. An app nobody has rated yet should leave it out, and gets no rich result until then. The price inside `offers` is not checked.
- **Nested nodes:** A node inside another (`mainEntity`) is held to its type when it describes its thing. What a page is `about` is held to it only when it has the page's own name: a guide to connecting with an app has no price or rating of that app to give. One with only a name, a URL and an image points at something described elsewhere, and the subject of a review is not checked. JSON-LD that does not parse is `schema-valid`'s finding alone.

#### schema-article
- **Required (missing fails):** headline. **Recommended (missing warns):** author, datePublished, dateModified, image, the properties Google lists. An `author` given as a plain string instead of a Person or Organization warns, and so does an author with a `@type` and no `name`; one given by `@id` alone is not judged.
- **Dates:** `datePublished` and `dateModified` that are not ISO 8601 warn (`06/07/2026`, `2026-6-22T14:36:1Z`). Only the date is judged, so `2026-07-04 15:54:28` passes. The rendered page's dates count when there is one; without it, a page whose inline script may rewrite the dates in its JSON-LD is not judged.
- **Whose articles:** The page's own. An entry of a list, a translation (`workTranslation`, `translationOfWork`) or a bare `@id` that names an article of another page is not judged, and neither is a section of the article (`hasPart` with an address that has a fragment).

#### schema-article-missing
- **Asked of:** Pages that show they are an article by more than one sign, as `eeat-author-byline` says it. What is asked for, the schema.org markup, is no such sign here.
- **Recipes:** A page with Recipe markup of its own is not measured: that markup has the author, the date and the image, and a rich result of its own.
- **Copies:** Neither is a page whose canonical names another page, as `content-word-count` says it.

#### schema-breadcrumb
- **What it checks:** Pages two or more levels below the homepage, or below a language's front page such as `/de` or `/gb/en/` when the page's `lang` names that language: `/de/preise` is as close to it as `/pricing` is to `/`.
- **Warn:** In JSON-LD, an item without a `name`, an item other than the last without `item`, and positions that do not start at 1. The items may stand in any order. A list without positions, and an item given by an `@id` this page does not describe, are not judged. On a page no search shows, neither a missing list nor its items are.
- **Fix:** Add BreadcrumbList with at least 2 itemListElement items, numbered from 1.

#### schema-faq
- **What it accepts:** A list in `mainEntity`, or one Question without a list. A Question or an Answer given by `@id` is read where the page's JSON-LD declares it.
- **Fix:** Each Question in mainEntity needs `name` and `acceptedAnswer` with `text`.

#### schema-local-business
- **What it checks:** LocalBusiness and all its schema.org subtypes (Restaurant, Hotel, FurnitureStore). A business that is only named, such as an offer's seller, is not judged.
- **Fix:** Include name, address (as PostalAddress), telephone, openingHoursSpecification, geo coordinates.

#### schema-organization
- **What it checks:** Nodes with the same `@id` are one organization, and are judged by the fields they have together.
- **Warn:** The message names the property that holds the Organization without a name ("Organization in parentOrganization missing: name") where it stands inside another node.
- **Fix:** Give each Organization a `name` (or `legalName`), and the homepage's a `url` and an absolute `logo` URL.

#### schema-product
- **What it checks:** A name and one of offers, review and aggregateRating (Google, "Product snippet"); an offer without an image warns, since a merchant listing needs one; an `AggregateOffer` does not, since merchant listings take none. A ProductGroup needs a name, and its variants the rest. Two or more variants with one `sku` warn, unless each of them has a GTIN (of any length), an ISBN or an MPN of its own; a variant without a sku does not. A product that is only named (itemReviewed, isRelatedTo, isPartOf) is not judged.
- **Fix:** Include name, image and offers with price and priceCurrency (`lowPrice` and priceCurrency on an AggregateOffer). Missing sku, gtin, brand or reviews are listed in the details and do not warn.

#### schema-review
- **Warn:** A `ratingValue` outside `worstRating` to `bestRating` (1 to 5 where the markup gives none), or written with a decimal comma. "60%" and "6/10" carry their own scale. A `datePublished` that is not ISO 8601, read as in `schema-article`.
- **Fix:** Include author, and reviewRating with ratingValue. A review that stands alone also needs itemReviewed; one inside the thing it reviews does not.

#### schema-video
- **What it checks:** Besides the required fields, `contentUrl` or `embedUrl`; a `contentUrl` that is the page's own address warns, and so does an `embedUrl` that is a YouTube watch page (`youtu.be/…`, `youtube.com/watch`) and not its player (`youtube.com/embed/…`).
- **Fix:** Include name, thumbnailUrl, uploadDate. Use ISO 8601 for duration (PT1M30S).

#### schema-website-search
- **What it checks:** The homepage only, where Google reads the site name shown in results. An address with a query (`/?page=news&id=3`) is the homepage only when its canonical is the bare `/`, as for `/?utm_source=…`, or `/` redirects to it, and it is not noindex. A SearchAction is not asked for: Google retired the sitelinks search box in November 2024.
- **Fix:** Add WebSite schema with `name` and `url` to the homepage.

#### schema-rating-scope
- **What it checks:** `ratingValue` in the text of the page as it is written, without closing zeros (`4.80` as 4.8) or rounded to one decimal, with a point or a comma. A whole number counts as "3 out of 5" or in an element whose class names a rating.

#### schema-entity-dangling
- **What it leaves out:** A page address in `mainEntityOfPage` that is the page's own or one of another site. It names a page, not an `@id`.

#### schema-entity-id
- **Warn:** The message names the property that holds the node ("Organization in parentOrganization missing @id") where it stands inside another one; the details give its name.

#### schema-entity-split
- **Warn:** The same organization or person name is published under two or more absolute `@id`s. Needs a crawl of at least two pages. Relative `@id`s are ignored. Names are compared by their letters and numbers, in any script, without regard to case. Reported on the pages that publish the name. A page whose canonical is on another host describes that site, and is left out.

#### schema-main-entity-page
- **What it checks:** The address in `mainEntityOfPage` (a URL, or a node with an `@id` or `url`) against this page's address and its canonical. A page reached by a query (`/?profile=ada`) without a canonical passes when its `og:url` names the same address (`/profile/ada/`). Scheme, `www.`, a trailing slash, the query and the fragment are left out. Not judged: a page whose items name several pages, an item about another page that this page links to, and an address on another site. Advisory
- **Fix:** Write the page's own canonical address, language folder included

#### schema-google-required
- **What it checks:** JSON-LD, microdata and RDFa against the required fields in Google Search Central's page for each result. Nodes that share an `@id` are read as one item, a variant takes what its ProductGroup gives, and a text or a pointer off the page counts as given.
- **Which items:** The top level of a page, its `mainEntity`, and the places Google's documentation names (`offers`, `review`, `video`). For an item in any other place, such as what a page is `about`, Google does not say whether it is read as a result: what it lacks is reported, and the finding says that. An item that only names a thing described elsewhere is asked for nothing: one in `mentions` or `itemReviewed`, one with no more than a name, an address and a picture, or one whose `@id` is on another page. Neither are results Google no longer shows (FAQ, how-to).
- **Not said twice:** A field that `schema-product`, `schema-review`, `schema-video`, `schema-local-business`, `schema-breadcrumb`, `schema-website-search` or `schema-required-fields` judges stays with that rule.

#### schema-vocabulary-terms / schema-vocabulary-usage / schema-vocabulary-values
- **What they check:** JSON-LD, microdata and RDFa against the schema.org vocabulary, release 30.1. Names of other vocabularies, and markup under an `@context` that is not schema.org's, are not checked.
- **No finding:** A text or an address where schema.org expects a thing, a Role in front of a value, a property from any type above the item's own or from another of its types, and a term schema.org has replaced (the page panel notes it).
- **Message:** Names the type and field (`Offer.Url`) and no value, so a mistake of a template is one finding for all its pages. The details have the problem and the documentation it is from.

---

<a id="content"></a>

### Content (27 rules)

Analyzes text quality, readability, headings, and duplicate content.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `content-word-count` | Word Count | 4 | warn/fail | Checks content length for thin content |
| `content-reading-level` | Reading Level | 3 | warn | Analyzes readability using Flesch-Kincaid; reads sentences only, and is not measured on lists of pages, labels and tables |
| `content-keyword-stuffing` | Keyword Stuffing | 5 | warn | Running text that repeats one term far more than natural writing would |
| `content-article-links` | Article Link Density | 4 | warn | Checks an article's link-to-content ratio; code and program output in a `<pre>` and readers' comments are not counted as text, and too many links are looked for in its paragraphs; other pages only record it |
| `content-broken-html` | Broken HTML | 4 | warn/fail | Block elements inside inline ones, images with no source (one a script binds, such as `:src` or `ng-src`, has one), and elements HTML removed |
| `content-meta-in-body` | Meta Tags in Body | 8 | warn/fail | `<meta>`, `<title>` and icon links written in `<body>`; warns when every one repeats what `<head>` already has; share tags and canonicals are left to the rules that score them |
| `content-mime-type` | MIME Type Validation | 5 | warn/fail | Validates Content-Type header |
| `content-duplicate-description` | Duplicate Description | 5 | warn/fail | A meta description another crawled page also uses warns (requires --crawl); a missing description fails in any audit; length is not judged |
| `content-heading-hierarchy` | Heading Hierarchy | 1 (advisory) | warn/fail | Checks H1-H6 hierarchy sequence |
| `content-heading-length` | Heading Content Length | 1 | warn | Headings over 70 characters |
| `content-heading-unique` | Unique Heading Content | 1 | warn | Checks for duplicate heading text on page |
| `content-text-html-ratio` | Text to HTML Ratio | 7 (advisory) | warn/fail | Checks text to HTML code ratio |
| `content-title-same-as-h1` | Title Same as H1 | 6 (advisory) | warn | Detects identical title and H1 |
| `content-title-pixel-width` | Title Pixel Width | 7 | warn/fail | Checks title fits SERP pixel limit |
| `content-description-pixel-width` | Description Pixel Width | 6 | warn/fail | Checks description fits SERP pixel limit |
| `content-duplicate-exact` | Exact Duplicate Content | 8 | fail | Detects pages with identical visible text (requires --crawl) |
| `content-duplicate-near` | Near-Duplicate Content | 7 | warn/fail | Detects pages with very similar main content; the options of a select are not compared (requires --crawl) |
| `content-title-same-as-description` | Title Same as Meta Description | 4 | warn | Detects identical title tag and meta description text |
| `content-duplicate-h1` | Duplicate H1 Across Pages | 5 | warn | Detects pages whose H1 text is identical to another crawled page (requires --crawl) |
| `content-mojibake` | Mojibake In Visible Text | 8 | fail | Visible text contains UTF-8 decoded as Latin-1 or Windows-1252 |
| `content-unrendered-markup` | Unrendered Markup | 6 | warn | Literal Markdown such as **bold** outside code and pre |
| `content-placeholder-text` | Placeholder Text | 8 | warn/fail | Unrendered template syntax or TODO/FIXME notes in visible text. A template under `v-cloak` or `ng-cloak` is read after rendering |
| `content-stale-copyright` | Stale Copyright Year | 2 | warn | Footer copyright year is behind the current year |
| `content-date-agreement` | Date Agreement | 5 | warn | datePublished, time datetime, and a year in the URL disagree |
| `content-hidden-text` | Hidden Text | 6 | warn | Long text hidden with an inline style, excluding nav, dialogs, popovers, and sr-only |
| `content-thin-vs-site` | Thin Versus Site Norm | 4 | warn | A page is not far shorter than the median page of the same kind (requires --crawl) |
| `content-title-pattern` | Title Template | 3 | warn | The title keeps the suffix most of the site uses (requires --crawl) |

#### content-word-count
- **Pass:** >= 300 words. **Warn:** 100-299 (thin). **Fail:** < 100 (extremely thin). A noindex page is not measured, and neither is one whose canonical names another page, as no search result shows it. A canonical that names the homepage, the folder the page is in or the first page of its list is as likely a mistake, so there the page is judged; and one that writes the page's own address another way (`www`, the scheme, a closing slash, `.html`) names no other page. In a crawl the page is judged as well where no search result can show the other one either: it answers with an error, its host name does not exist, its redirects run in a loop, it is noindex or closed by robots.txt, or its redirects end at such a page or back at this one. So are all pages of a crawl in which every page, the homepage too, names the same other page. An address the crawl did not read or ask, or that refused it (401, 403, 429), is taken at its word. `schema-present`, `schema-breadcrumb`, `schema-article-missing`, `core-description-length`, `content-title-pixel-width`, `content-description-pixel-width`, `content-keyword-stuffing`, `geo-semantic-html` and `geo-content-structure` ask the same. A visitor's own page (basket, sign-in, lost password, favourites) with less than 300 is not measured, and neither is the empty shell of an application that was not rendered: an empty root with a script to fill it, a skip link beside it or not. Nor is a page of under 100 words with a part of `<main>` that React left to the browser (`<!--$!-->`), unless the part is a small thing in a line, a list item or a button, or the server found no such page; the duplicate checks and `content-thin-vs-site` leave such a page out as well. A root with a main region, a form field or a picture in it is not empty when the page has a word of its own. Any other body without a heading is a shell only when an application's own script (`main.4f2a.js`, `/_next/static/`) or a request for JavaScript stands beside a body that shows nothing. A page that is a picture, a map of links or a frame, or is empty but for visit counters, consent and chat scripts, is judged on its own words, and the advice says what it shows. The text of a closed accordion or tab counts, under `hidden` or `aria-hidden`; under `aria-hidden`, forms, menus, windows and copies of slides or titles do not. A menu of all pages inside `<main>`, before the title, and the content of a `<template>` are not counted. Text a framework streams in after the frame of the page is counted where its script puts it. Words of scripts without spaces, such as Chinese, are found by the segmenter of the runtime. A pattern a script fills in (`${item.title}`, `{{ product.name }}`) is not a word, and a page with less than 300 that holds one is not measured without a render, unless it stands in code, in the basket, in a hidden part or a box that opens over the page, or on a documentation page.
- **Fix:** Check that the page says what a visitor came for, and add what is missing. The check asks for 300 words; past that, length is no aim in itself.

#### content-reading-level
- **Optimal:** 60-70 Flesch-Kincaid (8th grade level, accessible to general audience).
- **What it reads:** the main content. Where text runs on for more than 35 words between full stops (menus, tables, card grids), or on a page of under 150 words, only paragraphs written as sentences are read; with fewer than 100 such words, or when they are less than half of a page that runs on, it is not measured.
- **English only:** the formula and its syllable counter are English. A page that declares another language, or whose words are not nearly all ASCII, is reported as not measured, and the message says which of the two it was.
- **Fix:** Under 50, use shorter sentences, simpler vocabulary, bullet points. Over 80, check that the page says enough; a page that is meant to be easy to read is fine.

#### content-keyword-stuffing
- **What it reads:** Running text: lines of 15 words or more, outside lists, tables, headings, labels, forms, code and the cards of other pages. The same sentence under each price of a table is read once. The names the page gives its site, company and products are not counted, so a word of such a name never warns, however often it is repeated: a deliberate limit, as nothing on the page tells a name from a keyword. A term warns only when it is as frequent in the whole main content, except on a list of other pages.
- **Fix:** Write for the reader and vary the wording rather than repeating one keyword.
- **Not counted:** tables, dates, and the length printed under a video or post ("52 min"). A word in a list of links to other pages does not count as repeated, and neither do the copies of one hidden explanation that a glossary writes beside each use of a term. The short text of a link or button ("Read story") counts once when links with that text lead to three or more pages.
- **English only:** the stopword list and thresholds are English, so other languages are reported as not measured, the same way as `content-reading-level`.

#### content-heading-hierarchy
- **Valid:** H1 -> H2 -> H3. **Invalid:** H1 -> H3 (skips H2). A menu's headings before the H1, and one that is neither drawn nor read out, do not start the page.
- **Fix:** Use proper heading sequence without skipping levels.

#### content-heading-length
- **Too long:** over 70 characters warns. Parts marked `aria-hidden`, such as the "#" of an anchor link, the style sheet of an icon and the line breaks of the source are not counted. A heading in a `<template>`, or one that holds `{{ }}`, is not measured. There is no minimum: "FAQ" is a complete heading.

#### content-heading-unique
- **Not counted twice:** a heading in a `<template>`; a block written once for narrow screens and once for wide ones, by class names (`hidden md:block`, `elementor-hidden-mobile`) or by media queries in the page's own `<style>`; a heading hidden from the screen (`sr-only`) whose whole text is `aria-hidden`.
- **Fix:** Write unique headings for each section. Duplicate headings confuse content structure.

#### content-text-html-ratio
- **Fix:** Increase visible text content relative to HTML markup. Remove unnecessary code.

#### content-title-same-as-h1
- **Fix:** Differentiate the title tag and H1. Title for SERPs, H1 for on-page context. Where the first H1 is a logo and another names the subject, add the subject to the title.

#### content-title-pixel-width / content-description-pixel-width
- **Thresholds:** a description over 920px of 14px Arial warns and over 990px fails. Google publishes no limit. A line break and the spaces around it are measured as one space. For Chinese, Japanese and Korean the advice names about 65 characters, as theirs are twice as wide.
- **Not judged:** the title of a `noindex` page, which no search result shows.
- **Fix:** Keep title under ~580px and description under ~920px to avoid SERP truncation.

#### content-duplicate-exact / content-duplicate-near
- **What they check:** Each page a search engine would index against every other. A URL that only redirects is not compared (`Not compared: redirects to …`), so a page is not a duplicate because an old address leads to it. When the crawl met a page only through URLs that redirect to it, one of them stands for the page. A page whose HTML holds no text but its menu and footer is not compared with pages of other titles (`Not compared: …`). Where a page holds code samples (`<pre>`), near-duplicates have to be alike without them too. Pages linked with hreflang are compared as well: the same text in both means one was not translated. `content-duplicate-near` leaves out versions for other regions of one language (`en` and `en-SG`), which may read the same, and lists them in `regionalVersions`: the `lang` of both pages and every hreflang code given to either have to name that language, and the codes have to differ. `content-duplicate-exact` still reports them. Near-duplicates are compared by the first 500 words of the main content; on a longer page the message says so (`comparedWords`).
- **Fix:** Consolidate duplicate pages with canonical tags or 301 redirects. Rewrite near-duplicate content.

#### content-broken-html
- **What it checks:** A block element directly inside `<span>`, `<em>`, `<strong>`, `<b>`, `<i>` or `<label>`; an `<img>` with no source of any kind; `<center>`, `<font>` and other removed elements; one attribute written twice in a tag, of which a browser drops the second; an address whose closing quote is missing, so that the markup after it is read as part of it. Duplicate ids, empty headings and nameless buttons are the accessibility rules' findings.
- **Fix:** Use an HTML validator, and start with the nesting errors.

#### content-meta-in-body
- **What it checks:** `<meta>` and icon links written in `<body>`, counted apart; a `<title>` there is `htmlval-title-outside-head`'s finding. Microdata `<meta itemprop>` and RDFa `<meta property>` inside a `typeof` or `vocab` element are structured data and pass. Position is read from the source: tags written in `<head>` after an element that closes it early are noted in `details.afterHeadBreak` and left to `htmlval-invalid-head`. `initial-scale=1` and `initial-scale=1.0` are one value. A canonical in `<body>` is `core-canonical-outside-head`'s finding, and an `og:*` or `twitter:*` tag in `<body>` is missing for the share-preview rules (`social-tags-in-body` names it), so neither is counted here.
- **Fix:** Move document `<meta>` and `<title>` tags to `<head>`.

#### content-mime-type
- **Fix:** Configure server to send `Content-Type: text/html; charset=utf-8`. With no charset in the header or the HTML, `htmlval-missing-charset` scores it alone. A charset name no browser knows warns, and the page is read as UTF-8.

#### content-duplicate-description
- **Fix:** Write a description for each page that summarizes it and differs from the other pages. No length is required: `core-description-length` notes one over 160 characters as a hint.

#### content-title-same-as-description
- **What it checks:** The title tag and meta description contain identical text. Title and description serve different purposes in search results; identical text wastes the SERP snippet
- **Fix:** Write a distinct meta description that expands on the title and encourages clicks from search results

#### content-duplicate-h1
- **What it checks:** This page's H1 is the exact same text as the H1 of at least one other crawled page. Identical H1s suggest templated or duplicated content. Requires `--crawl`. A missing or empty H1 reports not measured, because the heading rules cover that case. An H1 of invisible characters is an empty one. Pages that name each other in hreflang may share an H1, and two pages in different languages one that is only the site's name. Only the first H1 is compared; the message says so where the page has another, `otherH1`
- **Fix:** Give each page a distinct H1 that describes its specific content. Where the addresses show one page, redirect or name a canonical instead

#### content-mojibake
- **Not the page's own:** What a reader's comment holds does not fail the page; the message says so and `byOthers` shows it. A quotation is read: whoever wrote it, this page broke its characters. A page whose title or H1 names character encoding passes.
- **Fail:** Visible text contains a UTF-8 sequence decoded as Latin-1 or Windows-1252, such as a curly apostrophe shown as `â€™`, or the replacement character `U+FFFD`. That character alone beside words about it (`U+FFFD`, "replacement character") is shown on purpose. `samples` start near the corrupted spot, and name a text that repeats once.
- **Fix:** Re-save the source as UTF-8 and serve `charset=utf-8`. Where the sign stands before "...", the text was cut inside a letter: count characters, not bytes.

#### content-unrendered-markup
- **Not the page's own:** Readers' comments and quotations are not read, and a page whose title or H1 names Markdown passes.
- **Warn:** Literal Markdown (`**bold**`, `[label](url)`) outside `code` and `pre`. Blanks to fill in (`___`) and masked names (`A***`), footnote marks after a word (`19:15**`) and names in code (`__DIR__`, `file__a1B__.js`) are not Markdown. On a page that names Markdown or a language like it (AsciiDoc, reStructuredText, MediaWiki), marks after "for example" or the like are an example, and on any page so are marks in a table beside the cell that shows their effect.
- **Fix:** Render the field to HTML before publishing.

#### content-placeholder-text
- **Not the page's own:** Readers' comments and quotations are not read, and a page whose title or H1 names templates or a template language passes. Documentation shows template syntax as an example; a `TODO:` left in it is still reported.
- **Fail:** `{{ }}`, `{% %}`, `<% %>`, or `[object Object]` in visible text. **Warn:** `TODO:` or `FIXME:`. Syntax a page shows on purpose passes and is listed in `examples`: its paragraph names merge tags, variables or placeholders, or has "e.g." or "for example" before it, in English, Turkish, German, French, Spanish or Italian; or the words before its list or quotation do; or it stands in a box named for code. Text under a condition of Vue, Alpine or Angular, or hidden inline, is not in view. On a documentation page (`docs.` hosts, `/docs/`, `/reference/`) so does a tag inside a full address, `https://example.com/{{app_id}}`.
- **Fix:** Render the template and remove author notes. Lorem ipsum stays on `htmlval-lorem-ipsum`.

#### content-stale-copyright
- **Warn:** A copyright year in the footer (`<footer>`, `role=contentinfo` or a box named footer) is behind the current year. A range uses its end year, and one that ends in "present" or "today" (in seven languages) ends this year. No footer copyright passes.

#### content-date-agreement
- **Warn:** `datePublished`, a `<time datetime>`, and a `/20xx/` path disagree on the year. `dateModified` and a `<time>` marked as an update ("Updated May 25, 2022") are not compared, nor is a `<time>` that goes with a lower heading than the H1, such as the date of a related post, one in a box named `related`, or any on a list of pages without an H1. A `PublicationIssue` may come out in the year before the one in its address. One source passes.

#### content-hidden-text
- **Warn:** 80 or more characters that an inline style hides (`display:none`, `visibility:hidden`, `font-size:0`, a large negative `text-indent`). Text inside a `font-size:0` box that sets a size of its own is in view, and `opacity:0` alone is not counted: it is how a fade-in starts. Navigation, dialogs, tab and accordion panels, text a control on the page opens or an inline script shows or fills by its `id`, text under an `x-show`, `v-show` or `ng-show` whose state another control names, boxes of one kind of which one is in view (a download for each system), the choices of a filter or a form, a list of links in the header or in a box named for a menu, JSON a script reads, code boxes, classes a `<noscript>` style shows, and `sr-only` classes are ignored. A custom property whose name ends in `display` hides nothing. The message counts every block; `samples` holds three. Stylesheet-only hiding is not visible to this rule, and neither is what a script file does.
- **Fix:** Check that a visitor can open the text, and remove what nothing shows. A hidden block with `itemscope` holds the page's structured data: do not delete it before the data is elsewhere.

#### content-thin-vs-site
- **Warn:** The page has fewer than half the median word count of the crawled pages of the same kind (article, product, or other) on its host, this page included, each page counted once whatever URLs redirect to it. Lists longer than the pages do not raise the median: category and tag pages, search results, filters, the pages of a series, and pages with three or more pages under them are left out where that lowers it. When the first folder of its address (`/help/`) has four or more pages of that kind there and a median under that of its host or of the whole crawl, that median is used. The homepage, pages that list other pages, a section that goes on at `?page=2` (unless it states an article), contact, demo, `/404`, sign-in (`/auth/` too), account, basket, lost-password and legal pages pass. An address under `/docs/` says nothing of a page's kind. Pages of kind other with no such section of their own are unlike each other: one is reported at a quarter of the median or less, and not measured between a quarter and half. With fewer than four pages of that kind on its host, or a median under 100 words, it passes. A page whose canonical names another is not compared, unless the two differ in `www.` or `https:` alone and the other was not crawled. A single-page audit, or a crawl of fewer than four pages, is not measured.
- **Fix:** Check that the page says what a visitor came for. The median is no target: Google has no preferred word count ([creating helpful content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)).

#### content-title-pattern
- **Warn:** The title does not end with the suffix used on at least 60% of the crawled titles of pages in the same language (`<html lang>`), each page counted once whatever URLs redirect to it. A suffix that only titles in one section have (`/podcast/`) is asked of that section alone. A title that is exactly the brand passes. Needs at least four pages in that language.

---

<a id="js"></a>

### JavaScript Rendering (17 rules)

Compares the served HTML with the DOM after JavaScript runs, and checks the render for errors and failed requests.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `js-rendered-title` | Rendered Title Present | 10 | fail | A non-empty `<title>` exists in the rendered DOM after JavaScript runs (requires render; not measured without --cwv) |
| `js-rendered-description` | Rendered Meta Description Present | 8 | fail | A meta description exists in the rendered DOM after JavaScript runs (requires render; not measured without --cwv) |
| `js-rendered-h1` | Rendered H1 Present | 8 | fail | A non-empty H1 exists in the rendered DOM after JavaScript runs (requires render; not measured without --cwv) |
| `js-rendered-canonical` | Rendered Canonical Present | 8 | fail | A canonical link exists in the rendered DOM after JavaScript runs (requires render; not measured without --cwv) |
| `js-canonical-mismatch` | Canonical Mismatch (Raw vs Rendered) | 10 | fail | Canonical differs between HTML source and rendered DOM (requires render; not measured without --cwv) |
| `js-noindex-mismatch` | Noindex/Nofollow Mismatch (Raw vs Rendered) | 10 | fail | Noindex or nofollow in `<meta name="robots">` differs between source and rendered DOM (requires render; not measured without --cwv) |
| `js-title-modified` | Title Modified by JavaScript | 8 | warn | JavaScript modifies title after initial load (requires render; not measured without --cwv) |
| `js-description-modified` | Meta Description Changed After Rendering | 7 | warn | JavaScript modifies description after initial load (requires render; not measured without --cwv) |
| `js-h1-modified` | H1 Modified by JavaScript | 7 | warn | JavaScript modifies H1 after initial load (requires render; not measured without --cwv) |
| `js-rendered-content` | Rendered Content Dependency | 8 | warn/fail | Main content relies on JavaScript to render (requires render; not measured without --cwv) |
| `js-rendered-links` | Rendered Links Dependency | 7 | warn | JavaScript adds most links: the rendered `a[href]` count is over double the source count and more than 10 higher (requires render; not measured without --cwv) |
| `js-blocked-resources` | Blocked JavaScript Resources | 7 | warn | Same-host scripts disallowed for `User-agent: *` in robots.txt; stylesheets are not checked, nor scripts that draw nothing (`/cdn-cgi/`, a shop's checkout preload) |
| `js-ssr-check` | Server-Side Rendering Check | 10 | warn/fail | Checks if server-side rendering is implemented |
| `js-ajax-crawling-scheme` | AJAX Crawling Scheme | 5 (advisory) | fail | Internal `#!` links or `<meta name="fragment" content="!">`: Google stopped supporting the scheme in 2018 |
| `js-console-errors` | JavaScript Console Errors | 8 | warn/fail | Uncaught exceptions (fail) and console errors (warn) captured while rendering; an error React raises when the server's HTML differs from its own is told apart, since React draws the page again; the empty `%c` message Cloudflare's Turnstile writes to detect developer tools is left out. What the page's own Content-Security-Policy stopped is named by host, each once, frames and media first, apart from errors of the page's code (requires render; not measured without --cwv) |
| `js-failed-requests` | Failed Resource Requests | 8 | warn/fail | Subresources that failed to load while rendering; a failed script, stylesheet, document, fetch or XHR fails, except one to an analytics host, Google Analytics sent through the site's own address (`/g/collect` or `/g/c` with a `G-` id) or a file of Google's ads (`/pagead/`), which warn. So does a font, a font host's stylesheet, and a tag of another site's measuring host (a name such as `analytics.example.com`) that the page's own Content-Security-Policy refused, and a file another site's embedded frame asked for, which the message names with the frame's origin. When the site's own address answers a script with a 5xx, the message says that a form or feature may not work. A cancelled request (`net::ERR_ABORTED`) is counted apart and is no failure when it asked for data, when the browser gives its kind as `other`, when the same address loaded afterwards or when its frame was replaced; a script that never came fails. Also counted apart: `ping` requests, addresses that are not http(s), `/cdn-cgi/rum` and the checks a Cloudflare Turnstile challenge makes, and a script's question to its own site whether the visitor is signed in (`/api/me`, `/auth/session`, `/customer/profile`) that answers 401; a 403, or a 401 for any other address, still fails. In a crawl, a stylesheet, script, image or font of the site's own that answers 404 or 410 on more than half of the rendered pages (five at least) fails on each page that asks for it, as a fault of the whole site; `missingAcrossSite` in the details names it. The listed failures stop at 50; details give the render's full count (requires render; not measured without --cwv) |
| `js-document-write` | No document.write() | 7 | warn | Inline scripts that run do not use `document.write()`; comments, JSON and templates are not read. A call that loads a second copy of a library only when the script before it did not arrive (`window.jQuery \|\| document.write(…)`) is counted apart in `fallbacks`, as is ASP.NET's own fallback for its CDN scripts, unless the render saw that script fail. A call right after `document.open()` inside a function writes a new document and is not counted. `occurrences[].writes` says what each script writes: a `file` the browser has to fetch, a few words of `text` (the year in a footer), which costs little, or `unknown`, as where a variable holds it |

#### js-rendered-title / js-rendered-description / js-rendered-h1 / js-rendered-canonical
- **What it checks:** The title, meta description, H1 and canonical link in the DOM after JavaScript runs. Each rule fails when its element is missing or empty there, so an element injected by JavaScript passes. An element the served HTML did not have either is the finding of `core-title-present`, `core-description-present`, `core-h1-present` or `core-canonical-present`: the rule here is then not measured and names that one. A noindex page needs no canonical. Not measured without `--cwv`.
- **Bot protection:** when a protection service's check answered the browser or the request in place of the page, every rule here that reads the render is not measured, reason `could-not-verify`.
- **Fix:** Output these elements in the server HTML (SSR or static generation) so they are present before and after JavaScript runs, and keep scripts from removing them.

#### js-canonical-mismatch / js-noindex-mismatch
- **What it checks:** The canonical URL, and `noindex` or `nofollow` in `<meta name="robots">`, compared between the served HTML and the rendered DOM. The X-Robots-Tag header is not compared. Not measured without `--cwv`.
- **Fix:** Ensure the rendered DOM matches the initial HTML for canonical and indexing directives (noindex, nofollow). Avoid JavaScript that modifies these elements, and set the directives in server-side HTML instead.

#### js-title-modified / js-description-modified / js-h1-modified
- **Fix:** Set title, description, and H1 server-side. Avoid client-side JavaScript that overwrites them.

#### js-rendered-content
- **What it checks:** Visible body text length in the served HTML against the rendered DOM. Cookie dialogs count in neither, and what an inline `display: none` hides does not count in the rendered DOM. Fails when the served HTML has under 100 characters and the render over 500; warns when the render has more than three times the served text. Not measured without `--cwv`.
- **Fix:** Render main content server-side. Use SSR or static generation for content-heavy pages.

#### js-rendered-links
- **What it checks:** The number of `a[href]` in both documents, without those of cookie dialogs.
- **Fix:** Include internal navigation links in the initial HTML so crawlers can discover them without executing JavaScript.

#### js-blocked-resources
- **What it checks:** Same-host `<script src>` URLs against the `Disallow` lines of the `User-agent: *` group, by prefix or `*` wildcard. `Allow` lines are not read and stylesheets are not checked. Scripts under `/cdn-cgi/` and `/checkouts/internal/preloads.js` draw nothing and are left out. Passes when no robots.txt was fetched.
- **Fix:** Allow the scripts that write content in robots.txt. A script that only counts visits can stay blocked.

#### js-ssr-check
- **What it checks:** An empty framework root or a "JavaScript is required" note with little text around it. A root that holds a `<main>` with text and a link is a short page, not an empty root. The note alone is no sign where a framework root holds 200 characters of text or more: the server drew that page. When the server sent the frame and the heading (`data-server-rendered`), the message says that only the content is missing.
- **Fix:** Implement SSR, SSG, or pre-rendering for JavaScript-heavy sites. Verify with `view-source:` that content is in the HTML.

---

<a id="a11y"></a>

### Accessibility (46 rules)

Checks for WCAG compliance, screen reader support, and keyboard navigation.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `a11y-aria-labels` | ARIA Labels | 10 | warn/fail | Links and custom widgets have accessible names; an icon's `alt` or `aria-label` counts, and content hidden from assistive technology is skipped. Buttons and fields have rules of their own |
| `a11y-color-contrast` | Color Contrast | 8 | warn/fail | With `--cwv`, axe-core's measured contrast (serious violations fail). Without, a heuristic check of inline-style colours that warns; not measured when no element has an inline colour |
| `a11y-focus-visible` | Focus Visible | 8 | warn/fail | Flags CSS that removes or hides the keyboard focus outline |
| `a11y-form-labels` | Form Labels | 10 | warn/fail | Form inputs have associated labels; a field nobody can meet (hidden, or in a template a script has not drawn) is asked for none |
| `a11y-heading-order` | Heading Order | 8 | warn/fail | Heading levels don't skip |
| `a11y-landmark-regions` | Landmark Regions | 6 | warn | Page has main, nav, header and footer landmarks; several `<main>` elements or unlabelled `<nav>`s also warn |
| `a11y-link-text` | Link Text | 8 | warn/fail | Generic link text, URLs as link text, and links that hold only invisible characters |
| `a11y-skip-link` | Skip Link | 6 | warn | One of the first links leads past the navigation to the main content, in any language |
| `a11y-table-headers` | Table Headers | 6 | warn/fail | Data tables have `<th>` headers, with a `scope` where rows and columns both have them. A table that lays out navigation links is no data table |
| `a11y-touch-targets` | Touch Targets | 6 | warn/fail | With `--cwv --mobile` (single page), tap targets measured at a phone's width, as with `--cwv --phone-layout` in a crawl. With `--cwv` alone, axe-core's `target-size` on the laid-out page. Without, only a link or button that its own style, or a rule in the page's `<style>`, sizes under 24px warns; otherwise not measured |
| `a11y-video-captions` | Video Captions | 8 | warn/fail | Videos with sound have captions or a transcript. A muted clip without controls, or in a loop, passes; an audio player without a transcript warns; an embedded player is not measured |
| `a11y-zoom-disabled` | Zoom Disabled | 10 | fail | Viewport doesn't disable user zoom |
| `a11y-axe-names` | Accessible Names (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for names and labels: area alt, role="img", summary, dialog, meter, progressbar, tooltip, treeitem and tab names. Serious or critical fails |
| `a11y-axe-landmarks` | Landmarks (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for landmarks: content outside landmarks, banner/contentinfo/main nesting and duplicates. Serious or critical fails |
| `a11y-axe-keyboard` | Keyboard and Focus (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for keyboard and focus: scrollable regions and frames reachable by keyboard, nested interactive controls. Serious or critical fails |
| `a11y-axe-tables` | Tables (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for tables: empty headers, invalid scope, duplicate captions. Serious or critical fails |
| `a11y-axe-lists` | Lists (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for definition lists, and for what stands directly inside a `ul` or `ol`. Serious or critical fails |
| `a11y-axe-media` | Media and Motion (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for autoplaying audio, blink, marquee. Serious or critical fails; autoplaying audio warns |
| `a11y-axe-frames` | Frames (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for frames: unique titles, testable content. Serious or critical fails; a title two frames share warns |
| `a11y-axe-aria` | ARIA Validity (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for ARIA attributes and roles each element allows, required attributes, valid values. Serious or critical fails |
| `a11y-axe-language` | Document Language (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for a valid lang value on html. Serious or critical fails |
| `a11y-axe-other` | Other Accessibility (axe) | 3 (advisory) | warn/fail | Needs `--cwv`. axe-core violations for every other axe rule no SEOmator rule covers, such as link-in-text-block. Serious or critical fails |
| `a11y-aria-hidden-focusable` | aria-hidden Not Over Focusable Content | 4 | fail | aria-hidden not on body or wrapping focusable elements |
| `a11y-aria-valid` | Valid ARIA Roles and Attributes | 5 | fail | ARIA roles exist (WAI-ARIA, the DPUB-ARIA `doc-*` roles and the Graphics ARIA `graphics-*` roles) and aria-* attributes are spelled correctly |
| `a11y-accesskey-unique` | Unique Access Keys | 2 | warn | No accesskey assigned to more than one element |
| `a11y-duplicate-id` | Unique Element IDs | 4 | warn/fail | No ID reused where ARIA or labels reference it |
| `a11y-empty-heading` | Headings Contain Content | 5 | fail | No heading element is empty or inaccessible |
| `a11y-form-multiple-labels` | Single Label Per Field | 3 | warn | No form control targeted by more than one `<label>` |
| `a11y-identical-links-purpose` | Identical Links Same Purpose | 4 | warn | Links sharing text point to the same destination |
| `a11y-iframe-title` | Frame Titles | 5 | fail | `<iframe>` and `<frame>` elements have a title |
| `a11y-input-image-alt` | Image Button Alt Text | 4 | fail | `<input type="image">` elements have alt text |
| `a11y-label-name-mismatch` | Accessible Name Matches Visible Label | 3 | warn | aria-label contains the element visible text; a counter in an element of its own is not part of it |
| `a11y-button-name` | Button Accessible Name | 6 | warn | Buttons and role=button controls have an accessible name; a submit, button or reset input is named by its `value`, and a submit or reset input without one by the browser's default label. A `<label>` with text names a `<button>` too. With a render, a name a script gave the button counts |
| `a11y-autocomplete` | Autocomplete Tokens | 3 | warn | Email and tel inputs set the matching autocomplete token (`username` is right on the email of a sign-in form), needed where they ask for the visitor's own data. A tel box for a code or a card number is left out: by its token (`one-time-code`, `cc-number`), its name, or room for one digit. A fax field is told to use `fax tel`, and a field for a phone or a fax number when to use which |
| `a11y-xml-lang-mismatch` | lang and xml:lang Mismatch | 3 | warn | lang and xml:lang on html name the same language |
| `a11y-aria-hidden-body` | aria-hidden on Document | 8 | fail | html and body are not aria-hidden |
| `a11y-aria-required` | Required ARIA Structure | 4 | warn | Explicit ARIA widget roles have their required parent and child roles |
| `a11y-list-structure` | List Structure | 4 | fail | Lists contain only list items; items sit inside a list |
| `a11y-main-landmark` | Main Landmark | 5 | warn/fail | Page has exactly one `<main>` or role="main". A piece of HTML a script puts into another page (no document tags, from a folder such as `/ajax/` or `/srv/`) is not measured, here and by `a11y-landmark-regions` and `a11y-skip-link` |
| `a11y-object-alt` | Object Alternative Text | 3 | fail | `<object>` elements provide a text alternative |
| `a11y-presentation-role-conflict` | Presentation Role Conflicts | 3 | warn | role="none"/"presentation" not negated by ARIA or focusability |
| `a11y-redundant-alt` | Non-Redundant Alt Text | 3 | warn | Alt text does not duplicate adjacent link or caption text |
| `a11y-svg-img-alt` | SVG Image Alt Text | 3 | fail | SVGs with an img role have an accessible name, unless they or a box around them is `aria-hidden` |
| `a11y-table-caption` | Table Captions | 3 | warn | Data tables have a `<caption>`, or a name from `aria-label`, `aria-labelledby` or the `<figcaption>` of a figure around it, rather than a spanning cell. A table that lays out navigation links needs none |
| `a11y-tabindex-positive` | No Positive Tabindex | 3 | warn | No element uses a tabindex greater than 0 |
| `a11y-valid-lang-element` | Valid Element Language Tags | 2 | warn | Element lang attributes are well-formed BCP 47 |

#### a11y-axe-* (ten rules)
- **What they check:** With `--cwv`, axe-core (the accessibility engine browsers' dev tools use) runs in the rendered page with every rule except experimental and deprecated ones, and reports violations only; its "needs review" results are left out, but for two rules that never report anything else (`frame-title-unique` and `no-autoplay-audio`): what they find for certain raises their group to a warning at most. The axe rules are grouped by area, each finding naming the axe rule, its impact, its WCAG tags and example elements. Serious or critical violations fail, others warn; one that only WCAG Level AAA asks for warns whatever its impact. 49 axe rules are also answered by a SEOmator rule that reads the HTML (`image-alt` by `images-alt-present`, `button-name` by `a11y-button-name`, and so on). 21 of them belong to accessibility rules that take axe's verdict themselves on a rendered page (see "Accessibility rules that take axe's verdict" below); the other 28 keep their rule's own verdict, and their axe violations show in the group for their area (`details.staticRuleViolations`, with the static rule's id), because a problem a script added to the page never reaches the HTML check. Those raise a group to a warning at most: a group fails only on its own serious violations, so a `fail_ci` gate on it fails exactly where it would without them. Without a render they are not measured. Advisory
- **Configure:** leave known exceptions out with `[rule_options."a11y-axe-landmarks"] disable_axe_rules = ["region"]`

#### Accessibility rules that take axe's verdict
- **What changes with a render:** when axe-core ran in the render, these rules score axe's result for the axe rules they own instead of their HTML check: no violation passes, a serious or critical one fails, any other warns. Their HTML check tests the same thing, so on a rendered page axe's reading of the page users get (computed names, visibility, focus) replaces a guess from the source. The HTML check's verdict stays in `details.staticCheck`, and `details.staticAgrees` says whether the two agreed. Without a render, or when axe did not run, they answer from the HTML as before.
- **The rules and their axe rules:** `a11y-accesskey-unique` (`accesskeys`), `a11y-aria-hidden-focusable` (`aria-hidden-focus`), `a11y-aria-required` (`aria-required-children`, `aria-required-parent`), `a11y-aria-valid` (`aria-roles`, `aria-valid-attr`), `a11y-empty-heading` (`empty-heading`), `a11y-heading-order` (`heading-order`), `a11y-iframe-title` (`frame-title`), `a11y-input-image-alt` (`input-image-alt`), `a11y-label-name-mismatch` (`label-content-name-mismatch`), `a11y-object-alt` (`object-alt`), `a11y-presentation-role-conflict` (`presentation-role-conflict`), `a11y-svg-img-alt` (`svg-img-alt`), `a11y-valid-lang-element` (`valid-lang`), `a11y-xml-lang-mismatch` (`html-xml-lang-mismatch`), `a11y-zoom-disabled` (`meta-viewport`, `meta-viewport-large`) and `a11y-tabindex-positive` (`tabindex`), as well as `a11y-color-contrast` and `a11y-touch-targets`.
- **Configure:** leave a known exception out of axe's verdict on the rule itself, for example `[rule_options."a11y-heading-order"] disable_axe_rules = ["heading-order"]`. With every axe rule it owns left out, the rule answers from its HTML check. A group's `disable_axe_rules` does not reach these axe rules, since no group shows them.
- **Rules that keep their own verdict:** those whose HTML check covers more than their axe rules (`a11y-aria-hidden-body` also checks `<html>`, `a11y-aria-labels` and `a11y-button-name` cover controls other axe rules own, `a11y-form-labels` does not accept a placeholder as a label, `a11y-duplicate-id` checks every id, `a11y-main-landmark` and `a11y-list-structure` check duplicates and `dt`/`dd`, `a11y-redundant-alt` reads captions, `a11y-skip-link` asks for a skip link where axe accepts any way to bypass, `a11y-autocomplete` and `a11y-table-headers` test other conditions, `a11y-video-captions` accepts a transcript), those whose axe rule only ever asks for a manual review and never reports a violation (`a11y-form-multiple-labels`, `a11y-identical-links-purpose`), and the rules outside accessibility that own an axe rule (`images-alt-present`, `core-title-present`, `core-h1-present`, `i18n-lang-attribute`, `redirect-meta-refresh`), whose finding is a search one.
- **Fix:** Follow the help link in each finding

#### a11y-aria-labels
- **What it checks:** The HTML as served, with the parts it streams in (`<div hidden id="S:0">`) where their script puts them.
- **Fix:** Add `aria-label`, visible text content, or `title` to interactive elements (buttons, links, inputs).

#### a11y-color-contrast
- **What it checks:** With `--cwv`, axe-core's `color-contrast` result on the rendered page, from computed colours: no violation passes, a serious or critical one fails, any other warns. Without a render, inline `style` colours only, by heuristic: a text and background colour set together with a ratio under 3:1 (or two names from a known low-contrast list), light grey text, and text over a `background-image` with no `background-color`. Only text somebody sees counts. That of a control that is switched off (`disabled`, `aria-disabled`, `cursor: not-allowed`) does not, as in WCAG 1.4.3. Light grey text is left alone on a background it has a ratio of 4.5:1 with, set inline or in the page's own `<style>`, unless a class on the way could set another one; a gradient is not an image. Where only a stylesheet can say what is behind light grey text, it is counted in `lightTextOnUnknownColour` and not warned about; for text on an image the warning says that the stylesheets were not read. White text alone is not reported: its background is set elsewhere. Of two colours in one `style` the later one holds, and one marked `!important` before both; a `color()` or `oklch()` after a plain value is the same colour for other screens, and the plain one is read. The heuristic is not measured when no element has an inline colour or background image.
- **Colours:** With a render, the message names the pair of colours most elements fail on, with the ratio measured and the one needed, and `violations[].colors` lists up to ten pairs of the page. The Markdown report counts the pages and elements of each pair over the whole site: one colour of a theme is one thing to change.
- **Fix:** Ensure minimum 4.5:1 contrast ratio for normal text, 3:1 for large text.

#### a11y-focus-visible
- **What it checks:** Inline styles and `<style>` elements. It warns when a `:focus` rule removes the outline and no `:focus` or `:focus-visible` rule for the same selector draws a ring, border, underline, shadow or background, and when `*`, `a`, `button` or a form control loses its outline without a focus style. A class that removes the outline from a link, button or field on the page warns once, however many controls it covers, unless a rule in the page draws a focus style on them. More than three such rules fail. A control a `:focus` rule is reported for is not counted again for its class. Linked stylesheets are not read, and the message says how many there are.
- **Fix:** Keep visible focus indicators. Use `:focus-visible` for keyboard-only focus styles.

#### a11y-form-labels
- **Not measured:** a field whose label only a script writes, in its `<label>` or by an attribute of its own (`:aria-label`, `data-i18n="[aria-label]…"`). For such an attribute the rendered page decides when there is one.
- **Fix:** Add `<label for="inputId">` or `aria-label` to all form inputs. Placeholder is not a substitute.

#### a11y-heading-order
- **Fix:** Use proper heading sequence (H1 -> H2 -> H3). Don't skip levels.

#### a11y-landmark-regions
- **What it checks:** Warns when `<main>`, `<nav>`, `<header>` or `<footer>` (or the matching ARIA role) is missing, when the page has more than one `<main>`, or when it has several `<nav>` elements and not all are labelled. A sign-in page, and a registration or lost-password page with its form, needs `<main>` only. A `<header>` or `<footer>` inside `<main>`, `<article>`, `<aside>`, `<nav>` or `<section>` belongs to that part, so it does not count as the page's; the message says where it is. The advice tells the site's bar, which moves out, from the content's own `<header>` with the `<h1>` or in an `<article>`, which stays.
- **Fix:** Add the missing `<main>`, `<nav>`, `<header>` or `<footer>` element for screen reader navigation. Where there are several `<nav>` elements, give each its own `aria-label`.

#### a11y-link-text
- **What it checks:** The name of each link, its `aria-label` or else its text, against a list of generic ones in English, Turkish, German, French, Spanish, Italian and Portuguese, whatever the page's language and in any case. "Weiterlesen" is generic; "Weiterlesen: Rosen im Winter schneiden" is not. `links-anchor-text` and `links-inbound-anchor-text` read the same list; "Download", "PDF" and "Information" count here only, "Website", "Site" and "Page" there only. A generic word that is right for its link is left alone, here and in `links-anchor-text`: the name of the page it leads to ("Link" on `/components/link`, "Download" on `/downloads/`; never "more" or "here"), the site's own name on a link to its home page, and a link to another page of the same list ("Weiter" on `?page=2`).
- **Bad:** "click here", "Buraya tıklayın", "read more", a URL, or only a zero-width space. **Fix:** Use descriptive text that makes sense out of context.

#### a11y-skip-link
- **What it checks:** That one of the first 5 focusable elements is a link to an `#id` on the page (written `#id`, or with the page's address before it) whose element is the main content, holds it, or lies at its start: `<main>`, `role="main"`, or without one the element with most of the page's text. The words are not needed, so it reads any language. A link that says it skips ("Skip to content", "İçeriğe geç", "Zum Inhalt springen"), or leads to an id such as `content`, may come within the first 10, after a cookie notice, and one that says so by its words within the first 20 as long as a menu follows it; past the last menu it warns that the link comes too late. A button that says it skips is not measured, and a link that leads to the menu is named as one. `#`, a missing id, the footer, a wrapper that starts with the navigation and a menu entry for a section do not count. A page without navigation needs none, unless the Tab key stops more than 20 times before the content, at links, buttons and other controls; those of an `<aside>` or `<nav>` inside `<main>`, before its `<h1>`, are counted. A link to an `<h1>` in the header counts when the navigation comes before it.
- **Fix:** Add `<a href="#main" class="skip-link">Skip to content</a>` before navigation. Where a skip link is there and leads nowhere useful, correct its target instead of adding a second one.

#### a11y-table-headers
- **What it checks:** Tables of two or more rows and columns. No `<th>` at all fails. Headers without `scope` warn only when both the first row and later rows have them (W3C H63: a table with headers in one place needs none), and cells that span several rows or columns warn unless the headers are in one row or column, every header has a `scope` and no column header comes again below the data, or cells name their headers with `headers` (WAI table tutorials). A table that only holds other tables lays out the page and is left out, and so is a grid of pictures: no `<th>` or `<caption>`, and a picture in every cell that is not empty.
- **Fix:** Use `<th scope="col">` for column headers, `<th scope="row">` for row headers.

#### a11y-touch-targets
- **What it checks:** With `--cwv --mobile` on a single page, the mobile render measures the visible links, buttons and controls (the first 5,000; the message counts what was left) as the phone displays them: one smaller than 24x24 CSS pixels whose 24-pixel circle touches another target fails (WCAG 2.2 SC 2.5.8, Level AA; a link inside a sentence is exempt, also when the sentence is split over several inline elements). A checkbox or radio button is measured with its label, which can be tapped too, and an inline link with the picture in it; a small one whose lazy picture has not loaded is left out. What a closed `<details>` or an accordion item folded to no height holds is left out. In a crawl (`--phone-layout`) the open page is made narrower, and the transitions that starts, such as a desktop menu sliding away, get up to a second to end first. A page the phone shows zoomed out (no device-width viewport, or content wider than the screen on a viewport without `initial-scale=1`) has its targets measured at the size they appear, and the message says which cause. With `--cwv` alone (and in a crawl, which renders each page once), axe-core's `target-size` result on the laid-out page, judged as for `a11y-color-contrast`. Without a render, only what the page's own CSS proves: a link or button that its inline style, or a `<style>` rule for `a`, `button`, `.btn` or `role=button`, sizes under 24px with no padding warns. Otherwise not measured: an 18px icon usually sits in a larger padded link.
- **Fix:** Ensure interactive elements are at least 44x44 CSS pixels (WCAG 2.5.5 Target Size, Level AAA). The Level AA minimum in WCAG 2.5.8 is 24x24.

#### a11y-video-captions
- **What it checks:** Each `<video>` for a caption track or a transcript beside it. A muted one without controls, or muted and looping, has no sound to caption. A player that names no file, or shows a video of a platform, is not measured. A "Transcript" heading counts on a page with one recording. An `<audio controls>` without a transcript warns: a recording of the page's own text needs none (WCAG 1.2.1), and the HTML does not say whether it is one. An `<audio>` without controls, such as a notification sound, is left out. Whether an embedded player has captions is not measured.
- **Fix:** Add `<track kind="captions">` to video elements or provide a transcript link nearby. Give a recording a transcript unless it repeats the page's text.

#### a11y-zoom-disabled
- **Fix:** Let users zoom: take `user-scalable=no` and `maximum-scale=1` out of the viewport meta tag.

#### a11y-aria-hidden-focusable
- **Not measured without a render:** a part that a script opens, since only the stylesheet says whether it is off the page while closed: a dialog, a menu, or an `aria-hidden` part whose class names a tooltip, a popover, a modal, a popup or a lightbox; `modal-header` or `lightbox-gallery` names none. An open `<dialog>` fails, and so does a modal, popup or lightbox whose class, `data-state` or inline `display` says it is open (`modal show`).
- **Fix:** Add `tabindex="-1"` to focusable descendants, or use `display:none`/`hidden` instead.

#### a11y-aria-valid
- **What it checks:** Each `role` against WAI-ARIA 1.2 and the digital publishing roles of DPUB-ARIA 1.1 (`doc-chapter`, `doc-footnote`, `doc-toc` and the rest); the deprecated `directory`, `doc-biblioentry` and `doc-endnote` are flagged, and counted apart from invalid ones: they are still read today, and no longer advised. Each `aria-*` attribute name is checked for spelling.
- **Fix:** Correct the spelling (`aria-lable` -> `aria-label`) and use a role from the WAI-ARIA or DPUB-ARIA specification.

#### a11y-accesskey-unique
- **Fix:** Give each `accesskey` a distinct value, or remove them. Browser shortcut conflicts make them unreliable.

#### a11y-duplicate-id
- **What it checks:** IDs used more than once. One that `aria-labelledby`, `aria-controls`, `aria-describedby` or a `<label for>` points at fails, because the first element answers for all. It warns when nothing points at it, and when only `aria-describedby` does and every copy has the same text (a glossary note beside each use of a term): what is read is then right. `sameDescriptionCount` counts those.
- **Note:** IDs duplicated only inside `<svg>` (e.g. `clipPath` defs from a repeated inline icon) are referenced by `url(#id)`, not ARIA, and pass.
- **Fix:** Make IDs unique, especially any that ARIA or a label targets.

#### a11y-empty-heading
- **What it checks:** What a screen reader reads of each heading: its text without `aria-hidden` parts and characters that draw nothing, the alt of an image inside, or an ARIA label. A part the page streams in (`<div hidden id="S:0">`) is read where its script puts it. A heading whose text a script writes by an attribute (`v-text`, `x-text`, `data-wp-text`, `data-bind="text: …"`, `data-i18n`) or that holds the key of a translation (`data-translate="stores.nearest"`) is not measured without a render.
- **Fix:** Give the heading text, or remove it. An image inside a heading needs non-empty `alt`.

#### a11y-form-multiple-labels
- **Fix:** Keep one `<label for>` per control; move supplementary text to `aria-describedby`.

#### a11y-identical-links-purpose
- **What it checks:** Links with one name and different destinations. Letter case and punctuation do not make another name, the signs of a name of code do: `<title>` is not "title", and C++ is not C. The name is the `aria-label`, the text, or the alt of the image inside, in any script; what a `<noscript>` holds is not part of it. A link nobody meets and a `javascript:` address are left out. Two addresses are one destination when they differ in tracking parameters (`utm_source`, `ref`), in `http` and `https`, in `www.`, or in how a telephone number is spaced. Where the two are one page in two languages (`/plan` and `/es/plan` on a page under `/es/`), the message names the address that leaves the page's language.
- **Fix:** Make the link text or `aria-label` unique per destination, or correct the address when one of them is wrong.

#### a11y-iframe-title
- **What it checks:** A frame that is hidden itself needs no title. One in a hidden box does, for it is met when the box opens, unless it has no address (or `about:blank`) and nothing but a name, a class or a style: a form sends its answer there. One with `allow`, a size, an `id` alone or an address under another name (`data-consent-src`) is one that a script fills as the box opens.
- **Fix:** Add `title="..."` describing the frame's contents.

#### a11y-input-image-alt
- **Fix:** Add `alt="..."` describing what submitting the form does.

#### a11y-label-name-mismatch
- **What it checks:** That the name of a link or button with an `aria-label` holds the text it shows, on a phone and on a wide screen. A list box or a search field shows its value, not its label. A keyboard shortcut beside the label (`⌘K`, `<kbd>`) is not part of it, and a control the markup keeps off the page is skipped. A card whose name holds its headings and not the rest of its text still warns, but is not said to break voice control.
- **Fix:** Make the accessible name contain the visible text.

#### a11y-list-structure
- **What it checks:** Lists on the page. What a `<template>` holds is no part of it, here and in the other accessibility rules that read names, headings and roles.
- **Fix:** Put only `<li>` (plus `<script>`/`<template>`/`<style>`/`<slot>`) directly inside `<ul>`/`<ol>`, and keep `<dt>`/`<dd>` within a `<dl>`.

#### a11y-main-landmark
- **Fix:** Wrap the primary content in a single `<main>` element.

#### a11y-object-alt
- **Fix:** Provide fallback content inside the `<object>`, or an `aria-label`.

#### a11y-presentation-role-conflict
- **Fix:** Remove global ARIA attributes and focusability from elements with `role="none"`/`"presentation"`.

#### a11y-redundant-alt
- **What it checks:** An alt that repeats the whole text of the link, button, `<figure>` or list item around the image. An image that is alone in a link or button names it, so its alt stays. A link or button with an `aria-label` is read by that label alone and is left out.
- **Fix:** Use `alt=""` when the image sits beside text that already says the same thing.

#### a11y-svg-img-alt
- **Fix:** Add `<title>` as the SVG's first child, or an `aria-label`.

#### a11y-table-caption
- **What it leaves out:** The tables that `a11y-table-headers` takes for layout, a grid of pictures among them.
- **Fix:** Use `<caption>`, or an `aria-label`, rather than a first row whose single cell spans the table.

#### a11y-tabindex-positive
- **Fix:** Use `tabindex="0"` and rely on DOM order; a positive value overrides the whole page's tab sequence.

#### a11y-valid-lang-element
- **Fix:** Use a BCP 47 tag (`en`, `pt-BR`) so screen readers switch pronunciation correctly.

#### a11y-aria-required
- **Warn:** An element with an explicit `role` is missing its required parent (`tab` inside `tablist`, `option` inside `listbox`, and the same for menu, list, and tree) or a widget role has none of its required children. A normal `ul`/`li` is not flagged, nor is what the markup keeps off the page, such as the empty result list of a closed search `<dialog>`.

---

<a id="social"></a>

### Social (14 rules)

Validates Open Graph, Twitter Cards, and social sharing metadata.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `social-og-title` | Open Graph Title | 1 | warn/fail | `og:title` tag in `<head>` with content. Missing or empty fails, and a page with no Open Graph tags fails here once; declared with `name=` instead of `property=` warns |
| `social-og-description` | Open Graph Description | 1 | warn/fail | `og:description` tag in `<head>` with content. Missing warns (optional on ogp.me), empty fails; declared with `name=` instead of `property=` warns. Not measured on a page with no Open Graph tags |
| `social-og-image` | Open Graph Image | 1 | warn/fail | `og:image` tag in `<head>` with an absolute http(s) URL. Missing or empty fails; any other URL, or a `name=` declaration, warns. Not measured on a page with no Open Graph tags |
| `social-og-image-size` | Open Graph Image Size | 1 | warn | Declared `og:image:width` and `og:image:height` match the real size of the fetched image; a mismatch warns |
| `social-og-image-reachable` | Share Image Loads | 5 | warn/fail | Fetches `og:image` and `twitter:image`: unreachable, not an image, over 5 MB or under 600x315 fails; under 1200x630 or off 1.91:1 warns |
| `social-meta-multiple` | Social Meta Declared Once | 2 (advisory) | warn | The same `og:*` or `twitter:*` property declared twice with different values (arrays such as `og:image` excepted) |
| `social-twitter-attribute` | Twitter Card Markup | 1 (advisory) | warn | `twitter:*` declared with `property=` instead of `name=`, or a `twitter:image` that is not a full http(s) URL |
| `social-duplicate-og` | Unique Share Title and Description | 3 (advisory) | warn | Crawl: `og:title`, `og:description`, `twitter:title` or `twitter:description` shared with other indexable pages |
| `social-og-url` | Open Graph URL | 1 | warn/fail | `og:url` tag in `<head>` with an absolute http(s) URL. Missing or empty fails; any other URL, or a `name=` declaration, warns. Not measured on a page with no Open Graph tags |
| `social-og-url-canonical` | Open Graph URL Matches Canonical | 1 | fail | `og:url` in `<head>` matches the canonical URL, resolved against the page; a mismatch fails. Not measured when either is missing |
| `social-twitter-card` | Twitter Card | 1 | warn/fail | `twitter:card` tag in `<head>` with a known type (summary, summary_large_image, app, player). Missing or empty fails; an unknown type warns |
| `social-share-buttons` | Social Share Buttons | 1 (advisory) | warn | Checks for social sharing buttons |
| `social-profiles` | Social Profile Links | 1 | warn | Checks for links to social media profiles |
| `social-tags-in-body` | Share Tags Written in Body | 1 (advisory) | warn | `og:*` and `twitter:*` tags written in `<body>`, where share previews do not read them |

#### social-og-title / social-og-description / social-og-image
- **What it checks:** Each tag must exist in `<head>` with non-empty content; a missing or empty tag fails, except that a missing `og:description` warns, since The Open Graph protocol lists it as optional. A page with no `og:*` tag in `<head>` at all fails `social-og-title` once ("No Open Graph tags"), and `social-og-description`, `social-og-image` and `social-og-url` are not measured (`not-applicable`): leaving out the block is one decision, not four findings. Only tags written in the head source count, including any written between `</head>` and `<body>`, which the parser still puts in `<head>`: share previews do not read `<body>`, so a tag there is missing (the message says so, and `social-tags-in-body` names it). On a page streamed by Next.js such a tag is not measured (`could-not-verify`): the framework writes metadata into `<body>` for browsers and into `<head>` for the preview readers it knows. A tag written in `<head>` after something closed it early still counts, with `details.afterHeadBreak`; `htmlval-invalid-head` reports the break. A tag declared with `name=` (for example `<meta name="og:title">`) instead of `property=` is still found, and warns. `og:image` must be an absolute http(s) URL; any other value warns, `https:card.png` without its slashes too.
- **Fix:** Add `<meta property="og:title">`, `og:description`, and `og:image` (1200x630px) for social sharing.

#### social-og-image-size
- **What it checks:** When the page declares `og:image:width` or `og:image:height`, the declared size against the real pixel size read from the image. A mismatch warns; values that are not whole pixel counts warn. Not measured when nothing is declared or the image cannot be read; whether the image is large enough is `social-og-image-reachable`'s check
- **Fix:** Set the declared size to the image's real size. An image under 200x200 needs replacing first: no declared size makes it a share card.

#### social-og-image-reachable
- **What it checks:** Fetches the first 64 KB of `og:image`, and of `twitter:image` when it names a different image, once per run however many pages share it. Fails when the image does not load (same host: not 200 or 206; another host: gone), is not an image, is an empty file, or is over 5 MB (size from `Content-Length`, or the `Content-Range` total of a 206). Reads the pixel size of PNG, JPEG, GIF and WebP: under 600x315 fails (Facebook then shows a small picture instead of the large card, and takes none under 200x200), under 1200x630 or more than 5% off 1.91:1 warns. A `summary` Twitter card is judged as a square, 144x144 at least. AVIF and SVG sizes are not read; their other checks still apply. When a server answers the range with 206 and something that is not an image, the whole file is asked for once: some send their "not found" page that way, and the finding then says HTTP 404. A server that refuses the request, or no answer, is not measured
- **Fix:** Serve a JPEG or PNG of at least 1200x630, about 1.91:1, and under 5 MB.

#### social-meta-multiple / social-twitter-attribute / social-duplicate-og
- **What they check:** A property declared more than once with different values (platforms pick differently; `og:image` and its structured properties, `og:video*`, `og:audio*`, `og:locale:alternate`, `og:see_also`, `article:tag` and `article:author` are arrays and allowed). `twitter:*` written with `property=` alone, which X reads but the card markup does not specify, and a `twitter:image` that is a relative path or not http(s), which only a reader that resolves it against the page can fetch. In a crawl, `og:title`, `og:description`, `twitter:title` or `twitter:description` shared with other pages a search engine would index; each tag is compared only on pages that declare it, and the details list the other pages per tag. Versions of the page for other languages and regions are left out: pages that name each other in hreflang, or whose `lang` differs and one names the other. So is the same address with a slash written twice. A `twitter:*` tag with the same text as the page's shared `og:*` tag is the same duplicate, listed only when it names a page the `og:*` list does not. All advisory
- **Fix:** One tag per property, `name=` for Twitter tags with a full `https://` URL in `twitter:image`, and share text written for each page.

#### social-og-url / social-og-url-canonical
- **What it checks:** `social-og-url` applies the same presence, `name=` and absolute-URL checks as `og:image`. `social-og-url-canonical` reads `og:url` where `social-og-url` does, resolves a relative canonical or `og:url` against the page, then compares `og:url` with it after lowercasing the host and dropping a trailing slash: a mismatch fails. When either is missing it is not measured (`not-applicable`): `social-og-url` (or `social-og-title`, on a page with no Open Graph tags) reports a missing `og:url`, and `core-canonical-present` a missing canonical.
- **Fix:** Set `og:url` to match the canonical URL exactly.

#### social-twitter-card
- **What it checks:** `twitter:card` in `<head>`, read the same way as the Open Graph tags: a tag in `<body>` does not count, and on a page streamed by Next.js is not measured.
- **Fix:** Add `<meta name="twitter:card" content="summary_large_image">`.

#### social-tags-in-body
- **What it checks:** `og:*` and `twitter:*` meta tags written in `<body>`. Share previews read only the head, so these tags are not seen. A tag written in `<head>` after something closed it early is not listed: the share-tag rules still count it, and `htmlval-invalid-head` reports the break. On a page streamed by Next.js the message says that preview readers may get the tags in `<head>`. Not measured on a page with no share tags. Advisory
- **Fix:** Move the `og:*` and `twitter:*` tags from `<body>` into `<head>`.

#### social-share-buttons
- **What it checks:** Links to share a page and share widgets, those a script finds by a `data-` attribute among them. `facebook.com/share/…` with a code is the short address of a profile or a post, and does not count. A page without any warns when it is an article for certain, as `eeat-author-byline` says it. Advisory: whether a page should have them is a matter of taste.
- **Fix:** Add share buttons for Facebook, Twitter/X, LinkedIn. 2+ platforms recommended.

#### social-profiles
- **What it checks:** Links to accounts in the header, footer, navigation and social blocks, `sameAs` in structured data (the page's own nodes, and whom its `WebSite` names as publisher, wherever that node stands, with the `contactPoint` of either), and other links that are the site's own: `rel="me"`, outside the page's main content, or with the site's name in the account. The accounts in an author's bio are the author's and do not count. A visitor's own page (basket, sign-in) without any is not measured, nor is an error page that answers 200.
- **Fix:** Add profile links in header/footer. Include in Organization schema `sameAs`. 3+ profiles recommended.

---

<a id="eeat"></a>

### E-E-A-T (16 rules)

Experience, Expertise, Authority, and Trust signals for content quality.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `eeat-about-page` | About Page | 8 | warn | Checks for About/About Us page |
| `eeat-affiliate-disclosure` | Affiliate Disclosure | 5 | warn | Checks affiliate content has FTC disclosure |
| `eeat-author-byline` | Author Bylines | 8 (advisory) | warn | Checks for author attribution |
| `eeat-author-expertise` | Author Expertise | 8 (advisory) | warn | Checks for author credentials and bio; not measured when the page has no author or is no article |
| `eeat-citations` | Citations | 6 | warn | Links in the page content to authoritative sources; nav, header, footer and aside links do not count |
| `eeat-contact-page` | Contact Page | 8 | warn | Checks for contact information |
| `eeat-content-dates` | Content Dates | 8 | warn | Checks for datePublished/dateModified |
| `eeat-disclaimers` | Disclaimers | 4 (advisory) | warn | Checks that a page that advises on health, finance or law has a disclaimer |
| `eeat-editorial-policy` | Editorial Policy | 4 | warn | Checks the articles of a publication for a link to its editorial policy |
| `eeat-physical-address` | Physical Address | 6 | warn | Checks for business address |
| `eeat-privacy-policy` | Privacy Policy | 8 | warn | Checks for privacy policy link |
| `eeat-terms-of-service` | Terms of Service | 6 (advisory) | warn | Checks for ToS link where a visitor buys or signs up |
| `eeat-trust-signals` | Trust Signals | 6 (advisory) | pass only | Lists the trust signals found, such as reviews, certifications and badges; always passes |
| `eeat-ymyl-detection` | YMYL Detection | 5 (advisory) | pass only | Detects Your Money or Your Life content and its categories; always passes |
| `eeat-geo-meta` | Geo Meta Tags | 2 | warn | A page with local-business schema also sets a geo meta tag |
| `eeat-nap-consistency` | NAP Consistency | 4 | warn | One organization name keeps a single phone number and address across the crawl's JSON-LD (requires --crawl) |

#### eeat-about-page
- **When there is none:** The message says that no link has a name this check knows, and shows the closest one (`nearest`) where its text or the last part of its address has a word of the name that is sought; without such a link it shows none. In a crawl it names the page that at least two other pages link by such a name (`linkedElsewhere`); pages of other sections count, as a department has a contact page of its own. That page itself is not measured, and neither is a page that links it by another name. `eeat-contact-page`, `eeat-privacy-policy`, `eeat-terms-of-service` and `eeat-editorial-policy` do the same.
- **What it checks:** A link of the site's own to an about page, by its text or its address: a company's ("About us", "Hakkımızda") or one person's ("About me", "Hakkımda", "Über mich"), in the languages of `src/rules/local-phrases.ts`, or by the site's own name in any of them ("About Example", "Über Example", "Over Example"). The whole name has to be there, with or without "Project", "GmbH" and the like: "Over coffee" on a site called Coffee Roasters is an article. In the navigation a page of the about section counts too: `/about/team`, `/over-example/team`. The name is read as a screen reader reads it, so an `aria-label` or a picture's alt text counts, and so does the heading of a menu ("Corporate") that opens such links. The link may lead to another host of the same domain, as a documentation's does. Where a script builds the page, the HTML holds no link of the site and no browser rendered it, this rule, `eeat-contact-page`, `eeat-privacy-policy` and `eeat-terms-of-service` are not measured. Neither are they on a page that a bot protection service sent in place of the site's own.
- **Fix:** Link your "About" page from the navigation or footer. If the site has none, add one that explains who you are and your expertise.

#### eeat-affiliate-disclosure
- **What counts as an affiliate link:** the host of an affiliate network, a shop address with the partner's tag (`tag=name-20`, Booking's `aid=`), or a parameter such as `aff=`, `partner=`, `ref=jane42` or `utm_source=affiliate`. A `ref=` that names the linking site or a place on the page (`ref=sidebar`) says where a visitor came from and does not count, and neither do the numbers in `pid=`, `tag=` or `clickid=`, a link without a tag to a shop, or the link that credits a picture.
- **What counts as a disclosure:** a sentence about affiliate links, or about the commission the site gets, with "we" or with the site's name ("Example receives a small percentage commission from sales").
- **Not measured:** A page whose only sign is a `?ref=` that may be a partner's or a place on the site.
- **Sponsored links:** a link with `rel="sponsored"` and none of these is reported as a sponsored link that the page does not name as paid. Under a heading that says "Sponsors" it is disclosed. A link to another site's home page whose campaign value names the footer and this site (`utm_source=footer_www.example.com`) is the signature of whoever built the site, and does not count.
- **Fix:** Say near the links what they are: "This post contains affiliate links", or "Sponsored".

#### eeat-author-byline / eeat-author-expertise
- **What counts as an article:** The page says so in its own data (an Article type in JSON-LD, or in microdata around the H1), or shows it by more than one sign: `og:type` article with a publication time, a date or an author with the H1 on a page inside a section of posts (`/blog/x`), or three of `og:type` article, that time, an `<article>` around the H1, a date beside the H1, an author beside the H1 and an address inside a section of posts, of which one is a date or an author. A line such as "This article was published on" with a `<time>` is enough alone, in eight languages. A long text, an address or a date alone is no evidence. A homepage, a list, documentation, a help center, a legal text, and a page that calls itself a product, an event, a service or a profile is none. `eeat-content-dates`, `eeat-citations`, `eeat-editorial-policy`, `social-share-buttons` and `geo-semantic-html` use the same test, `schema-article-missing` the one without the page's own data. Most of them are not measured on other pages.
- **Advisory:** Both. Whether a page needs a named author is a judgement, so they move no score.
- **Who is asked about:** An author who is the publisher itself is not asked for credentials, nor is a team or a department in the meta author ("The Example Team") when no person is named beside it. Neither is what stands in an author's place: a meta author that is a domain, the site's designer or a sentence about the company, a "Press Release" label, and the authors on the cards of other posts.
- **What counts as expertise:** Credentials, a bio in any of the page's author elements, a job title in the markup or under the name, social profiles, or the author's own page on this site, named in the author markup or linked with `rel="author"`. An author given by `@id` alone is read from the node that declares it. The writers of customers' reviews are not the page's authors, nor is the speaker named under a quotation or a testimonial.
- **A byline without markup:** On an article, a name under the H1 counts when it links to a page in a folder of authors (`/author/`, `/yazar/`, `/autor/`, `/auteur/`), stands with its account, or stands beside its picture.
- **What counts as a byline:** "Sponsored by" names no author. Article markup's author, `rel="author"`, a meta author tag, an element named byline or author, a name between the H1 and the text of the article (after "by", or beside the author's picture and the date), and a credit to a group in the text ("by MDN contributors").
- **Fix:** Add visible author name with link to bio page. Include credentials, professional background, and social links.

#### eeat-citations
- **Asked of:** Articles, as `eeat-author-byline` says it, but neither documentation nor a company's announcements.
- **What it checks:** External links in the content to recognised authoritative hosts: government (.gov, .mil), education (.edu, .ac.*), health and standards organisations, the European Union (europa.eu), research (PubMed, arXiv, DOI, medical journals and others) and major news sites. Links in nav, header, footer and aside, links to the publisher's own domain, and buttons that share the page, open a chat with the company or send the page to a chat assistant, do not count. On a page with a `<main>`, a link to no recognised authority counts only inside it. An article whose only candidates are other .org sites or a product's documentation (`docs.`, `developer.`, `/docs/`) is not measured: anyone can register a .org, and documentation is the first source on its own product only. The author's own profiles (`rel="me"`) do not count. Warns when an article links out but to none of these, unless it is a page of a help center (not measured); a page with no external links passes.
- **Fix:** Link each claim to the source it rests on: the maker's documentation, a standard, a study, official statistics.

#### eeat-contact-page
- **Help center:** A link to the site's own `help.`, `support.` or `destek.` host is a way to reach it when its accessible name says help, support or contact, in the languages of `src/rules/local-phrases.ts`. "Support us", "Donate" and "Become a member" ask for something else and do not count, and neither does "Support" alone where another link of the page asks for a donation with the same address.
- **What it checks:** A link to a contact page of this site or of another host of its domain, or contact methods on the page itself. An e-mail address Cloudflare hid in the served HTML counts as one, and so does one written "name [at] example.com" or "name (at) example (dot) com". A phone number in the text counts when it is written as one: in groups, with a country code, or after a word such as "phone"; in developer documentation it is an example, and does not. A form that is only a text box (a chat, a prompt) is no contact form. A link is read by its accessible name, in ten languages, alone or joined with the name of one other page a site has of its own, such as its legal notice, help, questions, address or opening hours ("Legal notice and contact", "Hilfe & Kontakt"; "Körper und Kontakt" is a subject), and a button that opens the contact form or chat counts by what it says.
- **Fix:** Link your contact page. If the site has none, add one with email, phone, contact form, and/or physical address.

#### eeat-content-dates
- **Visible dates:** The text of an element whose class names a date counts in figures (2022-05-31, 31.05.2022) or with the month in words, before or after the day, in any script ("May 31, 2022", "31 Mayıs 2022", "31 de mayo de 2022"), and so does a date alone in a line under the H1. Where a date is shown and no markup states it, the finding names it.
- **Last-Modified:** Counts only when it is more than a day older than the answer; a server that builds pages on request sends the current time.
- **Fix:** Add `datePublished` and `dateModified` to Article schema, or use `<time>` elements.

#### eeat-disclaimers
- **What counts as advice:** The page says by its schema.org type that it informs on health or offers a financial product (`MedicalWebPage`, `Drug`, `FinancialProduct`, `MortgageLoan`), or it is a calculator, by its headline and its fields, on a subject of health, finance or law. Words of such a subject alone are no evidence: the page is not measured. Nor is one in a language other than the eight whose disclaimers are known.
- **News:** A page marked NewsArticle is asked for a disclaimer on health, not on law or finance: a report on a trial advises nobody.
- **Fix:** If the page gives medical, financial or legal advice, add the matching disclaimer.

#### eeat-editorial-policy
- **What it checks:** A link to an editorial or content policy, writing guidelines, a fact-checking, review, ethics or corrections page, or signs of them in the text. The name of the policy's link is read in eight languages; "Publishing policy" and "Editorial process" count on the site's own pages only. A "last updated" date is no such sign.
- **Fix:** Link the editorial policy from every article; if the site has none, publish one on content standards and fact-checking.
- **Asked of:** The articles of a site that calls itself a publication: it is marked `NewsMediaOrganization`, `Newspaper`, `Periodical` or `Magazine`, or more than half of the pages a crawl read are marked `NewsArticle`, `BlogPosting` or `Blog`. Other sites are not measured, and neither are the announcements of a company, in a folder such as `/press-releases/`.

#### eeat-physical-address
- **Where it looks:** Structured data of any kind of organization or local business (`Corporation`, `Restaurant`), address elements, and the footer: `<footer>`, or an element that only its class or id names a footer. An imprint or contact page is read whole, and so is what stands outside the content on a page of a business that names no footer. American, British, Turkish, German and Dutch ways to write an address are known; each needs a house number or a postal code.
- **Where it is judged:** A shop's page without an address that links the site's imprint, or else its contact page, is not measured; the finding is reported on that page. An icon, a chart or a colour class with "cart" or "store" in its name does not make a page a shop's, nor does such a class on a menu entry whose link leads elsewhere, or a product or shop button that opens on another site.
- **Fix:** Add business address using Schema.org PostalAddress in Organization or LocalBusiness schema.

#### eeat-privacy-policy / eeat-terms-of-service
- **What counts:** The link's words, or an address that names the page. A bare "privacy" or "terms" counts at the start or end of a part of the address, and not in a section of articles (`/docs/Web/Privacy`) unless the footer links it. In such a section the link's words alone do not count either, and an address that begins with "how-to", or lists the posts of a tag (`/tag/privacy`), never does. A privacy policy on another site counts when the footer links it. Where no link names them and the footer has one page for all legal texts ("Legal", "Legal and Privacy", "Aviso legal", "Sözleşmeler"), they are not measured, unless the crawl read that page and found no word of the text on it, in its links neither: then the text is missing, and the message says so. A page that a script or a frame writes, that is hardly more than its title, or that is in a language other than English, German, French, Spanish, Italian, Dutch, Portuguese and Turkish, says nothing of it.
- **Who needs terms:** A page with two different signs that a visitor buys or has an account here: a cart, a checkout, a purchase button, a product's price, a product with an offer in its data, the wallets of a shop system's checkout, a sign-in, a registration form, and visitors' comments beside a registration. `evidence` lists them. With fewer the page is not measured. Code on show, an icon or a word alone, and a link that buys or signs up on another site are no such signs.
- **Advisory:** `eeat-terms-of-service`. Which page has to link the terms is a judgement, so it moves no score.
- **Fix:** Link the privacy policy and the terms of service on every page, for example in the footer.

#### eeat-trust-signals
- **Always passes.** Lists the trust signal types found (security, business, review, media, payment and professional badges, review schema, and customer counts) and recommends more when fewer than three types appear.
- **Fix:** Display customer reviews, certifications, security badges, or media mentions.

#### eeat-ymyl-detection
- **Always passes.** Reports whether the page covers YMYL (Your Money or Your Life) topics, with the matched categories and a confidence level. `eeat-disclaimers` uses the same detection. "Verdict" and "insurance" count only beside another term of their field.

#### eeat-nap-consistency
- **Warn:** One organization name publishes more than one phone number or postal address in the crawl's JSON-LD. Different names are treated as different places, and so are two shops of one name with an `@id` each; a country is the same by its code and its name ("US", "USA"), and case, accents and punctuation make no difference, and names in any script are compared. Needs a crawl of at least two pages; a crawl whose JSON-LD states no phone or address twice for one name is not measured.

---

<a id="url"></a>

### URL Structure (15 rules)

Analyzes URL formatting, keywords, parameters, and common issues.

These rules read the address as written, not its percent-encoding: `/t%C3%BCrk%C3%A7e` is judged and quoted as `/türkçe`. An escape that stands for a reserved character or a space (`%2F`, `%25`, `%20`), or is not UTF-8, stays as it is.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `url-slug-keywords` | Slug Keywords | 15 | warn/fail | URL slug contains descriptive keywords |
| `url-stop-words` | URL Stop Words | 10 | warn | Warns when stop words such as a, the and of make up more than 40% of the words in the URL path |
| `url-uppercase` | Uppercase Letters in URL | 5 | warn | Detects uppercase letters, of any script, in the URL path |
| `url-underscores` | Underscores in URL | 4 | warn | Detects underscores instead of hyphens |
| `url-double-slash` | Double Slashes in URL Path | 5 | fail | Detects `//` in URL path |
| `url-spaces` | Spaces in URL | 6 | fail | Detects encoded spaces (%20) in URLs |
| `url-non-ascii` | Non-ASCII Characters in URL | 4 | warn | Detects non-ASCII characters in URLs |
| `url-length` | URL Length | 5 | warn/fail | Checks the length of the whole URL, as it reads |
| `url-repetitive-path` | Repetitive Path Segments | 4 | fail | Detects the same path segment repeated back to back, such as `/blog/blog/` |
| `url-parameters` | Excessive URL Parameters | 5 | warn/fail | Detects excessive query parameters |
| `url-session-ids` | Session IDs in URL | 7 | fail | Detects session IDs in URLs |
| `url-tracking-params` | Tracking Parameters in URL | 5 | warn | Detects UTM and tracking parameters |
| `url-internal-search` | Internal Search URL | 4 | warn | Warns when the URL looks like an internal search results page: a search parameter such as `q` or `s`, or a `/search` path with a query |
| `url-http-https-duplicate` | HTTP/HTTPS Canonical Mismatch | 4 (advisory) | warn | Warns when an absolute canonical URL uses a different protocol (HTTP vs HTTPS) than the page |
| `url-parameter-order` | One Order for Query Parameters | 3 (advisory) | warn | Warns when the page and its links write the same URL with its query parameters in more than one order |

#### url-slug-keywords
- **Language and country homepages pass:** `/de`, `/us` and `/pt-br` need no keyword, nor does one version of such a homepage (`/en/6.1/`; the dot is required, `/en/42` is an id). Two letters that name neither, such as `/qr`, are a page.
- **A name the page uses:** `/tr/qr`, `/es2019` and `/iso27001` pass when the page's title or H1 writes "QR", "ES2019" or "ISO 27001". A plain number, a UUID and `/product-12345` never do.
- **Archives of a month or a day:** `/2004/12/` and `/04/12/` pass when the title or H1 names the year.
- **Any script counts:** `/обувь` and `/東京` are words; `/ürün-12345` is an id, like `/product-12345`.
- **Good:** `/blue-running-shoes`. **Bad:** `/product-12345`, `/?p=123`.
- **Fix:** Use descriptive keywords in URL slugs. Avoid numeric IDs and query parameters.

#### url-stop-words
- **Names stay:** `to-do` and `a-to-z` are no filler.
- **Short paths pass:** a path of one or two words (`/about`, `/our-data`) keeps them.
- **Suggested address:** left out when the slug has a negation (`not`, `without`, `dont`) or begins as a question (`how`, `can`), or when fewer than two words would stay: without its stop words it would say something else.
- **Fix:** Leave unnecessary stop words out of new addresses; do not change a published one for them. Prefer `/best-running-shoes` over `/the-best-running-shoes-for-you`.

#### url-uppercase
- **What it checks:** The letters of the path, in any script: `/Ürün` has one uppercase letter, `/ürün` none. The hex digits of an escape (`%C3%BC`) are not letters of the address, and a folder that names a language and region in its usual case (`/en-US/`, `/zh-Hant/`) is a code.
- **Advice:** An address that already redirects to a lowercase one needs its links and canonical updated. An identifier such as `QrT4W8kBY6ZL`, a signed token and a user name keep their case: an address with capitals only there passes, and `keptNames` lists them. Words run together (`Best10Lamps`) are no identifier. A user name is one after `@` or in a folder of users that the address starts with (`/users/`, `/u/`), or one that the page's title (`@name`) or its JSON-LD `Person` has.
- **Fix:** Use lowercase URLs. Set up redirects from uppercase to lowercase versions.

#### url-underscores
- **What it checks:** Underscores between two letters or digits of the path. One at an end of a name (`/_next`, `/draft_`) separates no words. One in a user name, known as in `url-uppercase`, stays: another spelling is another account.
- **Fix:** Use hyphens (`-`) instead of underscores (`_`). Google treats hyphens as word separators.

#### url-double-slash
- **Fix:** Remove double slashes from URL paths. Configure server to normalize.

#### url-spaces
- **What it checks:** An encoded space in the path fails. One in the query string only fails too, and the message says where it is; it passes when the canonical names an address without one.
- **Fix:** Replace spaces with hyphens in URLs. Never use `%20` in permanent URLs.

#### url-non-ascii
- **What it checks:** The decoded path. This is the one rule that reports letters outside ASCII; it names each and counts them. Percent-encoding that does not decode warns too.
- **Fix:** Words in the page's language may stay: Google advises them. Write the address percent-encoded in links, canonicals and the sitemap, and do not change a published one. Leave symbols, emoji and invisible characters out of new addresses.

#### url-length
- **Thresholds:** The full URL, scheme and host included, passes at 75 characters or fewer, warns up to 200, and fails above 200. A letter outside ASCII counts as one character, though a request sends `ü` as six; `encodedLength` in the details has the encoded length where it differs.
- **Fix:** Keep URLs short and descriptive.

#### url-repetitive-path
- **What it leaves out:** equal numbers, such as the month and day of a date (`/2026/12/12/`) or an id and a page (`/list/60/0/0`).
- **Fix:** Remove repeated segments like `/shoes/shoes/blue-shoes` when they are there by mistake. Two things of one name (`/addons/acme/acme`) may stay.

#### url-parameters
- **What it checks:** Excessive query parameters (3-5 warn, more than 5 fail) in the address a search result shows: the canonical on the same site, else the URL that served the page, after redirects. A noindex page is not asked. `url-length` and `url-slug-keywords` read the same address. Plus two things in the query string: more than one literal `?` in the URL, which is malformed (usually a concatenation mistake) unless it belongs to an address carried as a value (`return_to=/news?page=2`), and the same parameter name repeated (`type[]=a&type[]=b`), which works and of which a search engine may read only one value. When the page's own URL passes, the page's internal links are read as written, and a link with either warns: a crawl sorts and re-encodes the URLs it requests, so only the href still shows the mistake.
- **Fix:** Minimize query parameters. Use clean URL paths instead. Join values of repeated parameters and ensure only one `?` separates the path from the query

#### url-session-ids
- **Fix:** Remove session IDs from URLs. Use cookies for session management instead.

#### url-tracking-params
- **What it checks:** Tracking parameters (`utm_*`, `gclid`, `fbclid` and similar) in the page's requested URL, then in its internal links as written. A crawl drops these parameters before it requests a URL, so a site that links to its own pages with them is found from the href. Links to other sites are not read. The advice follows the page: where the canonical is already clean, only the links are left to fix.
- **Fix:** Strip UTM and tracking parameters from canonical URLs and from links between your own pages. Handle via server-side analytics.

#### url-internal-search
- **What it checks:** The URL: a query parameter that search forms use (`q`, `s`, `query`, `search`, `keyword` and similar), or a path ending in `/search`, `/results`, `/search-results` or `/site-search` with a query string. A noindex page passes. One letter outside such a path (`/authors?keyword=R`) is an entry of an index and passes. A page whose canonical names a page that is not a search result still warns, with the advice to keep that canonical and link to it; a canonical that is the search page itself is not one.
- **Fix:** Block internal search result pages from indexing with noindex or robots.txt, unless their canonical already names the plain page.

#### url-http-https-duplicate
- **What it checks:** An absolute canonical URL whose protocol differs from the page's, such as an HTTPS page with an `http://` canonical. A missing or relative canonical passes. The rule does not request the page over the other protocol.
- **Fix:** Use HTTPS for both. On an HTTPS page, change the `http://` canonical to `https://`. On a page served over `http://` with an `https://` canonical, serve the page over HTTPS and redirect the `http://` address there; leave the canonical as it is.

#### url-parameter-order
- **What it checks:** The page's URL and its internal links, as written, grouped by path and by the set of query parameters. Two written forms with the same set in a different order (`?color=red&size=m` and `?size=m&color=red`) are two URLs to a search engine for one page, so it is crawled twice and its signals split until a canonical joins them. URLs with fewer than two parameters are not judged. Advisory: reported, not scored.
- **Fix:** Build each URL's query string in one fixed parameter order wherever the site links to it, and point a canonical at that form.

---

<a id="redirect"></a>

### Redirects (12 rules)

Validates redirect implementation, types, and common redirect issues.

In a crawl, `redirect-broken`, `redirect-loop` and `redirect-type` are the only rules that run on a URL that redirects to a page crawled under its own address: that page is judged by all of them, once. A page the crawl has no other address of is judged in full on one URL that leads to it. Links to a redirecting URL are reported on the pages that carry them (`links-redirect-chains`, `links-avoidable-redirect`), and its place in the sitemap by `crawl-sitemap-non-200`.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `redirect-meta-refresh` | No Meta Refresh Redirect | 15 | warn/fail | `<meta http-equiv="refresh">` in any letter case: an instant redirect warns; a delayed redirect or a reload fails, unless due after more than 20 hours |
| `redirect-javascript` | No JavaScript Redirects | 12 | warn | Detects JavaScript-based redirects |
| `redirect-http-refresh` | No HTTP Refresh Header | 10 | warn/fail | The `Refresh` response header, judged as `redirect-meta-refresh` judges the element: an instant redirect warns; a delayed redirect or a reload fails, unless due after more than 20 hours |
| `redirect-loop` | No Redirect Loops | 15 | fail | Detects circular redirect chains |
| `redirect-type` | Redirect Type | 12 | warn | Warns when a hop in the page's redirect chain is temporary (302, 303, 307) rather than 301 or 308 |
| `redirect-broken` | No Broken Redirects | 15 | fail | A redirect chain of at least one hop ends in 4xx or 5xx; a page reached without a redirect passes |
| `redirect-resource` | No HTTP Resource Redirects | 10 (advisory) | pass | Lists stylesheets, scripts or images an HTTPS page loads from `http://` URLs; they are scored by `security-mixed-content` |
| `redirect-case-normalization` | URL Case Normalization | 8 | warn | The served URL differs from its canonical only by letter case, in any script; `%c3` and `%C3` are the same escape |
| `redirect-resource-broken` | No Broken Resource Redirects | 12 | fail | Redirected page resources resolve to a 4xx/5xx status (requires render; not measured without --cwv) |
| `redirect-resource-loop` | No Resource Redirect Loops | 12 | fail | Page resources caught in a redirect loop and never resolve (requires render; not measured without --cwv) |
| `redirect-resource-chain` | No Resource Redirect Chains | 8 | warn | Page resources resolve through multi-hop redirect chains (requires render; not measured without --cwv) |
| `redirect-resource-once` | File Addresses Without a Redirect | 1 (advisory) | warn | Images, scripts and stylesheets whose address in the HTML has permanently moved, one redirect away |

#### redirect-meta-refresh
- **What it checks:** The first `<meta http-equiv="refresh">`, matched in any letter case, read as browsers read its `content` (a delay, then `;`, `,` or ASCII whitespace, then an optional `url=`; a no-break space is not whitespace there). An instant redirect (delay 0 with a URL) warns: Google treats it as a permanent redirect, though a server-side one is preferred. A redirect after a delay fails: Google treats it as temporary, and WCAG 2.2 F40 lists a timed redirect as a Level A failure. A refresh without a URL reloads the page and fails (WCAG F41). Neither failure applies to a delay over 72,000 seconds (20 hours), as in WCAG's test procedures and axe-core: such a reload passes, and such a redirect warns, since Google still treats it as temporary. Content that does not start with a delay is ignored by browsers and passes.
- **Fix:** Replace `<meta http-equiv="refresh">` with server-side 301 redirects.

#### redirect-javascript
- **What it checks:** Inline scripts, and the `onload` of `<body>`, that change the address as the page loads. One changed by a click or a form is navigation and passes. So does one behind a condition that does not hold for this page, where the script itself shows it: another address or query parameter, a `#fragment`, a page shown in a frame, or a variable the server left empty. Nor does one that a first visit never meets: a condition that asks for a cookie or a stored value by its name (`getCookie('region')`, `localStorage.getItem('back')`), directly or through a function of the script that gives nothing without one, or for Internet Explorer. Search engines load each page without earlier cookies and storage. A redirect for a visitor who has no cookie yet still warns, and so does one for phones.
- **Fix:** Replace `window.location` redirects with server-side 301 redirects. Crawlers may not execute JS.

#### redirect-http-refresh
- **What it checks:** The `Refresh` response header. Browsers run the same declarative refresh steps on it as on `<meta http-equiv="refresh">` (WHATWG HTML), and Google reads it as the same redirect, so it gets the same verdicts as `redirect-meta-refresh`: an instant redirect warns, a delayed redirect or a reload fails, a reload due after more than 72,000 seconds passes and such a redirect warns, and a value that does not start with a delay passes.
- **Fix:** Replace HTTP Refresh headers with proper 301/302 status codes.

#### redirect-loop
- **Fix:** Trace the redirect chain and break the circular reference.

#### redirect-type
- **301 (permanent):** For pages that have moved permanently. Passes link equity.
- **302 (temporary):** For temporary moves only, for the sign-in form in front of a page, and for a language chosen for the visitor (`/privacy/` to `/en-US/privacy/`): those pass. **Fix:** Use 301 for permanent redirects.
- **Two kinds where 301 is no cure:** one version for a country or language sent to another (`/en-jp/shop` to `/en-eu/shop`), and an inner address sent to the home page. Both warn with advice of their own.
- **In a crawl:** a hop from one linked form of the page to another form of the same page (`/a` to `/a/`, or one that only drops a tracking parameter) is skipped, as in `redirect-broken`: which form the crawl fetched first is its own choice. The redirect is reported on the pages that link `/a`, by `links-redirect-chains`. A hop that changes letter case is still judged, and so is the start URL's own hop: that form is the one you asked for.

#### redirect-broken
- **Not measured** when bot protection answered at the end of the redirects.
- **What it checks:** The final status of a redirect chain with at least one redirect hop. A 4xx or 5xx at its end fails. A page reached without a redirect passes whatever its status, since an error page there is not a broken redirect. In a crawl, a hop from one linked form of the page to another form of the same page (`/a` to `/a/`) does not count as a redirect, except at the start URL. A single-page audit of an error page stops with exit code 2 (`http-error`) before rules run. Not measured when no redirect chain was recorded
- **Fix:** Update or remove redirects whose target URL returns 4xx or 5xx errors.

#### redirect-resource
- **What it checks:** On an HTTPS page, stylesheets, scripts and images whose URL starts with `http://`, in capitals too. No request is made: such URLs usually redirect to HTTPS. The rule lists them in its details and passes, because `security-mixed-content` scores the same resources; `details.scoredBy` names it. Pages served over HTTP pass
- **Fix:** Change the resource URLs to `https://`.

#### redirect-case-normalization
- **When the canonical's own spelling redirects here:** the canonical tag is wrong, not the redirect, and the message says so.
- **What it checks:** The URL the server finally served, after redirects, against the page's canonical URL. A difference only in letter case warns. A requested case variant that 301s to the canonical form passes
- **Fix:** Redirect every other casing of the URL to the canonical form with a 301.

#### redirect-resource-broken
- **What it checks:** Page subresources (scripts, stylesheets, images, fonts and others) whose requests were redirected and ended in a 4xx or 5xx response. The page loads without the resource. js-failed-requests reports resources that fail without a redirect. Not measured without `--cwv`, because per-resource redirect chains come from the Playwright render
- **Fix:** Update the resource URLs to point directly at a working destination

#### redirect-resource-loop
- **What it checks:** A page resource request that loops back to a URL already present in its own redirect chain. The browser aborts with ERR_TOO_MANY_REDIRECTS, so the page loads without that script, stylesheet, or image. Requests that share an address of their chains are counted as one loop. Not measured without `--cwv`
- **Fix:** Fix the redirect target so the chain resolves to a final resource instead of looping

#### redirect-resource-chain
- **What it checks:** Page resources that resolve through redirect chains of 2 or more hops. Each extra hop adds latency. A single hop (http to https, trailing-slash normalisation) passes, and redirect-resource-loop reports looping resources instead. Not measured without `--cwv`
- **Fix:** Point resource URLs directly at the final destination. A file on another site whose address is not in the HTML (`notInHtml`) is asked for by a script or a style sheet: change it there if that is yours, and remove or delay the tag if it is another company's

#### redirect-resource-once
- **What it checks:** The images, scripts and stylesheets the page's HTML names, without a render too: a file whose address answers 301 or 308 and is there one redirect later. [Chrome's guidance](https://developer.chrome.com/docs/lighthouse/performance/redirects) is to point at the current location, since the extra trip can delay the file by hundreds of milliseconds.
- **Not reported:** a temporary redirect (302, 303, 307), because [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4) tells a client to keep using that address (a CDN's `latest`, a signed link, a file behind a session); a target that is one build of the file, since the next release leaves it behind: an unversioned script or stylesheet that leads to a versioned one, part of a version that leads to the whole of it (`@3.1` to `@3.1.9`), a name that gets a content hash (`widget.js` to `widget.0f3a9c1d.js`); a signed target; an address on another site that names no file (a favicon or font service); a target that is a web page or another format of the same image; an address only a script asks for. Two redirects or more are `redirect-resource-chain`'s, a file that does not load `redirect-resource-broken`'s, and an `http://` file on an HTTPS page `security-mixed-content`'s. A file the run did not ask for, or whose number of redirects it does not know, is counted in `details.filesNotKnown`: when nothing was found and one of them gave no answer, the rule takes no reading and does not pass, and `details.filesChecked` says how many are known.
- **Fix:** Write the address each file has now in the HTML.

The three resource redirect rules read the first 500 resources a render recorded per page. When a page loaded more, the rest are counted in the render's totals but not inspected, and a pass says so ("among the first 500 resources (N more were counted, not inspected)", `details.rowsNotInspected`).

---

<a id="mobile"></a>

### Mobile (13 rules)

Mobile-friendliness checks for font size, viewport, and responsive layout.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `mobile-font-size` | Mobile Font Size | 15 | warn/fail | Text large enough to read on a phone. With `--cwv --mobile` (single page), or `--cwv --phone-layout` in a crawl, measures the text as a phone displays it; without, judges inline styles and the page's own `<style>` (text under 12px, paragraph lines under 1.2) and is otherwise not measured |
| `mobile-horizontal-scroll` | Horizontal Scroll | 15 | warn/fail | Detects elements causing horizontal scrolling. With `--cwv --mobile` (single page), or `--cwv --phone-layout` in a crawl, measures the page's width at a phone's |
| `mobile-interstitials` | Intrusive Interstitials | 10 | warn/fail | Overlays that cover the page when it opens, read from the HTML and, with a render, from the rendered page |
| `mobile-viewport-width` | Viewport Fixed Width | 10 | fail | Fails when the viewport meta tag sets a fixed pixel width instead of `device-width` |
| `mobile-multiple-viewports` | Multiple Viewport Tags | 8 | fail | Detects multiple viewport meta tags |
| `mobile-parity-content` | Mobile Content Parity | 10 | warn/fail | Mobile body content vs desktop render (requires --cwv --mobile) |
| `mobile-parity-title` | Mobile Title & Description Parity | 8 | warn/fail | Title/description match between renders (requires --cwv --mobile) |
| `mobile-parity-canonical` | Mobile Canonical Parity | 8 | fail | Canonical matches between renders (requires --cwv --mobile) |
| `mobile-parity-structured-data` | Mobile Structured Data Parity | 8 | fail | JSON-LD present on mobile as on desktop (requires --cwv --mobile) |
| `mobile-parity-links` | Mobile Internal Link Parity | 6 | warn | Mobile shows at least half as many links as desktop; counts every `a[href]` except fragments and `javascript:` (requires --cwv --mobile) |
| `mobile-image-maps` | Image Maps | 8 | warn | Detects `<map>`/`<area>` image maps, whose fixed-coordinate tap targets do not adapt to mobile screens |
| `mobile-separate-urls` | Separate Mobile URL | 5 (advisory) | warn/fail | A mobile alternate (`max-width` up to 640px) that does not load fails; one without a canonical back to this page warns |
| `mobile-viewport-content` | Viewport Meta Content | 10 | warn | Validates viewport directives: width present, initial-scale=1, no minimum-scale |

#### mobile-font-size
- **With a phone layout** (`--cwv --mobile` on a single page, `--cwv --phone-layout` in a crawl): the displayed font size of up to 400 visible text nodes at 393 CSS pixels wide; text pushed off the page (`text-indent: -9999px`) is not visible. Under 60% of the text at 12px or more fails, the line Lighthouse's legible-font-size audit drew; any smaller text warns and names an example. A page the phone shows zoomed out has its text measured at the size it appears, and the message says why: the page has no device-width viewport, or its viewport is `width=device-width` without `initial-scale=1` and its content is wider than the screen, so the phone shrinks the page to fit. When it was not measured, the static check below applies.
- **Without it:** a base font size under 12px on `<html>` or `<body>`, set inline or in the page's `<style>` outside `@media`, or inline sizes under 12px on more than 40% of the text, fails. Less small text than that, or a paragraph of 100 characters or more with a line height under 1.2, warns. Anything else is not measured: stylesheets and scripts decide the size. So is a share (`0.7em`) of a size the HTML does not give, and a small size on `<body>` when most of the text has a size of its own. An `!important` size in the page's `<style>` wins over an inline one.
- **Fix:** Use minimum 16px for body text, 12px absolute minimum. Prefer rem/em units.

#### mobile-horizontal-scroll
- **With a phone layout** (`--cwv --mobile` on a single page, `--cwv --phone-layout` in a crawl): the page's content width against its layout viewport at 393 CSS pixels wide. Content more than one pixel wider, on a page that can scroll sideways, fails and names the outermost elements past the edge, and the scrolling box an absolutely positioned one escapes; on a `width=device-width` viewport without `initial-scale=1` the phone zooms out to fit that content instead of scrolling, which fails too and the message says so. A root or body with `overflow-x: hidden` or `clip` cannot scroll sideways and passes. A page without a device-width viewport is laid out 980px wide and shown zoomed out; it passes whatever its content's width, the message gives that width, and the viewport rules report the missing viewport.
- **Without it:** an inline `width` over 400px, or a `width` attribute that wide on a table, with no `max-width` and nothing around it that scrolls or clips by its inline style, the page's own `<style>` or a known class name, warns: it may scroll the page or be cut off. The box WordPress puts around a picture (`wp-caption`, `wp-video`) is not measured, and the message gives its width: most themes cap it. An element with no box on a phone (`hidden xl:grid`), or cut away entirely by an inline `clip-path: inset(...)`, is not counted. On a page with no stylesheet at all, so do an image, video or iframe that wide and a `<pre>` with lines over 60 characters; elsewhere the site's CSS decides how wide those are drawn. When nothing is found the rule is not measured: a stylesheet can still make the page wider than the screen. Nor is it on a page whose viewport tag is missing or gives neither `device-width` nor `initial-scale`: a phone shows that page zoomed out. The message names the viewport rule that reports it, where one does.
- **Fix:** Add `max-width: 100%` to images, `overflow-x: auto` to tables, use responsive iframes. Give a scrolling box `position: relative` when absolutely positioned elements inside it, such as text for screen readers, escape it.

#### mobile-interstitials
- **What it checks:** An element that its inline style, or utility classes such as `fixed inset-0`, fix over the screen fails. A popup fixed on the page, a `<dialog open>`, a modal in its open state, or an inline script that opens a dialog as the page loads warns. A window whose `x-show`, `v-show` or `ng-show` state starts closed is not open; where the HTML does not say how it starts, a cloak (`x-cloak`) on it decides. One the page's own `<style>` takes off the screen, or a `<template>` holds, is not open. Nor is a "loading" screen that the HTML's own stream replaces, or a box the page itself scrolls in: one that holds the main content or the H1, and at least half of the text, with no main content outside it, and is not called a dialog or a popup. With `--render` the page after its scripts ran is read too, and a window that is closed there is not reported.
- **Skips:** Cookie consent, GDPR, age verification, login dialogs and disclaimers, known by the class names or id of the window and not by what it says. A window called a disclaimer that offers something, or holds a field to fill in or a frame, is reported all the same.
- **Fix:** Remove popups covering main content. Use compact banners instead of full-screen overlays.

#### mobile-viewport-width
- **Fix:** Use `width=device-width` in the viewport meta tag, not a fixed pixel width.

#### mobile-multiple-viewports
- **Fix:** Use a single `<meta name="viewport">` tag. Remove duplicates.

#### mobile-image-maps
- **What it checks:** Client-side image maps (`<map>` with `<area>` children). Their tap targets rely on precise pixel coordinates over a fixed-size image, so they do not reflow or rescale and are effectively unusable on small touch screens
- **Fix:** Replace image maps with SVG links or positioned anchors over a fluid image

#### mobile-viewport-content
- **What it checks:** The directives inside the viewport meta tag's content attribute: a `width` directive must be present, `initial-scale` must be present and equal to 1, and `minimum-scale` must not be set (it limits how far users can zoom out). Not measured when no viewport tag exists at all (handled by core-viewport-present)
- **Fix:** Use `<meta name="viewport" content="width=device-width, initial-scale=1">`

---

<a id="i18n"></a>

### Internationalization (15 rules)

Checks language declarations and multi-language hreflang implementation.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `i18n-lang-attribute` | Lang Attribute | 10 | warn/fail | Checks `lang` on `<html>` element |
| `i18n-hreflang` | Hreflang Tags | 10 | warn/fail | Validates hreflang link elements; a page without them warns only when it links to its own path under another locale prefix, or in a crawl without one |
| `i18n-hreflang-return-links` | Hreflang Return Links | 12 | warn | Warns when the page's hreflang set has no entry pointing at this page (self-reference) |
| `i18n-hreflang-to-noindex` | Hreflang to Noindex Conflict | 10 | fail | Fails when this page declares hreflang and also carries noindex (robots or googlebot meta tag, or X-Robots-Tag) |
| `i18n-hreflang-to-non-canonical` | Hreflang to Non-Canonical URL | 10 | warn | Warns when the hreflang entry for this page points at a URL other than the page's canonical |
| `i18n-hreflang-to-broken` | Hreflang to Broken URLs | 10 | fail | Malformed hreflang URLs; in crawl mode also targets that returned 4xx/5xx |
| `i18n-hreflang-to-redirect` | Hreflang to Redirect | 8 | warn | Hreflang target redirects (HTTP on HTTPS site, or a redirect the run saw) |
| `i18n-hreflang-conflicting` | Conflicting Hreflang Annotations | 10 | fail | Conflicting hreflang declarations |
| `i18n-hreflang-lang-mismatch` | Hreflang Lang Mismatch | 8 | warn | Warns when the primary language of `<html lang>` differs from the page's hreflang self-reference code. `no` covers `nb` and `nn` |
| `i18n-hreflang-multiple-methods` | Hreflang Multiple Methods | 6 | warn | Warns when hreflang is declared in both HTML link tags and the HTTP Link header |
| `i18n-hreflang-relative-url` | Hreflang Relative URLs | 6 | fail | Hreflang annotations must use absolute URLs, not relative ones |
| `i18n-hreflang-x-default` | Language Alternate Same as x-default | 1 (advisory) | pass only | Reports when a language annotation targets the same URL as x-default (insight) |
| `i18n-hreflang-x-default-missing` | Language Versions Without x-default | 1 (advisory) | warn | Pages with versions in several languages name no x-default; said once for the site |
| `i18n-hreflang-incoming-invalid` | Hreflang to This Page Uses Invalid Codes | 8 | fail | Hreflang annotations from other crawled pages targeting this URL use invalid language/region codes (requires --crawl) |
| `i18n-hreflang-region` | Hreflang Region Is a Country | 5 (advisory) | warn | The region in an hreflang code is not an assigned ISO 3166-1 country code (`en-UK`, `en-EU`) |

#### i18n-lang-attribute
- **What it checks:** The `lang` attribute on `<html>`. A missing or empty one fails. A value that is not a well-formed BCP 47 tag warns. Tags are read in any case and may carry a script, a region of two letters or three digits, and variants (`en-US`, `EN-US`, `zh-Hant-TW`, `es-419`, `de-CH-1996`); a two-letter language must exist, so `es419`, `en_US`, `english` and `GB` warn.
- **Fix:** Add the language the page is written in, as a valid BCP 47 language code (e.g., `<html lang="en">`, "tr", "zh-Hans"). The advice names the language when `og:locale`, the page's own hreflang code or the first folder of its address states one and they agree.

#### i18n-hreflang
- **What it checks:** Each `<link rel="alternate" hreflang>`. An empty value, a code that is not an ISO 639-1 language with an optional ISO 15924 script and ISO 3166-1 alpha-2 region (`en`, `en-GB`, `zh-Hant`, `zh-Hans-US`, in any case; numeric regions such as `es-419` are not hreflang codes), or a repeated code (`en-GB` and `en-gb` are one code) fails. A relative href or no self-reference warns; a page listed only as `x-default` is told to add the code of its own language. The optional `x-default` is `i18n-hreflang-x-default`'s subject. A page with no hreflang link elements passes when the HTTP `Link` header declares hreflang. Otherwise it warns only when the page links to its own path under another locale prefix (`/en/docs/x` to `/fr/docs/x`) and its first path segment matches `<html lang>`. In a crawl, a link to the same path with no prefix (`/de/docs/x` to `/docs/x`) counts too when that page answered and is no redirect or canonical copy, and the prefix is a language: it matches `<html lang>`, or a third version (`/en/docs/x`) was crawled. Hreflang in the XML sitemap is not read here; the advisory `crawl-sitemap-hreflang` checks it.
- **Fix:** Add `<link rel="alternate" hreflang="xx" href="...">` for each language version.

#### i18n-hreflang-return-links
- **What it checks:** Whether the page's own hreflang set contains an entry whose href is this page (same host and path), or its canonical when that is another address. It does not fetch the targets. In a crawl, `crawl-hreflang-reciprocity` checks that targets annotate this page in return.
- **Fix:** Add a `<link rel="alternate" hreflang="xx" href="...">` that points at the current page URL, or at its canonical when that is another address.

#### i18n-hreflang-to-noindex
- **What it checks:** This page declares hreflang link elements and also carries `noindex` in a `robots` or `googlebot` meta tag or the X-Robots-Tag header. Noindex hreflang targets are checked by `crawl-hreflang-to-noindex` in a crawl.
- **Fix:** Remove the noindex so this language version can be indexed, or remove the hreflang annotations.

#### i18n-hreflang-to-non-canonical
- **Fix:** Point hreflang to canonical URLs only. Don't reference non-canonical URL variants.

#### i18n-hreflang-to-broken / i18n-hreflang-to-redirect
- **What it checks:** Statically: empty, fragment-only, `javascript:`, unparsable or non-HTTP(S) hreflang hrefs (broken), and hreflang using HTTP on an HTTPS page (redirect heuristic). In crawl mode (`--crawl`) both rules add a live check against the crawled targets' status codes: 4xx/5xx fail as broken and the message names the statuses; targets the crawl could not load, or that refused it (401, 403, 429, a bot check), are not measured, and 3xx responses warn as redirects. `i18n-hreflang-to-redirect` also reads what the run's link checks saw (`targetsAnswered`). The message counts redirects among the targets that answered. Where a redirect ends at another version of the set, or at an address robots.txt disallows, the advice is to stop the redirect and not to write its final address. Targets nobody asked are skipped; `i18n-hreflang-to-broken` gives `targetsCrawled`, how many of the page's targets were crawled
- **Fix:** Update hreflang targets to valid, non-redirecting URLs. All hreflang targets should return 200.

#### i18n-hreflang-conflicting
- **What it checks:** Three conflict forms: the same language/region code pointing to multiple different URLs, the same URL given for several languages, and the current page self-referenced for several languages. One URL for several regions of one language (`en` and `en-IE`) is not a conflict: Google allows the catch-all page of a language to be one of the regional pages (`sharedUrls` in the details). A language code that shares its target with x-default is not a conflict, because x-default is a fallback declaration.
- **Fix:** Resolve conflicting hreflang declarations. Each language/region pair should map to exactly one URL, and each URL, the page itself included, to one language.

#### i18n-hreflang-lang-mismatch
- **What it checks:** The primary language subtag of `<html lang>` against that of the hreflang entry pointing at this page, so `en-US` matches `en`, and `pt_BR` matches `pt-BR`. An entry points at this page when it has the same path and parameters (tracking ones aside), or, when none does, the path alone. The page text is not analysed. In a crawl, a page that does not list itself is compared with the codes other pages that answered 200 give it, and warns when none of them is its language. Codes that name no language (`cn`, `us`) are `i18n-hreflang-incoming-invalid`'s finding alone; `eng` and `english` count as `en`; a language without a two-letter code (`gsw`) is not compared. Without a lang attribute, or with neither kind of code, the rule passes.
- **Fix:** Make `<html lang>` and the page's hreflang code name the same language. `eu` is Basque, not Europe: a code starts with a language, and a region is a country after it (`en-GB`).

#### i18n-hreflang-multiple-methods
- **What it checks:** Hreflang declared both in HTML `<link rel="alternate" hreflang>` tags and in an HTTP `Link` header on the same page. Hreflang in the XML sitemap is not read.
- **Fix:** Use a single method for hreflang: HTML link tags, HTTP headers, or sitemap. Don't mix methods.

#### i18n-hreflang-relative-url
- **What it checks:** Hreflang annotations whose href is a relative URL (`/fr/`, `fr/page`, or protocol-relative `//example.com/fr/`). Targets must be absolute URLs including the protocol; relative ones are invalid per the hreflang specification and may break the entire annotation set
- **Fix:** Rewrite hreflang hrefs as absolute URLs (e.g. `https://example.com/fr/`)

#### i18n-hreflang-x-default
- **What it checks:** Insight-level: the URL targeted by the x-default annotation is also targeted by a language/region annotation on the same page. This is not an error: x-default is the fallback shown when no language matches. The rule reports the overlap so you can confirm it is deliberate, and always passes.
- **Fix:** No action required; confirm the overlap is intentional

#### i18n-hreflang-x-default-missing
- **What it checks:** Whether a set of hreflang versions in two or more languages, at two or more addresses, names an `x-default`. Google suggests a [fallback page for unmatched languages](https://developers.google.com/search/docs/specialty/international/localized-versions), "especially on language/country selectors or auto-redirecting home pages". It is a suggestion, so the rule never moves a score.
- **Said once:** hreflang comes from a template, so a crawl reports it on one page: the start page when it is one of them, else the first by address. The message has the number of pages, and `details.pages` the first 20, each at the address the crawl asked for. Only indexable pages are counted, and a noindex page audited alone passes.
- **Not reported:** the regions of one language (`en-US`, `en-GB`), for which Google asks for a plain `en` instead, and a site whose `Link` header or sitemap names an `x-default`.
- **Fix:** Add `<link rel="alternate" hreflang="x-default" href="...">` to each set, with the page meant for everyone else. Leave it out if no page is meant for them.

#### i18n-hreflang-incoming-invalid
- **What it checks:** The incoming counterpart to i18n-hreflang's outgoing validation: other crawled pages pointing hreflang annotations AT this URL must use valid codes, read as `i18n-hreflang` reads them: a language with an optional script and region, in any case (`en`, `en-GB`, `zh-Hant`; x-default is always valid). An invalid code makes the annotation unusable, so this page loses the cluster membership the source page tried to declare. Crawl mode only
- **Fix:** Fix the annotations on the source pages to use valid ISO 639-1 language codes with an optional ISO 15924 script and ISO 3166-1 Alpha-2 region (e.g. "en", "en-GB", "zh-Hant")

#### i18n-hreflang-region
- **What it checks:** The region part of each hreflang code on the page, in any case, against the 249 assigned ISO 3166-1 alpha-2 country codes plus `XK` (Kosovo). `en-UK`, `en-uk`, `en-EU` and `en-AA` warn; `en-GB`, `en-gb`, `sq-XK`, `zh-Hant`, `zh-Hans-US` and `x-default` pass. The message names the code meant for a known mix-up (`UK` is `GB`, `EL` is `GR`) and says to drop the region for a group of countries (`EU`). A code written country first (`ba-el`, with the address under `/ba/el/`) is told to turn round (`el-BA`). Codes that are not hreflang codes at all are left to `i18n-hreflang`, whose verdicts this rule does not change. Pages without hreflang are not measured. Advisory
- **Fix:** Write a country code after the language (`en-GB`), or the language alone when the page serves a group of countries

---

<a id="htmlval"></a>

### HTML Validation (12 rules)

Validates HTML document structure, DOCTYPE, charset, and common markup issues.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `htmlval-missing-doctype` | DOCTYPE Declaration | 15 | fail | Checks that the document starts with a `<!DOCTYPE>` declaration; any DOCTYPE passes |
| `htmlval-missing-charset` | Charset Declaration | 15 | warn/fail | Checks for charset declaration |
| `htmlval-invalid-head` | Valid Head Elements | 10 | warn/fail | `<head>` holds only its eight allowed elements; fails when something closes it before a canonical or hreflang tag |
| `htmlval-noscript-in-head` | Noscript in Head | 5 | warn | Warns when a `<noscript>` in `<head>` contains elements other than `<link>`, `<style>` and `<meta>` |
| `htmlval-multiple-heads` | Single Head Element | 10 | fail | Detects multiple `<head>` elements |
| `htmlval-size-limit` | HTML Document Size | 8 | warn/fail | Warns over 1.5 MB of HTML and fails over 2 MB, where Googlebot stops reading |
| `htmlval-lorem-ipsum` | No Placeholder Text | 5 | fail | Placeholder text left in the page: the words of lorem ipsum, or a heading or box that says only its name |
| `htmlval-multiple-titles` | Single Title Element | 12 | fail | Detects multiple `<title>` tags |
| `htmlval-multiple-descriptions` | Single Meta Description | 10 | fail | Detects multiple meta description tags |
| `htmlval-title-outside-head` | Title Element Inside Head | 12 | fail | Detects `<title>` elements placed outside of `<head>` |
| `htmlval-base-url` | Valid Base URL | 6 | warn/fail | Checks the document has at most one `<base>` element, with a valid href or a `target` alone |
| `htmlval-body-structure` | Document Structure | 5 (advisory) | fail | Raw source: a second `<body>`, a `<body>` before `<html>`, or content between `<html>` and `<head>` |

#### htmlval-missing-doctype
- **What it checks:** A DOCTYPE before anything but white space, a byte order mark and comments, which HTML allows there. An XML declaration (`<?xml …?>`) is read as a comment. Where the DOCTYPE stands behind anything else, browsers ignore it, and the message says that it is there but not first.
- **Fix:** Add `<!DOCTYPE html>` as the first line of every HTML document, or remove what stands before it.

#### htmlval-missing-charset
- **What it checks:** A charset in the `Content-Type` header or in the HTML. A page whose only sign is a byte order mark warns. Browsers look for the `<meta>` in the first 1,024 bytes before they parse, so one there passes outside `<head>` too, as on a page with a notice printed above its doctype (`htmlval-missing-doctype` reports that). One outside `<head>` and after those bytes counts as none, and the message says where it is.
- **Fix:** Put `<meta charset="utf-8">` at the very top of `<head>`.

#### htmlval-invalid-head
- **What it checks:** Start tags and text in the served source between `<head>` and `</head>` (or `<body>`), leaving out comments and the content of script, style, template, noframes and `<noscript>`. Only title, meta, script, style, link, base, noscript and template belong in `<head>` (WHATWG HTML, "in head" insertion mode), and the obsolete noframes, basefont and bgsound do not close it; any other element, or text that is not HTML whitespace (tab, line feed, form feed, carriage return, space; a no-break space or byte order mark is text, named by its code point), closes it early, and every tag after that point is parsed as body. Google stops reading the head at the same point. The rule fails when a canonical or hreflang tag is written after the break, since Google reads both only in the head, and warns otherwise. A robots meta tag after the break only warns, with `details.robotsAfterBreak`: Google honours robots meta tags in `<body>` as well ([robots meta tag documentation](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag)); `details` give the element, its line and the tags after it. A head written with neither `</head>` nor `<body>`, which HTML allows, simply ends at the first body content: that is not a break. The rule reads the source because the parsed DOM has already moved these elements into `<body>`. `core-canonical-present`, `core-robots-meta`, `i18n-hreflang` and the share-tag rules keep their verdicts and add `details.afterHeadBreak` when their tag is after the break.
- **Fix:** Only place valid elements in `<head>`: title, meta, script, style, link, base, noscript and template.

#### htmlval-noscript-in-head
- **Fix:** Move `<noscript>` elements from `<head>` to `<body>` (except for simple link/style fallbacks).

#### htmlval-multiple-heads
- **Fix:** Ensure only one `<head>` element exists. Fix template or CMS generating duplicates.

#### htmlval-size-limit
- **Thresholds:** Over 1.5 MB warns, over 2 MB fails: Googlebot reads the first 2 MB of an HTML file, so content and links after it can be missed. A smaller page is `perf-page-weight`'s to judge.
- **Fix:** Reduce HTML size by removing inline data, externalizing scripts/styles, paginating content.

#### htmlval-lorem-ipsum
- **Not the page's own:** Filler in a reader's comment, in documentation, in an article's quotation, or on a page whose title says something about it, passes.
- **What it checks:** The words of the filler ("lorem ipsum dolor sit"), or a heading, paragraph or box that says only its name. A sentence about lorem ipsum, a link or tag called so, and a name under a comment pass.
- **Fix:** Replace placeholder "Lorem ipsum" text with real content before publishing.

#### htmlval-multiple-titles / htmlval-multiple-descriptions
- **Fix:** Ensure only one `<title>` tag and one `<meta name="description">` exist per page.

#### htmlval-title-outside-head
- **What it checks:** `<title>` elements placed outside of `<head>`, for example in the `<body>`. Search engines may ignore such a title, which leaves the page without a recognised title for indexing and search display. An inline SVG's own `<title>` is not counted.
- **Fix:** Move the `<title>` element into the `<head>`

#### htmlval-base-url
- **What it checks:** The `<base>` element, which sets the base URL for every relative link on the page. Fails on an empty or malformed href, a non-HTTP(S) absolute href, or multiple `<base>` elements with different hrefs; warns on multiple identical `<base>` elements (only one is allowed per document)
- **Fix:** Keep at most one `<base>` element with a valid href so relative links resolve correctly for crawlers

---

<a id="geo"></a>

### AI/GEO Readiness (13 rules)

Checks for Generative Engine Optimization: semantic HTML, content structure, and AI bot accessibility.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `geo-semantic-html` | Semantic HTML Structure | 25 | warn/fail | Checks for semantic HTML5 elements |
| `geo-content-structure` | Content Structure for AI | 25 | warn/fail | Checks content is well-structured for extraction |
| `geo-ai-bot-access` | AI Bot Access | 20 | warn/fail | Warns when robots.txt blocks some AI answer-engine crawlers with `Disallow: /`, fails when it blocks all; training-only crawlers are not penalised |
| `geo-llms-txt` | llms.txt Reference | 15 | warn | Warns when the site serves no `/llms.txt` at its root (the only address asked, once per origin) and the page references none, or references one on its own site, in the HTML or a `Link` header, that does not answer |
| `geo-schema-drift` | Schema Content Drift | 15 | warn/fail | Checks schema markup matches actual content |
| `geo-content-signals` | Content-Signal Policy | 6 | warn | robots.txt Content-Signal syntax and contradictions with training-crawler blocks |
| `geo-noai-signals` | AI Opt-Out Directives | 1 (advisory) | pass only | Reports noai and noimageai without scoring them down |
| `geo-agents-md` | AGENTS.md | 2 | warn | An AGENTS.md file exists and is not an HTML fallback |
| `geo-well-known` | Well-Known Agent Manifest | 1 | warn | An MCP or agent-card file exists under .well-known (`mcp.json`, `mcp/server-card.json`, `agent-card.json`, `agent.json`), or the page's `Link` header names one (`rel="agent-card"`, `rel="mcp-server-card"`) |
| `geo-rsl-license` | Robots License Target | 4 | warn | A robots.txt License URL resolves to a license document |
| `geo-markdown-response` | Markdown Response | 2 | warn | The origin serves Markdown for /. Not measured when the site does not answer the two requests or refuses one (403, 429, 5xx) |
| `geo-markdown-page` | Markdown For This URL | 1 | warn | A non-root URL has a Markdown representation |
| `geo-pay-per-crawl` | Pay-Per-Crawl Response | 3 | warn | An HTTP 402 response includes payment terms |

#### geo-semantic-html
- **Not measured:** A noindex page that would warn or fail, since AI answers built on search do not show it (a staging site is judged), and a shell that a script fills, without a render; one that is a picture, a frame or empty is judged. The same holds for `geo-content-structure`, which is not measured either where React left a part of `<main>` to the browser (see `content-word-count`).
- **`<article>`:** Proposed only on a page that is an article for certain, as `eeat-author-byline` says it.
- **Advice:** Names only the elements that are missing. A page with three or more elements that lacks none passes.
- **Fix:** Use semantic elements (`<article>`, `<section>`, `<aside>`, `<nav>`, `<main>`) instead of generic `<div>` wrappers.

#### geo-content-structure
- **Tables:** A `<table>` counts as structured data when it has a `<th>` or a `<caption>`; without them, or with `role="presentation"`, it is taken for layout.
- **Fix:** Organize content with clear headings, lists, tables, and paragraphs. Use definition lists for Q&A content.

#### geo-ai-bot-access
- **What it checks:** robots.txt groups with `Disallow: /` that apply, by name or through `User-agent: *`, to 13 answer-engine crawlers (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, Amzn-SearchBot, Google-Extended and others) and 15 training crawlers (GPTBot, ClaudeBot, Amazonbot, CCBot and others), by the role their operators document. Some answer engines blocked warns; all of them blocked fails. Blocked training crawlers are listed but pass. A missing robots.txt passes, and so does one that answers another 4xx, which crawlers treat alike; the message gives the status.
- **Fix:** Allow the answer-engine crawlers (OAI-SearchBot, PerplexityBot, Claude-SearchBot, Google-Extended) in robots.txt. Training crawlers such as GPTBot and ClaudeBot can stay blocked if that is your policy.

#### geo-llms-txt
- **What it checks:** The page HTML for a reference to llms.txt: `<link rel="llms">`, `<meta name="llms">`, or an `<a>` or `<link>` whose href ends in `/llms.txt` or `/.well-known/llms.txt`. A `Link` response header with `rel="llms-txt"` counts too. A file a reference names on the page's own site is asked for once, and warns when it is not there. Without a reference the rule asks for `/llms.txt` once per origin and passes when it is served; an HTML page in its place does not count, and no answer, a 429 or a 5xx is not measured, for the file a page names too: a server that could not answer did not say that there is no file. `geo-agents-md` and `geo-well-known` do the same when no path has the file and one was left open, `geo-rsl-license` for a License target that gives no answer, a 429 or a 5xx, and `geo-ai-bot-access` for robots.txt. Nor is a 401 or 403 when the start page is refused then as well (see technical-404-page).
- **Fix:** Add a `/llms.txt` file describing your site for AI systems (see llmstxt.org).

#### geo-schema-drift
- **What a finding means:** The page does not show the field in these words. The same thing said otherwise is no contradiction, so compare the two before you change either.
- **Not compared:** The name and description of a node about something else than the page: a `WebSite`, an `Organization` or one of its subtypes such as `Corporation`, a `VideoObject`, breadcrumbs, a menu entry, a list, and a node whose `url` or `@id` is another page when the page has a node of its own. The headline, author and description of the page's own node are.
- **How it is compared:** Character references (`&#8217;`), punctuation, accents, capitals and the space between two elements make no difference. An empty value is not compared. The same field with the same value in two nodes, such as an author in the article and in a node of their own, counts once.
- **Fix:** Ensure structured data (schema.org) accurately reflects the visible page content. Don't include schema for content that doesn't exist on the page.

#### geo-content-signals
- **Pass:** No `Content-Signal` line, or a valid one that does not contradict robots.txt. The keys are `search`, `ai-input` and `ai-train` (`yes` or `no`) and `use` (`immediate`, `reference` or `full`), which Cloudflare has on trial. **Warn:** A bad key or value, or `ai-train=yes` while GPTBot, CCBot, Google-Extended, ClaudeBot, or Bytespider is `Disallow: /`.
- **No robots.txt:** Passes, as a robots.txt without the line does. **Not measured:** robots.txt could not be read (a 5xx or no answer).

#### geo-noai-signals
- **Pass either way.** Lists `noai` and `noimageai` from robots meta tags and `X-Robots-Tag`. Declaring them is not a penalty.

#### geo-markdown-page
- **What it checks:** Two requests per page, one with `Accept: text/markdown` and one for the page's path with a `.md` suffix, or for the page's own version that its `<link rel="alternate" type="text/markdown">` names. A crawl asks at most `max_pages` (50) pages, the fewest clicks from the start page first, then by URL; the other pages are not measured (`could-not-verify`). Raise `max_pages` to ask more.
- **Warn:** A URL other than `/` has neither an `Accept: text/markdown` response nor a sibling `.md` document. `/` is covered by `geo-markdown-response`.
- **Not measured (`could-not-verify`):** The site did not answer, or answered 403, 429 or 5xx. A page that names its own version then passes; a link to another file, such as `/llms.txt`, is not a version of the page.

#### geo-pay-per-crawl
- **Warn:** The response status is 402 and none of `Pay`, `Crawler-Price`, `X-Crawler-Price`, `Payment-Required` (x402), or a `Link` header containing `payment` is set. Any other status passes.

---

<a id="legal"></a>

### Legal Compliance (1 rule)

Privacy and legal compliance signals.

| Rule ID | Name | Weight | Severity | Description |
|---------|------|-------:|----------|-------------|
| `legal-cookie-consent` | Cookie Consent | 15 | warn | Checks for cookie consent mechanism; not measured when a script of the page may add a banner the audit had no way to see |

#### legal-cookie-consent
- **Detects:** Consent platforms by name (CookieYes, OneTrust, Cookiebot, Termly, Quantcast, TrustArc, CookiePro, CookieScript, iubenda, Osano, Civic), cookie or consent banner classes, IDs and component names (not the id of a heading), consent button text and "cookie settings" links in several languages, and consent platform scripts.
- **Pass:** Cookie consent mechanism detected, or no tracking scripts present.
- **Warn:** Tracking scripts detected but no cookie consent mechanism found, in the page or in the scripts it loaded. The message names up to three of the tracking scripts, by address without the query string, and `details.trackers` lists them all. The rule does not read cookies: some analytics set none, so it does not say that any were set.
- **Not measured:** The page was not rendered and one of its scripts may add a banner. Or it was rendered, about a second after the load no banner was there, and a script it loaded names one: such a banner can come later, or only for some visitors. The message gives the name and the script; open the page to see.
- **Fix:** Check whether the named scripts set cookies. If they do, add a cookie consent banner, for example with CookieYes, OneTrust or Cookiebot.

---

## Disabling Rules

Rules are switched on and off by patterns in the `[rules]` section of `seomator.toml` (or the file passed with `--config <path>`).

| Key | Type | Default | Meaning |
|-----|------|---------|---------|
| `enable` | array of patterns | `["*"]` | Only rules that match a pattern run. Setting it replaces the default. |
| `disable` | array of patterns | `[]` | Rules that match never run. `disable` wins over `enable`. |

A pattern matches a whole rule ID. Each `*` in it matches any run of characters, so `core-*` matches every Core rule and `*` alone matches every rule.

### Disable Specific Rule
```toml
[rules]
disable = ["core-nosnippet"]
```

### Disable by Category Prefix
```toml
[rules]
disable = ["core-*", "security-*", "js-*"]
```

List every pattern in one array. A TOML table holds each key once, so a second `disable =` line is a parse error and the audit exits 2.

### Run a Subset of Categories
```toml
[rules]
enable = ["core-*", "perf-*", "links-*"]
```

Do not add `disable = ["*"]` here: it matches every rule, and `disable` wins, so nothing runs. `perf-*` also skips the five `cwv-*` rules. To run whole categories, the `-c` flag is simpler and keeps them:

```bash
seomator audit https://example.com -c core,perf,links
```

---

## Score Calculation

1. Each rule returns a score: **0** (fail), **50** (warn), or **100** (pass)
2. Category score = weighted average of rule scores within that category. Not-measured results and advisory rules are left out
3. Overall score = weighted sum of category scores (using category weights)
4. In a single-page audit, a page-level condition caps the overall score while
   it holds: `noindex` for Google or a robots.txt disallow (20), no `<title>` and
   fewer than 20 words of main content (30), fewer than 20 words (49), no
   `<title>` (69). A crawl takes the noindex and robots.txt caps of its start
   page. The result's `scoreCap` records the uncapped average and the reasons.
   Category scores are not capped. `--staging` waives the noindex and robots.txt
   caps and records them in `waivedCaps`.

### Example
- Core: 85/100 x 11% = 9.35
- Performance: 70/100 x 10% = 7.0
- Links: 90/100 x 8% = 7.2
- ...
- **Overall: Sum of all category contributions (0-100)**, then any cap from step 4

### Score Ranges
| Range | Grade | Label |
|-------|-------|-------|
| 90-100 | A | Excellent |
| 80-89 | B | Good |
| 70-79 | C | Fair |
| 50-69 | D | Needs Work |
| 0-49 | F | Poor |

---

## Resources

- **CLI:** `npm install -g @seomator/seo-audit`
- **npm:** https://www.npmjs.com/package/@seomator/seo-audit
- **Downloads and updates:** https://downloads.seomator.com/index.html
- **Web UI:** https://seomator.com/free-seo-audit-tool
- **Schema Validator:** https://search.google.com/test/rich-results
- **WCAG Guidelines:** https://www.w3.org/WAI/WCAG22/quickref/
- **Core Web Vitals:** https://web.dev/vitals/
- **llms.txt Spec:** https://llmstxt.org/

## Related

- [Quickstart](./quickstart.md): install SEOmator and run a first audit.
- [Configuration](./configuration.md): `seomator.toml` keys, including `[rules]`, and CLI options.
- [Introduction](./introduction.md): an overview of SEOmator and its features.
- [AI Agent Integration](./ai-agent-integration.md): using SEOmator with Claude Code, Cursor and other AI agents.
- [Technical Architecture](./technical-architecture.md): the audit engine's data flow and components.
- [Documentation index](./README.md): all SEOmator docs.
