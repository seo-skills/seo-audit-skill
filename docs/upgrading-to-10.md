# Upgrading to 10.0

10.0 fixes how a crawl reads a site: where it starts, which robots.txt it
obeys, which URL it requests for a link, what happens at a redirect loop,
which URLs the URL checks see, and what it learns about sitemap URLs no page
links to.
Scores move on sites that did not change, and a few CI gates change their
verdict. This page says which, why, and how to move a pipeline across without
a false alarm.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@10.0.0`
   (or `"@seomator/seo-audit": "10.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline.** Run the audit you gate on once with 10.0 and
   store it (the default; `--no-save` skips it). Compare later runs against
   that audit, not against one from 9.x.
3. **Expect one quiet comparison.** Scores from 10.0 use scoring model 7.
   `compare` reads a 9.x audit (model 6) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 10.0 against
   10.0, gates normally.

## What can change a CI gate

`fail_ci` trips only on a `fail`, or on a gated rule that could not take a
reading. These can change:

| Rule or case | 9.x | 10.0 | Gate effect |
|---|---|---|---|
| `redirect-loop` | A linked URL that redirects in a loop failed to load, and the crawl ended `completed-with-gaps` | The looping URL is scored by `redirect-loop` alone, and counted in `coverage.loops` | **Can start failing** a crawl that links to a loop |
| `crawl-sitemap-disallowed`, `crawl-canonical-to-disallowed`, `crawl-hreflang-to-disallowed`, `crawl-hreflang-disallowed-target` | Looked a target up among the crawled pages, so a target robots.txt kept the crawl from was unknown | Judge every target on the site's origin against robots.txt as Googlebot reads it, crawled or not; a target on another host is skipped | **Can start failing** on targets the crawl never fetched |
| The same four, when robots.txt could not be read | Read as allowed | Not measured, reason `could-not-verify`, naming the robots.txt URL and its status | A gate on one of them **exits 1** until robots.txt answers again |
| The same four, on `--staging` | Judged | Not applicable | Stops failing staging sites that block crawlers on purpose |
| `links-broken-internal` | A page linked as both `/b` and `/b/` was fetched once, in its sorted, slash-less form, so a broken `/b` beside a working `/b/` could pass | Each form a page linked is judged by what that exact URL answers | **Can start failing** on a broken form of a page that also has a working one |
| `redirect-type`, `redirect-broken` | A page linked only as `/about/` was requested as `/about`; a redirect to `/about/` was judged as the page's own | The form a page linked is requested, and a redirect between two forms of one page is skipped, except the start URL's own | **Can stop failing** on trailing-slash redirects the crawl itself caused |
| `crawl-sitemap-non-200` | Read only sitemap URLs the crawl had fetched as pages; the others carried no reading | Also reads the first response of sitemap URLs the crawl did not reach (up to 500 or `max_pages`), and reads each listed URL exactly as written, so a listed `/a` that redirects to the crawled `/a/` warns | **Can start failing** on a 4xx or 5xx listed only in the sitemap |
| `crawl-sitemap-non-200`, when the time limit stops the checks | - | Not measured, reason `could-not-verify`, unless a check found an error | A gate on it **exits 1** on a crawl that ran out of time; raise `--max-duration` or pass `--no-check-sitemap-urls` |
| `crawl-sitemap-non-200`, with the checks off and no listed URL crawled | Passed on nothing | Not measured, reason `not-requested`, named in `gate.skipped` | Still passes the gate |
| `crawl-sitemap-non-200`, when no listed URL is one the crawl would request (another origin, such as `http://` URLs for an `https` crawl, or an excluded or disallowed path) | Passed on nothing | Not measured, reason `not-applicable` | Still passes the gate |
| `crawl-sitemap-non-canonical` | Read only crawled pages | Also reports a checked sitemap URL whose 2xx answer names another URL as canonical in its `Link` header | **Can start failing** on such a URL |
| `crawl-noindex-in-sitemap` | Judged only whether the audited page was noindex and listed | In a crawl, also fails on every page when a sitemap URL the crawl only checked answered 2xx with `X-Robots-Tag: noindex` or `none` for every crawler or for `googlebot`; not measured, reason `could-not-verify`, when the time limit stopped the checks and nothing failed | **Can start failing** on a crawl whose sitemap lists such a URL; a gate on it **exits 1** on a crawl that ran out of time |
| `crawl-pagination-isolated`, `crawl-isolated-url` | A page reachable only through `rel="next"`/`"prev"` or hreflang was never crawled, so never judged | Same-host targets of those tags are crawled within `max_pages`, after the pages links found at the same depth; a crawled page no anchor reaches fails | **Can start failing** on series pages and locale pages that no anchor links |
| `crawl-hreflang-to-noindex`, `crawl-hreflang-reciprocity`, `i18n-hreflang-to-broken`, `i18n-hreflang-to-redirect` | Judged only targets that a link had brought into the crawl | Also judge same-host hreflang targets the crawl now fetches | **Can start failing** on a noindex, missing return tag or broken locale page no anchor links |
| A start URL that redirects in a loop, or more than 20 times | Exit 2, with a generic code such as `unknown` | Exit 2, code `redirect-loop` or `too-many-redirects`, with the cycle in the message | Same exit code; a script that matches on `code` sees the new one |
| A start URL with `user:password@` in it | Exit 2, code `unknown`, with a message that quoted the URL | Exit 2, code `credentials-in-url`, before any request, with a fixed message | Same exit code; a script that matches on `code` sees the new one |

`url-tracking-params` and `url-parameters` now also read the page's links
(below), but on those they only warn, so they cannot change a gate. The new
`url-parameter-order` is advisory.

## Why scores move

- **The crawl lands where the start URL lands.** A crawl of `example.com`
  that redirects to `www.example.com`, or of `http://` that redirects to
  `https://`, now crawls the landing origin: its links count as internal, and
  its robots.txt, `Crawl-delay` and sitemap are the ones read. Any other
  redirect (another name, another subdomain, another site) keeps the crawl on
  the start host and prints `start URL redirected to <X>; the crawl stays on
  <Y>; audit <X> instead` on stderr, in the JSON `warnings` and in MCP
  `warnings`.
- **A page is judged under the URL that served it.** Self-canonical,
  hreflang self-reference and `og:url` checks compare against the final URL
  after redirects, and relative references resolve against it and the page's
  `<base href>`. A site that serves `example.com` from `www.example.com` and
  declares the `www.` form no longer reads as wrong. The protocol, host and
  origin checks read the final URL too: an `http://` start URL that lands on
  `https://` passes `security-https`, `security-hsts`,
  `security-mixed-content`, `security-form-https`, `security-password-http`,
  `security-cookie-flags` and the certificate checks on the host that served
  it. The checks for files the whole site has (sitemap, 404 page,
  well-known files, `AGENTS.md`, Markdown at the root, the robots.txt
  license) look on the run's site, the origin its robots.txt was read from:
  the landing origin above, and never the host of a page the crawl reached
  through a redirect to another host. Whether the `http://` URL redirects at all is still
  `security-https-redirect`'s question. The `url-*` rules keep reading the
  URL that was requested.
- **One robots.txt reading per run.** The crawl, the robots and sitemap
  checks, the target checks and the score caps read the same answer, fetched
  once. A 429 is retried as the start page is, honouring `Retry-After`; a 4xx
  other than 429 means no robots.txt, which allows everything.
- **A crawl requests the form a page linked.** A link to `/about/` is
  fetched as `/about/`, with its query in the order written; only the
  fragment and the parameters `drop_query_prefixes` or `allow_query_params`
  remove are cut. Pages are still told apart by a page key, which sorts the
  parameters and drops a trailing slash, and each is audited once. When pages
  link one page in more than one form, the first form found is audited, or
  the next one when the first ends on an error and the next answers 2xx; the
  other forms are each checked once, at most `max_pages` checks a crawl. See
  [Query parameters](configuration.md#query-parameters).
- **A crawl checks sitemap URLs it did not reach.** After the pages,
  `audit --crawl` asks each sitemap URL on its origin that it did not
  request (allowed by `include`, `exclude` and robots.txt) for its first
  response: up to 500, or `max_pages` when smaller, one from each child
  sitemap in turn. `crawl-sitemap-non-200` reads their status, and
  `crawl-noindex-in-sitemap` a noindex in their `X-Robots-Tag`; the URLs are
  not scored as pages and stay orphans. `check_sitemap_urls = false` or
  `--no-check-sitemap-urls` turns this off. See
  [Sitemap URLs the crawl did not reach](configuration.md#sitemap-urls-the-crawl-did-not-reach).
- **A crawl follows hreflang and rel=next/prev targets.** Same-host
  targets of `<link rel="alternate" hreflang>` and `<link rel="next">` /
  `rel="prev"` are fetched within `max_pages`, once no page found by a link
  at their depth or above is waiting, so a home page's 30 alternates do not
  take a 10-page crawl from its navigation. Which pages fill a small
  `max_pages` can change; `exclude` keeps a locale path out. The hreflang
  target rules say how many of a page's targets were crawled
  (`targetsCrawled`), and `crawl-pagination-isolated` how many
  rel=next/prev targets the crawl found and fetched (`paginationTargets`).
  `seomator crawl` follows them too.
- **A redirect loop no longer ends the crawl.** `links-redirect-chains` names
  links into a loop on the pages that carry them.
- **The URL checks read what the site wrote.** A crawl drops tracking
  parameters and sorts the rest before it requests a URL, so the URL a page
  was fetched under had lost what `url-tracking-params` and `url-parameters`
  look for. Both now also read the page's internal links as written, and warn
  on tracking parameters, repeated parameter names or a second `?` there.

## Behaviour that changed without breaking anything

- **A redirect walk asks again with GET when HEAD fails.** A server that
  refuses HEAD no longer ends a link's redirect chain early, so
  `links-redirect-chains` can report more or longer chains on such servers.
- **New advisory rule `url-parameter-order`** names URLs the page writes with
  the same query parameters in more than one order. It is reported and never
  moves the score. The rule count is one higher.
- **The JSON schema version is 6.** New in `coverage`, each present only when
  set: `loops`, `robotsBlocked` with the first 50 URLs in
  `robotsBlockedSample` (internal links robots.txt kept the crawl from),
  `robotsTxtProblem` (`{ url, problem }`) and `finalUrls` (requested URL to
  the URL that served it). New error codes `redirect-loop` and
  `too-many-redirects`, both with the hint "Fix the redirect on the server,
  then rerun, or audit the URL the page should land on." Also new in
  `coverage`: `formChecksEligible`, the other forms pages linked an audited
  page in, and `formChecks`, how many of them were checked; and
  `sitemapEligible`, `sitemapChecked`, `sitemapCap` and `sitemapNotChecked`
  for the sitemap URLs the crawl did not reach. `run.checkSitemapUrls`
  records whether a crawl checked them; `compare` reads two crawls that
  differ in it as measured differently.
- **The coverage line speaks up at full coverage** when there is something
  to say: `Redirect loops: 1`, `Robots.txt: 3 linked URLs not crawled`,
  `Link forms: checked 23 of 31`, `Sitemap: checked 10 of 2,340 URLs the
  crawl did not reach (limit: max_pages)`, or `robots.txt returned 503:
  crawled as if absent; robots checks not measured`.
- **A few more requests per crawl.** The other linked forms of a page are
  checked with one HEAD each (GET when HEAD fails), at most `max_pages` a
  crawl, each request spaced like page requests. Sitemap URLs the crawl did not reach
  are checked the same way, at most 500 or `max_pages`. With a time limit,
  the crawl keeps part of it (never more than half) for these checks. The
  `Crawl-delay` estimate counts both, so it can be up to three times the
  page-only estimate of 9.x; the MCP server's `crawl-too-slow` refusal reads
  the same estimate and names `checkSitemapUrls: false` as a way out.
- **Those checks show progress.** While they run, `audit`'s progress bar
  reads `checking link forms: 3 of 31` or `checking sitemap URLs: 12 of
  120` (with `--verbose` and no bar, a line when each starts and ends), the
  dashboard and desktop app say the same, and MCP `audit_status` carries
  `progress.checks` with `kind` (`link-forms` or `sitemap-urls`), `checked`
  and `total`.
- **No credentials in output.** `user:password@` is removed from
  `details.pageUrl`, messages, the coverage fields, the JSON report, the
  console, MCP replies and the database. Query strings are kept. An entry URL
  that carries credentials is refused before any request, with the code
  `credentials-in-url` and a fixed message that does not repeat it.
- **`respect_robots = false` still reads robots.txt.** The crawl stops
  obeying it; the checks still report what it says.
- **The MCP crawl estimate follows the start URL.** It reads robots.txt once,
  and when the start URL lands on its `www.` or `https` form, uses that
  origin's `Crawl-delay`. A `Crawl-delay` on the start origin that already
  rules the crawl out is refused before any page is requested. The estimate
  takes at most 5 seconds: it asks robots.txt once without waiting out a
  429, and stops following a slow start URL. What it could not read, the run
  reads with its own retries.

## Rolling back

Pin `@seomator/seo-audit@9.0.0` again and compare against the 9.x baseline
you kept. Audits stored by 10.0 stay in the database; 9.0 reads them without
the new coverage notes. 9.0's dashboard and desktop app do not know the error
codes `redirect-loop`, `too-many-redirects` and `credentials-in-url`, and
show them as an unknown error.
