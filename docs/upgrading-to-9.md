# Upgrading from 8.1 to 9.0

9.0 corrects many rules, reads a crawl the way a search engine does, finishes
crawls of thousands of pages, and stores enough about each page to compare two
audits page by page. No command, flag, config key, rule or library export was
removed. Scores and some CI gates move on sites that did not change, and two
report formats have a new layout. This page lists what can surprise you, and
what to do about each.

8.1.0 is the last version npm had before this one. 8.1.1 was tagged in the
repository but never published to npm; its changes are part of 9.0.

- [Before you upgrade](#before-you-upgrade)
- [What can break a script](#what-can-break-a-script)
- [What can change a CI gate](#what-can-change-a-ci-gate)
- [Why scores move](#why-scores-move)
- [New defaults, and how to turn them off](#new-defaults-and-how-to-turn-them-off)
- [Reading the JSON report](#reading-the-json-report)
- [Reading the LLM report](#reading-the-llm-report)
- [The library](#the-library)
- [Stored audits and crawls](#stored-audits-and-crawls)
- [Behaviour that changed without breaking anything](#behaviour-that-changed-without-breaking-anything)
- [Rolling back](#rolling-back)

## Before you upgrade

1. **Check Node.js.** The minimum is still 20.18.1. On Node.js 20,
   better-sqlite3 has no ready-made build, so npm compiles it, which needs
   Python and a C++ compiler. Without them the install failed in 8.1.0; now it
   succeeds, and audits run without being stored. Node.js 22 to 26 install a
   ready-made one.
2. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@9.0.0`
   (or `"@seomator/seo-audit": "9.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
3. **Take a new baseline.** Run the audit you gate on once with 9.0 and store
   it (the default; `--no-save` skips it). Compare later runs against that
   audit, not against one from 8.x.
4. **Expect one quiet comparison.** `compare` reads an 8.x audit as measured
   differently, not as a regression, so `compare --fail-on-regression` exits 0 on
   the first pair that crosses the change, whatever moved. The next comparison,
   9.0 against 9.0, gates normally.
5. **Copy `~/.seomator` if you may go back.** 9.0 does not change old audits, but
   8.1.0 cannot show the findings of new ones: see [Rolling back](#rolling-back).

The **scoring model** is a number stored with each audit, so that `compare` can
tell a change in the rules from a change on the site. It is not the package
version: 8.x used model 5, and 9.0 uses model 11. The numbers between them were
used during development only and were never on npm.

## What can break a script

| Change | What you see | What to do |
|---|---|---|
| The JSON report counts passes instead of listing them | No `"status": "pass"` in `categoryResults[].results` | Read `categoryResults[].rules`, or pass `--include-passed`. See [Reading the JSON report](#reading-the-json-report) |
| The LLM report puts each element on its own line | A pattern that cuts issues out of one long line finds nothing | Pass `--compact`, or read it as XML |
| New audits write no rows to the `audit_results` table | Your own SQL on `audits.db` finds nothing for new audits | Read `audit_rules` for counts and `audit_findings` for what did not pass |
| `seomator crawl` writes `.seomator/crawls/<id>.jsonl` | No new `.json` file | Read it line by line: a header, one line per page, a closing line. `analyze` and `db migrate` read both formats |
| `audit --crawl` or `crawl` on a start page that answers 4xx or 5xx, an empty body, or something that is not HTML | Exit 2 (code `http-error` for a status, `non-html` for an empty body, a file, API or feed), with no score, no report and nothing stored. It scored the error page and could pass a gate. There is no option to score it anyway | Fix the URL, or the site |
| Audits of a host with a port, such as `localhost:3000` | `domain` in `report --list`, the API and MCP is `localhost:3000`, where it was `localhost` | Match on the host with its port. `compare localhost` still works while all its audits are of one port. Audits 8.x stored are renamed too: see [Stored audits and crawls](#stored-audits-and-crawls) |
| A stored audit that was cut short before its first page | `overallScore` is `null` and `noPages` is `true` in the API and in `report <id> --format json`. A comparison with one has `scoreDelta: null` and an empty `categoryDeltas`; the screens and the terminal say "No pages were audited" | Handle `null`. An audit with at least one page always has a number |
| `compare --rule` with a rule that does not exist | Exit 2 naming the nearest one. It printed nothing and exited 0 | Correct the id |
| `seomator config <key> <value>` with a value no audit would accept | Exit 2, nothing written. It was saved, and every later audit exited 2 | Correct the value |
| A start URL that redirects in a loop, or more than 20 times | Exit 2 as before, now with code `redirect-loop` or `too-many-redirects` and the cycle in the message | Nothing, unless you match on `code` |
| A start URL with `user:password@` in it | Exit 2 before any request, now with code `credentials-in-url` and a fixed message | Nothing, unless you match on `code` |
| `report`, `compare` and the other history commands without a working SQLite module | Exit 2 with code `database-module` and the reinstall command, where a stack trace ended with exit 1 | Run the command it prints. `self doctor` checks the module too |
| A `seomator.toml` that is not valid TOML | Exit 2 with code `config-syntax` and the line and column. `crawl` and `config` exited 1 with a stack trace, `audit` had code `unknown` | Nothing, unless you match on `code` or on exit 1 |
| `seomator config <key> <value>` with a key that does not exist | Exit 2, nothing written, the nearest key named. It wrote the key and exited 0 | Correct the key |
| `seomator config <key> <value>` when the settings file is not valid JSON | Exit 2 with code `config-syntax`, nothing written. It replaced the file and exited 0 | Fix the file, or pass `--force`: the damaged one is kept as `settings.json.bak` |
| A key in `seomator.toml` that does not exist | The run goes on as before, with a warning on stderr and in the JSON's `warnings` | Correct or remove the key |
| A file or data directory that cannot be read or written | Exit 2 with code `write-failed` or `storage`, where `config`, `init`, `db html` and `report` ended with a stack trace and exit 1 | Nothing, unless you match on exit 1 |
| `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` are followed | An audit on a machine that sets them goes through the proxy; it connected directly before | Name hosts the proxy does not serve, such as intranet sites, in `NO_PROXY`. `NO_PROXY='*'` connects directly, as 8.1 did. See [Proxy](./configuration.md#proxy) |
| `[ci] min_coverage` in a config that `analyze` reads | `analyze` exits 1 when the crawl measured fewer of its pages; it did not read the key before | Lower it, or crawl again |
| `db migrate` with a file it cannot import | Exit 2, with the other files imported. It exited 0 | Correct or move the file it names |
| `crawl` stopped with Ctrl-C or `SIGTERM` | Exit 130, and `.seomator/crawls/<id>.resume.db` with the pages it had, for `crawl <url> --resume` | Nothing. The next crawl deletes one that is a week old |
| A not-measured reason `not-requested` | A script that lists every reason meets a new one | Treat it like `not-applicable`: there was nothing to find in this run |

## What can change a CI gate

`fail_ci` trips on a `fail`, or on a gated rule that could not take a reading. A
rule that is not measured because there is nothing to judge (`not-applicable`) or
because the run did not ask for it (`not-requested`) satisfies the gate; the
second kind is listed in `gate.skipped` and on stderr. An advisory rule still
trips a `fail_ci` gate when it fails, though it moves no score.

A `fail_under` gate can move either way; on most sites the score rises. If you
raised the threshold to sit just under your 8.x score, look at the new score
first.

A gate, a `rule_options` entry or a `disable` on a rule below needs a look. The
[changelog](../CHANGELOG.md) describes every corrected rule.

### On every run

| Rule | 8.1 | 9.0 | Gate effect |
|---|---|---|---|
| `security-ssl-expiry` | Judged the HSTS header; warned when it was missing or its `max-age` was under a year | Judges the certificate: expired, not yet valid, untrusted or under 2 days left fails, under 14 days warns (less for short-lived certificates; `warn_days` and `fail_days` change them) | **Can start failing** on a certificate about to expire. A page with a good certificate and no HSTS header no longer warns here; `security-hsts` still fails it. A certificate that cannot be read is not measured, which exits 1 under `fail_ci`. **Stops failing** on a page served over HTTP, which only `security-https` fails now: gate that |
| `security-ssl-protocol` | Judged the HSTS header; failed when it was missing, warned without `includeSubDomains` and `preload` | Judges the negotiated TLS version: below 1.2 fails. Not measured on an HTTP page. The advice on the two directives moved to `security-hsts-directives`, which is not scored | Stops failing on a missing HSTS header or an HTTP page: gate `security-hsts` or `security-https` instead |
| `security-hsts` | Warned on a page served over HTTP | Not measured there (`not-applicable`); HTTPS pages as before | None |
| `security-x-frame-options` | Scored; passed any CSP that mentioned `frame-ancestors` | Advisory; `frame-ancestors *`, a wildcard host such as `https://*`, or a bare scheme fails, even next to `X-Frame-Options`; a restrictive `frame-ancestors` passes whatever `X-Frame-Options` says | **Can start failing** on a page that allows any site to frame it |
| `security-x-content-type-options` | Scored; failed without `nosniff` | Advisory, same verdict | None: a gate still trips without `nosniff` |
| `security-external-links` | Scored warning | Advisory warning | None |
| `core-title-length` | Failed a missing or empty title; warned outside 30-60 characters | Advisory. Warns on a title of two words or fewer; not measured when the title is missing | Stops failing on a missing title: gate `core-title-present`, which fails it |
| `core-description-length` | Warned outside 120-160 characters and on a missing description | Advisory. Warns over 160 characters, or under a `min_length` you set; not measured when missing | None: it warns at most |
| `core-canonical-external` | Always passed | Fails on a canonical to `localhost`, a private address or a reserved name; warns on a hosting platform's own address; not measured without a canonical | **Can start failing** |
| `core-canonical-conflicting` | Failed a relative HTML canonical against an absolute Link header for the same URL | Resolves both against the page first | Stops failing that pair |
| `core-canonical-outside-head` | Failed a canonical written in `<head>` after an element that closes it | Fails only a canonical written in `<body>`; the other is `htmlval-invalid-head`'s | Stops failing for a head break alone |
| `content-meta-in-body` | Failed tags moved by a head break, a canonical in `<body>`, and `og:*`/`twitter:*` tags in `<body>` | Fails a description or other `<meta>` and an icon link written in `<body>`, other than share, RDFa and robots tags. Warns when all of them repeat what `<head>` already has. A `<title>` there is `htmlval-title-outside-head`'s | Stops failing for those; a description only `<body>` has still fails |
| `htmlval-invalid-head` | Warned on a short list of body elements | Allows only the eight head elements; fails when a canonical or hreflang tag comes after the break (a robots meta tag there only warns: Google reads robots meta tags in `<body>` too) | **Can start failing** |
| `htmlval-size-limit` | Warned from 250 KB and failed from 500 KB | Warns from 1.5 MB, fails from 2 MB | Trips on fewer pages |
| `social-og-title`, `social-twitter-card` | A tag anywhere in the document counted | Only a tag written in `<head>`, or between `</head>` and `<body>`, counts. One written after something closed the head early still counts, with a note | **Can start failing**: a tag written in `<body>` is now missing |
| `social-og-description` | Failed when missing | The same reading of `<head>`; warns when missing on a page with Open Graph tags, not measured on a page without | Stops failing on a missing description |
| `social-og-image`, `social-og-url` | Failed when missing | The same reading of `<head>`; not measured on a page with no Open Graph tags, fail as before on a page with some | Stops failing on pages with no Open Graph tags. **Can start failing** on a tag written in `<body>` beside others in `<head>` |
| `social-og-url-canonical` | Failed a relative canonical, or a canonical with no `og:url`; warned on `og:url` alone or neither; read `og:url` anywhere in the document | Resolves the canonical against the page first. Not measured unless both are present; a mismatch fails | Stops failing relative canonicals and pages without `og:url` |
| `perf-page-weight` | 100 KB warns and 300 KB fails, on the uncompressed HTML | The same limits on the compressed size. The uncompressed size is still reported, and `htmlval-size-limit` judges it | Trips on fewer pages |
| `perf-response-time` | Warned over 500 ms, failed over 1000 ms | Warns over 800 ms, fails over 1800 ms (web.dev). Not measured on a render run that measured TTFB | Trips only past 1800 ms. On render runs it passes; gate `cwv-ttfb` there |
| `perf-css-file-size` | Failed on more than 6 stylesheets or over 100 KB of inline CSS | Counts external stylesheets only; named "External Stylesheet Count" | Inline CSS no longer trips it. The new advisory `perf-inline-css-size` fails over 100 KB, and a gate on it trips there |
| `perf-js-file-size` | Scored; failed over 150 KB of inline JavaScript | Advisory, same bands | A gate still trips over 150 KB |
| `perf-http2` | Read the `alt-svc` header on every run: passed with it, warned without it | Not measured without `--render`, reason `not-requested` | Still exits 0, and now lists the rule in `gate.skipped` and on stderr: `fail_ci rule perf-http2 not evaluated: this run did not render; add --render`. A render that was asked for and failed exits 1 |
| `perf-lcp-hints`, `mobile-font-size`, `mobile-horizontal-scroll`, `a11y-touch-targets`, without the render that measures them | Guessed from the source, and passed when they found nothing | Judge what the HTML and CSS prove, and are otherwise not measured, reason `needs-render` | **A gate on one of them exits 1 on most pages**: see [below](#gates-that-now-need-a-render) |
| `perf-dom-size`, without a render | Passed a page whose HTML is a shell scripts fill | Not measured there, reason `needs-render`, unless the shell itself is over a limit | A gate on it **can exit 1** on such a page: gate it on render runs |
| `perf-lazy-above-fold`, without a render | Failed a lazy first image | Fails a lazy image right after the H1, or a tall one across the top; not measured when only a render could tell | A gate on it **can exit 1** on a page it could not judge: gate it on render runs |
| `images-broken`, `images-size`, `images-responsive` | The first 20 images; only 404 and 410 were broken | Every image, up to 200 a page. A 400, a 5xx and a domain that does not resolve are broken. A page with images left unchecked is not measured, and neither is `images-size` when no server states a file size | **Can start failing** on an image after the 20th. A gate on them **exits 1** on a crawl whose time budget for images ran out: raise `max_seconds` ([below](#image-checks)) |
| The image rules, on a page whose images load lazily | Left out images with a placeholder in `src`; a page with no others passed | Read the real file from `data-src`, `data-srcset`, `<picture>` or `<noscript>` | **Can start failing**: `images-alt-present`, `images-broken` |
| `images-broken`, `images-size`, on an image with a `srcset` or a `<picture>` | Read `src` only | Read the file common screens load too. `images-size` is not measured when the server states no size for it | **Can start failing** on such a file that is gone, while `src` loads |
| `images-filename-quality`, `images-alt-quality` | Missed `image_540.webp`, bare hashes, names behind `/_next/image`, "Görsel 1"; judged file names on other domains | Warn on them; file names on other domains are not judged, and a page with no other image is not measured, reason `not-applicable` | None: they warn, and a gate still passes on `not-applicable` |
| `images-dimensions`, `images-lazy-loading` | Warned on images the page's CSS sizes, on images marked `eager` or high priority, and on images of the first screen past the third | Leave them out | None: they warn |
| `images-background-seo` | Read `background-image` in a `style` attribute | Reads the `background` shorthand too; counts each file once; leaves out the anchor marks of an editor | **Can start failing** |
| `images-picture-element` | Failed a `<picture>` without `<source>` | Passes it: it is valid HTML. One without `<img>` still fails | Stops failing there |
| `images-modern-format`, on images HubSpot serves (`/hs-fs/hubfs/`) | Warned by the name of the uploaded file | Not measured when nothing else on the page is old, reason `could-not-verify` | A gate on it **exits 1** on such a page |
| `content-mime-type` | Accepted any charset name | Warns on one no browser knows | None: it warns |
| `htmlval-missing-charset` | Failed a page whose only sign of its encoding is a byte order mark | Warns | Stops failing there |
| `links-onclick` | Failed an `<a>` whose onclick navigates, whatever its href | An `<a>` with an href a crawler can follow passes | Trips on fewer pages |
| `links-local-file` | Failed any `href` or `src` starting with `/home/` or `/Users/` | Fails `file:` URLs, Windows drive paths and Windows network paths only | Stops failing sites with such routes |
| `links-localhost` | Failed "localhost" or "127.0.0.1" anywhere in a URL | Matches the host, and a development port only on a private host or the site's own domain | Stops failing on words in a path, and on another company's port 8080 |
| `security-https`, `security-https-redirect`, `links-localhost`, `security-password-http`, `core-canonical-http-mismatch`, `crawl-sitemap-domain` in an audit of `localhost` or 127.x | Judged the development server as the live site | Not measured, reason `not-applicable`; a link to another port of this computer still fails | Stops failing; audit the live or staging address to gate on them |
| `links-external-valid` | Passed when some external links were past the budget and never asked | Not measured then, reason `could-not-verify`, unless one is broken, which warns as before. A site that refuses the check still does not change the status | A gate on it **exits 1** on a page with links past the budget |
| `perf-source-maps` | Passed without reading the script files | Reads the site's own files with `--render`; without it, not measured, reason `needs-render`, on a page that has any | A gate on it **exits 1** without `--render` on most pages |
| `technical-url-structure` | Failed a path with an uppercase letter | Leaves it to `url-uppercase`, which warns | Stops failing on uppercase paths |
| `security-csp-xss` | Failed `https:` or a wildcard beside `'strict-dynamic'`; ignored a list of hosts | Passes the first, which browsers ignore; warns on a list of hosts without `'strict-dynamic'` | Stops failing strict policies |
| `schema-article`, `schema-faq`, `schema-local-business`, `schema-organization`, `schema-product`, `schema-review`, `schema-video`, `schema-website-search`, `schema-rating-scope`, `eeat-geo-meta` | Read JSON-LD only | Read microdata and RDFa too, when the JSON-LD has none of the type | **Can start failing** on incomplete microdata or RDFa; `schema-website-search` stops warning on a homepage marked up in either |
| `a11y-table-headers` | Warned on every table with merged cells and no `headers` | Accepts one whose headers all have a `scope`, unless column headers start again below the data | None: that case warns |
| `links-excessive` | Warned above 100 links, failed above 300 | Warns above 1,000, fails above 3,000 | Trips on fewer pages |
| `a11y-aria-valid` | Failed every `doc-*` and `graphics-*` role | Accepts the DPUB-ARIA and Graphics ARIA roles; `doc-biblioentry` and `doc-endnote` still fail as deprecated | Stops failing publishing markup and SVG icons |
| `schema-required-fields` | Top-level and `@graph` nodes | Also a top-level array, and nested nodes that describe their thing | **Can start failing** on a nested node without its required fields |
| `schema-required-fields`, on an app | Asked SoftwareApplication and WebApplication for `name` and `offers` | Asks for one of `aggregateRating` or `review` too, as Google does, and checks MobileApplication as well | **Can start failing** on a MobileApplication without `name` or `offers`. Only the rating or review missing warns, which can lower a score. Add one only if it is real and shown on the page |
| `technical-sitemap-valid`, `technical-sitemap-exists` | Read `/sitemap.xml` first, and robots.txt when that gave nothing | Read the sitemaps robots.txt names first, and `/sitemap.xml` when it names none or none is there | **Stops failing** on an ordinary page at `/sitemap.xml` of a site that names another sitemap; **can start failing** when the named one is broken and `/sitemap.xml` was fine. When robots.txt answers 429, 5xx or nothing, a missing sitemap, or a `/sitemap.xml` that is none, is not measured instead of failing, which still exits 1 under `fail_ci` |
| `crawl-sitemap-domain`, on an https site whose sitemap lists `http://` addresses | Passed | Warns, once for the site | None at `fail_ci`; it can lower a score |
| `redirect-broken` | Failed every 404 or 5xx page, redirected or not | Fails only a chain with at least one redirect that ends in 4xx or 5xx | Stops failing on error pages reached directly |
| `redirect-meta-refresh` | Failed an instant redirect (delay 0); warned on a delayed one | Warns on an instant redirect; fails a delayed redirect or a reload, up to 20 hours (72,000 s); matches `http-equiv` in any case | Stops failing on instant redirects; **can start failing** on delayed redirects, reloading refreshes, and `Refresh` written with a capital |
| `redirect-http-refresh` | Failed every `Refresh` header | Judged as `redirect-meta-refresh` is | Stops failing on instant redirects and on refreshes due after more than 20 hours |
| `technical-www-redirect` on a page without a canonical, when `www.` and the bare name redirect to one host | Failed: both names answered 200 once redirects were followed | Passes | Stops failing |
| `geo-noai-signals`, `eeat-ymyl-detection`, `eeat-trust-signals`, `redirect-resource`, `i18n-hreflang-x-default` | Scored, and could never warn or fail | Advisory | None |
| `core-canonical-header`, `core-canonical-loop`, `url-http-https-duplicate`, `content-heading-hierarchy`, `content-text-html-ratio`, `content-title-same-as-h1`, `schema-entity-id` | Scored | Advisory | None at the gate |
| `links-anchor-text`, `a11y-link-text`, `schema-type`, `content-mime-type`, `social-og-url-canonical`, `a11y-landmark-regions`, `links-https-downgrade`, `links-external-valid`, `content-heading-unique` | Charged a defect another rule had charged | Not measured, "counted under" the rule that scores it | Gate the rule that scores it. Turning that rule off leaves the defect unscored |

Two fixes cover most new failures. The share-tag rules fail when a tag is written
in `<body>`: move it into `<head>`; `social-tags-in-body` names each one and its
line. `htmlval-invalid-head` fails when something in `<head>` that only belongs in
`<body>` (an `<img>`, an `<iframe>`, a `<div>`, stray text) closes the head early
before a canonical or hreflang tag. Every tag after it is read as body, by
browsers and by search engines. Move it below `</head>`, or move the tags above
it. The rule names the element and its line.

#### Gates that now need a render

`perf-lcp-hints`, `mobile-font-size`, `mobile-horizontal-scroll` and
`a11y-touch-targets` used to pass when the source showed no problem. They now say
that only a browser can tell, and a `fail_ci` gate on a rule that could not look
exits 1, on a site that did not change:

```
Exit 1: fail_ci rule mobile-font-size was not measured (...); fix what stopped it or drop fail_ci; a gate that was not measured fails unless [ci] unmeasured = "ignore"
```

To keep the build passing as it did in 8.1, set `unmeasured = "ignore"` under
`[ci]`. The gate then applies only on runs that can measure the rule, and the
others name it on stderr and in `gate.skipped`. It covers every gated rule that
took no reading, whatever stopped it. To keep the gate strict:

- `perf-lcp-hints` and `a11y-touch-targets` are measured with `--render`, also in a
  crawl.
- `mobile-font-size` and `mobile-horizontal-scroll` are measured with `--render
  --mobile` on a single page, and in a crawl with `--render --phone-layout`
  (`phone_layout = true` under `[crawler]`). Without it a crawl can only fail them on
  what the HTML proves, and a gate on them exits 1.

These rules changed what they warn on, which cannot trip a `fail_ci` gate but can
move a score: `content-thin-vs-site` holds a page to its own section when that
median is lower, and passes index, contact, demo, sign-in and legal pages;
`content-placeholder-text`, `content-keyword-stuffing` and `eeat-editorial-policy`
give fewer false alarms; `links-inbound-anchor-text` reads a linked image's `alt`
as its anchor and calls an anchor one page gives to three or more addresses
generic; `a11y-aria-labels` warns on a link holding only an invisible character;
`url-tracking-params` and `url-parameters` also read the page's links as written;
`perf-font-loading` leaves out `preconnect` links; `eeat-privacy-policy` and
`eeat-terms-of-service` no longer take an article about privacy or terms for the
policy; `eeat-author-byline` and `eeat-editorial-policy` know more ways to write
one; `a11y-skip-link` knows a full address, and `a11y-identical-links-purpose` keeps
`<title>` apart from "title"; `url-stop-words` reads an acronym as one word.

### In a crawl

`audit --crawl`, the dashboard's and the desktop app's site audits, MCP
`audit_url` with `crawl`, and `analyze`.

**Scores and gates can move on a site whose sitemap lists pages nothing links to.**
A crawl now audits those pages with the slots left of `max_pages`, so every rule
judges them, and `links-orphan-pages` fails on each. On a local site of 10 linked
pages, 5 sound sitemap-only pages left the score at 90 (links 88 to 86), and 5
without a title, description or H1 took it from 90 to 87 (core 99 to 81).
`--no-crawl-sitemap-urls` leaves them out; see [the
section](#a-crawl-reads-the-sitemap-urls-no-link-led-to) below.

| Rule or case | 8.1 | 9.0 | Gate effect |
|---|---|---|---|
| Every rule but `technical-4xx-non-404`, `technical-server-error`, `technical-timeout`, `redirect-broken`, `redirect-loop`, `redirect-type` and `geo-pay-per-crawl`, on a page that answered 4xx or 5xx | Judged the error page as content | Does not run on it; `coverage.errorPages` counts such pages | Stops failing on the content of error pages |
| Every rule but `redirect-broken`, `redirect-loop` and `redirect-type`, on a URL that redirects to a page the crawl also has under its own address | Judged the page again, so its findings and passes counted twice | Does not run on it; `coverage.redirectedPages` names such URLs. A page with no address of its own in the crawl is judged on one URL that leads to it | Same verdict from the page itself. A rule that reads the address, such as `url-uppercase`, **stops failing** when only a URL that redirects failed it |
| `redirect-loop` | A linked URL that redirects in a loop failed to load, and the crawl ended `completed-with-gaps` | The looping URL is scored by `redirect-loop` alone, and counted in `coverage.loops` | **Can start failing** a crawl that links to a loop |
| `crawl-sitemap-disallowed`, `crawl-canonical-to-disallowed`, `crawl-hreflang-to-disallowed`, `crawl-hreflang-disallowed-target` | Looked a target up among the crawled pages, so a target robots.txt kept the crawl from was unknown | Judge every target on the site's origin against robots.txt as Googlebot reads it, crawled or not; a target on another host is skipped | **Can start failing** on targets the crawl never fetched |
| The same four, when robots.txt could not be read | Read as allowed | Not measured, reason `could-not-verify`, naming the robots.txt URL and its status | A gate on one of them **exits 1** until robots.txt answers again |
| The same four, on `--staging` | Judged | Not applicable | Stops failing staging sites that block crawlers on purpose |
| `links-broken-internal` | A page linked as both `/b` and `/b/` was fetched once, in its sorted, slash-less form, so a broken `/b` beside a working `/b/` could pass | Each form a page linked is judged by what that exact URL answers | **Can start failing** on a broken form of a page that also has a working one |
| `links-broken-internal`, on a site whose URLs redirect to its `www.` form or bare name | Links written with that name were external: `links-external-valid` read them, from the link cache for up to a week | They are internal, and asked in every run | **Can start failing** on a broken one |
| `links-broken-internal`, on a page with a link that answered 401, 403 or another 4xx than 404 and 410 | Passed, and called every link accessible | Not measured, reason `could-not-verify`, when no link is broken; the message says how many could not be verified | A gate on it **exits 1** on a site that refuses the check, or has links to pages behind a login |
| Links to another port of the crawl's host, such as from `localhost:3000` to `localhost:4000` | Counted as internal, and crawled | External, unless `--hosts` or `--include-subdomains` covers the host | `links-broken-internal` stops failing on them; `links-external-valid` reads them, and warns at most |
| `redirect-type`, `redirect-broken` | A page linked only as `/about/` was requested as `/about`; a redirect to `/about/` was judged as the page's own | The form a page linked is requested, and a redirect between two forms of one page is skipped, except the start URL's own | Stops failing on trailing-slash redirects the crawl itself caused |
| `crawl-sitemap-non-200` | Read only sitemap URLs the crawl had fetched as pages; the others carried no reading | Also reads the first response of sitemap URLs the crawl did not reach (up to 500 or `max_pages`), and reads each listed URL exactly as written, so a listed `/a` that redirects to the crawled `/a/` warns | **Can start failing** on a 4xx or 5xx listed only in the sitemap |
| `crawl-sitemap-non-200`, when the time limit stops the checks | - | Not measured, reason `could-not-verify`, unless a check found an error | A gate on it **exits 1** on a crawl that ran out of time; raise `--max-duration` or pass `--no-check-sitemap-urls` |
| `crawl-sitemap-non-200`, with the checks off and no listed URL crawled | Passed on nothing | Not measured, reason `not-requested`, named in `gate.skipped` | Still passes the gate |
| `crawl-sitemap-non-200`, when no listed URL is one the crawl would request (another host, or an excluded or disallowed path) | Passed on nothing | Not measured, reason `not-applicable` | Still passes the gate |
| `crawl-sitemap-non-canonical` | Read only crawled pages | Also reports a checked sitemap URL whose 2xx answer names another URL as canonical in its `Link` header | **Can start failing** on such a URL |
| `crawl-sitemap-non-canonical`, on a listed URL that redirects | Listed as canonicalised | Counted in `redirectedCount`; `crawl-sitemap-non-200` reports it | Stops failing on redirects. `crawl-sitemap-non-200` only warns on them |
| `crawl-sitemap-non-canonical`, on a page whose canonical names an address the crawl did not fetch | Listed as canonicalised, whatever that address answers | Passes when the address redirects back to the page, as `crawl-canonical-redirect` found | Stops failing on such a page. `crawl-canonical-redirect` reports the canonical |
| `crawl-sitemap-non-200`, on a listed URL the crawl neither fetched nor checked | Left out | Reads what a link check of the same run learned about it | **Can start failing** on a broken URL that a page links to |
| `crawl-canonical-loop`, `crawl-canonical-chain`, on a canonical that redirects | Took a canonical that redirects back to its page for a loop | A URL stands for the page it redirects to; `crawl-canonical-redirect` reports the redirect | `crawl-canonical-loop` **stops failing** on redirects |
| `crawl-pagination-canonical` | Took every URL that ends in a number for a page of a series | A bare number counts only when the page's canonical or rel=prev/next tags confirm it | **Stops failing** on products and archives such as `/product/6`; **can start failing** on `?page=N` of a list whose path ends in a number, which warned |
| `crawl-noindex-in-sitemap` | Judged only whether the audited page was noindex and listed | Also fails on every page when a sitemap URL the crawl only checked answered 2xx with `X-Robots-Tag: noindex` or `none` for every crawler or for `googlebot`; not measured, reason `could-not-verify`, when the time limit stopped the checks and nothing failed | **Can start failing** on a crawl whose sitemap lists such a URL; a gate on it **exits 1** on a crawl that ran out of time |
| `crawl-pagination-isolated`, `crawl-isolated-url` | A page reachable only through `rel="next"`/`"prev"` or hreflang was never crawled, so never judged | Same-host targets of those tags are crawled within `max_pages`, after the pages links found at the same depth; a crawled page no anchor reaches fails | **Can start failing** on series pages and locale pages that no anchor links |
| `crawl-hreflang-to-noindex`, `crawl-hreflang-reciprocity`, `i18n-hreflang-to-broken`, `i18n-hreflang-to-redirect` | Judged only targets that a link had brought into the crawl | Also judge same-host hreflang targets the crawl now fetches | **Can start failing** on a noindex, missing return tag or broken locale page no anchor links |
| `crawl-canonical-redirect` | Failed a canonical on a server that refuses HEAD; warned on a page with no canonical | Asks again with GET; a page with no canonical is not measured (`not-applicable`) | Stops failing HEAD-refusing servers |
| `content-duplicate-description` (its missing-description failure applied to single pages too) | Failed a missing description; also warned on a unique one under 50 characters | Judges uniqueness only; not measured on a page without a description | It warns at most now: gate `core-description-present` for a missing one |
| `crawl-blocked-images` | Read robots.txt as SEOmator | Reads it as `Googlebot-Image`: its group, else Googlebot's, else `*` | **Can start failing** where only Google's image crawler is kept out; stops failing where only SEOmator is |
| `crawl-canonical-form-drift` | Compared the trailing slash of all canonicals on the site | Compares it between the two forms of one address, and reports `www.` against the bare name on the page that differs; scheme as before | None: it warns at most |
| `crawl-blocked-images`, `crawl-sitemap-disallowed`, when robots.txt answers 404 | Not measured, so a gate exited 1 | Measured: no robots.txt allows everything | Stops tripping on a site without a robots.txt |
| A linked URL that redirects to another host (the host's `www.` form or bare name is the same site) | Scored as the site's page, with the other site's content | Recorded as a redirect in `coverage.offHost`; not scored, not read for links, and left out of `pages`, `attempted` and `measured`, though it still used one of the crawl's `max_pages` | A rule that failed only on such a page stops tripping. Cross-page rules (duplicates, hreflang and canonical targets) no longer compare that page, and read the URL as the redirect it is |
| `core-title-unique`, `content-duplicate-exact`, `content-duplicate-near`, `content-duplicate-description`, `content-duplicate-h1`, `social-duplicate-og`, on a URL that only redirects | Compared as a page: it and the page it leads to were reported as duplicates of each other | Not compared, reason `not-compared`; the page it leads to is compared once. Two different pages with the same text are still flagged | The two content checks **stop failing** on redirects; the others warn at most. A page whose canonical names a URL that redirects back to it is compared now, so they **can start failing** on it when another page repeats it |
| `content-title-pattern`, `content-thin-vs-site`, on a site with redirects | A page counted once for every URL that led to it | Counts once; the URL that redirects is not judged | None: they warn at most. A median can move, and a page near half of it with it |
| `links-orphan-pages`, `links-weak-inbound`, on a site with redirects | A link to a URL that redirects did not count for the page; a linking page read under two URLs counted twice | Such a link counts, and a page counts once | `links-orphan-pages` **stops failing** a page linked through a redirect, and **can start failing** one linked only from its own old URL |
| `links-orphan-pages`, on a page linked only under another form of its address (`/form?ref=menu`) whose canonical names it | Failed | Counts those links, as `throughCanonicals`. Links to a different page that names it as canonical do not count | **Stops failing** on such a page |
| `a11y-landmark-regions`, on a page whose `<header>` or `<footer>` is inside `<main>`, `<article>`, `<aside>`, `<nav>` or `<section>` | Took it for the page's own and passed | Says the page has none, and where the element is | None: it warns at most |
| `i18n-hreflang`, on a page such as `/de/docs/a` that links to `/docs/a` and declares no hreflang, in a crawl | Passed | Warns when both were crawled and the prefix is shown to be a language | None: it only warns there |
| `links-weak-inbound`, `links-chrome-inbound`, `links-inbound-low-quality`, on a page whose canonical names another page | Asked for links to it | Not measured, reason `not-applicable` | None: they warn at most |
| `links-nofollow-internal`, on a mail address Cloudflare hid | Counted it as a nofollowed internal link | Leaves it out | None: it warns at most |
| `links-chrome-inbound`, the four `links-inbound-*` rules, on a site with redirects | Counted a link again for every URL that redirects to the linking page | Count it once, so their numbers are lower; so are those of `crawl-isolated-url` and `crawl-pagination-isolated`, whose verdicts stay | None: the five warn at most |
| `links-orphan-pages`, `links-weak-inbound`, `links-chrome-inbound`, `links-depth`, the four `links-inbound-*` rules, `crawl-isolated-url`, `crawl-pagination-isolated`, `content-title-pattern`, `content-thin-vs-site`, on a URL that answers 4xx or 5xx | Judged like a page: a 404 was told to get more links, or a longer text | Do not run on it, as in the first row. `links-broken-internal` names the links that lead there. Error pages are also left out of the site's title pattern and median length | `links-orphan-pages`, `links-depth`, `crawl-isolated-url` and `crawl-pagination-isolated` **stop failing** on error pages. `content-thin-vs-site` can warn on a page that short error pages made look usual |
| `crawl-sitemap-orphan-urls`, on a sitemap URL the crawl fetched and got an error from | Listed as a page to link to | Counted in `unlinkedErrorUrls` and left out of the list; `crawl-sitemap-non-200` reports it | None: it warns at most |
| `crawl-indexable-not-in-sitemap`, `crawl-sitemap-orphan-urls`, `crawl-sitemap-non-canonical`, `crawl-noindex-in-sitemap`, on an https site whose sitemap lists `http://` addresses | Read every listed page as missing from the sitemap, and the whole sitemap as not linked; the last two could not match a page | Read `http://` and `https://` of one host as one address | The first two warn less. `crawl-sitemap-non-canonical` and `crawl-noindex-in-sitemap` **can start failing** on a listed page that names another canonical or is noindex |
| `crawl-indexable-not-in-sitemap`, `crawl-hreflang-incoming-conflict`, `i18n-hreflang-incoming-invalid`, on a site with redirects | Asked for old URLs in the sitemap; read a page's own hreflang, met again through a redirect, as another page's | The page is asked for once; its own annotations stay its own | The two hreflang rules **stop failing** on a page's own annotations; the sitemap one warns at most |
| `security-https-redirect`, `technical-www-redirect` | Each page asked at its own path, so a missing page read its own 404 | The site asked once, at the start URL; every page reads that answer. They do not run on error pages | A 404 page no longer warns |
| `geo-markdown-page` in a crawl of more than 50 pages | Every page asked | The 50 pages nearest the start page asked; the rest are not measured. `max_pages` under `[rule_options."geo-markdown-page"]` raises it | A `fail_ci` gate on it cannot read the unasked pages |
| A crawl near the heap limit | Died with no report | Stops starting pages and scores what it fetched; `completionState` is `completed-with-gaps` | `min_coverage` (`--min-coverage`) can trip where the run used to crash |
| A linked URL that answers with a file (JSON, a feed, plain text, an image without an extension) | Scored as a page: it failed for a missing title, H1, doctype and viewport | Recorded in `coverage.notHtml` and in the page list as a file, with its status, type and size; not scored, not read for links, and left out of `pages`, `attempted` and `measured`, though it still used one of the crawl's `max_pages`. HTML sent with a wrong `Content-Type` is still scored, and still fails `technical-bad-content-type` | A rule that failed only on such a file stops tripping |

The start URL is not affected by the off-host row: one that moves to its `www.`
form or to `https` moves the crawl, and one that redirects to another site is
audited, with a warning.

### On runs with `--render`

| Rule | 8.1 | 9.0 | Gate effect |
|---|---|---|---|
| `perf-lcp-hints` | Guessed the LCP image from hero markup or the first image | Judges the LCP element the browser reported; the HTML only answers whether its resource is in the markup or preloaded | **Can start failing** on a lazy LCP image a script inserted or the guess missed; stops failing where the guessed image was not the LCP |
| `perf-lazy-above-fold` | Failed a lazy first image | Fails a lazy LCP element wherever it sits; a lazy first image that is not the LCP warns, and one drawn at 100px or less is not measured | Either way |
| 16 accessibility rules (`a11y-heading-order`, `a11y-iframe-title`, `a11y-aria-valid` and others; see [the rules page](./SEO-AUDIT-RULES.md#accessibility-rules-that-take-axes-verdict)) | Judged the HTML source | Score axe-core's verdict when it ran in the render: a serious or critical violation fails, any other warns | **Can start failing** where axe found a serious problem the HTML check missed; stops where only the HTML check flagged one |
| `mobile-font-size`, `mobile-horizontal-scroll`, `a11y-touch-targets`, with `--mobile` on one page | Read the source (touch targets: axe's `target-size`) | Measure the page as a phone displays it | Either way; a page the phone shows zoomed out **can start failing** font size and touch targets: one without a device-width viewport, or one whose content is wider than the screen and whose viewport has no `initial-scale=1`, which the phone shrinks to fit |
| `cwv-ttfb` | Warned at exactly 800 ms; weight 15 | 800 ms passes; weight 7 | None at the gate |
| `perf-http2` | Warned when the page had no `alt-svc` header | Warns only when one origin serves 6 or more of the site's own static files over HTTP/1.1 | None: it warns at most. Most render runs pass it |
| `perf-minify-css`, `perf-minify-js` | Flagged external files over 2 KB without `.min.` in the URL | Judge external files from their own text: removable comments and whitespace over 10% (scripts) or 5% (stylesheets) of the file, and over 2 KiB of the bytes it took to download | None: the warning moves to the files that are really unminified |
| `perf-asset-compression` | Not measured for files sent without `content-length` (most files over HTTP/2) | Sizes files by what the browser decoded | None: files that were left unjudged are judged |
| `perf-asset-cache-policy` | Passed files cacheable for an hour; read `max-age` only | Asks for 30 days; also reads `Expires` (minus `Date`) when there is no `max-age`, and counts an `Expires` that is not an HTTP-date as already expired. Files sent with `no-cache`, `no-store`, `must-revalidate` or `private` are not judged, except files with a content hash in the name sent with `no-cache` or `must-revalidate`; audio and video files are | None: it warns at most |

A crawl renders each page once, at the desktop width, so the phone checks keep
reading the source there (touch targets: axe's `target-size`), unless you add
`--phone-layout`. That lays each rendered page out again at a phone's width, at
about 34 ms a page on a local crawl.

A known exception set on an `a11y-axe-*` group for one of the 16 rules' axe rules,
such as `[rule_options."a11y-axe-other"] disable_axe_rules = ["heading-order"]`, no
longer applies: the group no longer shows that axe rule. Set it on the rule that
now scores it, `[rule_options."a11y-heading-order"] disable_axe_rules =
["heading-order"]`. With every axe rule it owns left out, the rule answers from its
HTML check, as in 8.1.

## Why scores move

**Up, on most sites.** On crawls of 100 pages of four real sites, the score of the
same pages rose by 4 to 5 points, from about 91 to about 95 or 96. Most of it is false
alarms that are gone.

- **Correct pages are no longer flagged.** `security-sri` asks for an integrity
  hash only on files a public CDN serves at an exact version. `core-nosnippet`
  passes `max-snippet:-1`, which means no limit. `links-nofollow-appropriate`
  accepts `sponsored` and `ugc`. `a11y-button-name` accepts an input's `value`.
  `geo-llms-txt` finds a published `/llms.txt`. Author, date and citation checks
  are asked of articles, not of every page.
- **A redirect is not a duplicate.** A URL that only redirects used to be compared
  with the page it leads to, and both were reported. On a stored crawl of 5,000
  URLs, 675 of them redirects, `content-duplicate-exact` goes from 513 pages to
  the 27 that share their text with another page, `content` from 92 to 94, and the
  overall score stays 93. The score of a site with many redirects rises more: on a
  local site of 44 pages with 30 redirects, `content` went from 83 to 97 and the
  overall score from 89 to 90. `links` can drop a point: the redirecting URLs that passed its
  inbound rules are no longer in its average, and a page linked from one page
  read under two URLs now warns.
- **A URL that redirects is a redirect.** It used to be scored as the page it leads
  to, beside that page. Now the page is judged once, and the URL has its status,
  chain, target, depth and links in, with the three rules about redirects. In the
  page list its state is `redirect`, and its title, words and other numbers are
  empty: they are on the page it ends at. A script that adds up findings per URL
  finds none on it. `measured` and `crawledPages` still count it, as it used one of
  `max_pages`; a rule's own counts do not. Scores can move a point either way.
  Comparing an 8.1 audit with a 9.0 one lists such a URL as one that now redirects,
  as 8.1 stored neither its status nor that it did: its findings are gone, not
  resolved.
  `compare --fail-on-new-issues` exits 1 when a URL starts to redirect and a page
  still links to it, the sitemap lists it, or the redirect is not permanent.
  **Known limit:** `seomator crawl` followed by `analyze` still judges every URL
  that redirects as the page it leads to, as a crawl file does not keep redirects.
  Use `audit --crawl` for a site that has them.
- **18 rules moved out of the score**: the [length, header and style
  hints](../CHANGELOG.md#rule-changes) no source sets a limit for, and rules that
  repeated another or could never fail.
- **One problem, one score.** A canonical header that disagrees with the HTML
  canonical is scored by `core-canonical-conflicting` only. A page linked from a
  single page is warned by `links-weak-inbound` only, which counts distinct linking
  pages; `links-orphan-pages` fails at zero and passes at one. An `http://`
  resource on an `https://` page is scored by `security-mixed-content`. A page
  without Open Graph tags gets one finding, and so does an HTTP page without HSTS.
- **Servers between 500 and 800 ms** stop warning on time to first byte, and a
  render run counts a slow server once.

**Down, on some pages.** Share tags written in `<body>` no longer count,
`htmlval-invalid-head` catches every element that does not belong in the head, a
delayed meta refresh fails a weight-15 rule, `frame-ancestors *` fails, a
certificate about to expire warns or fails, sitemap URLs that answer 404 fail even
when no page links to them, and with a render static files cached for under 30 days
warn and axe-core's serious findings fail rules that passed the HTML check.

Lazy-loaded images are judged now, so a page whose images hid behind a placeholder can
lose points in `images`. A crawl with error pages gains some: on a six-page site with three
of them the score went from 86 to 88.

**A category can fall with no verdict getting worse.** A category score is the
weighted average of the rules that count in it. Rules such as
`core-canonical-loop` and `core-canonical-header` passed on most pages and are now
notes, so they leave the `core` average; where the other core rules average below
100, `core` drops a little. The same goes for `perf` without `--render`, where
`perf-http2` used to pass and is now not measured.

**A crawl audits a slightly different set of pages:**

- **It lands where the start URL lands.** A crawl of `example.com` that redirects
  to `www.example.com`, or of `http://` that redirects to `https://`, now crawls
  the landing origin: its links count as internal, and its robots.txt,
  `Crawl-delay` and sitemap are the ones read. Any other redirect (another name,
  another subdomain, another site) keeps the crawl on the start host and prints
  `start URL redirected to <X>; the crawl stays on <Y>; audit <X> instead` on
  stderr, in the JSON `warnings` and in MCP `warnings`.
- **A page is judged under the URL that served it.** Self-canonical, hreflang
  self-reference and `og:url` checks compare against the final URL after redirects,
  and relative references resolve against it and the page's `<base href>`. The
  protocol, host and origin checks read the final URL too: an `http://` start URL
  that lands on `https://` passes `security-https`, `security-hsts`,
  `security-mixed-content`, `security-form-https`, `security-password-http`,
  `security-cookie-flags` and the certificate checks on the host that served it.
  The checks for files the whole site has (sitemap, 404 page, well-known files,
  `AGENTS.md`, Markdown at the root, the robots.txt license) look on the run's
  site, the origin its robots.txt was read from, and never on the host of a page
  the crawl reached through a redirect to another host. Whether the `http://` URL
  redirects at all is still `security-https-redirect`'s question. The `url-*`
  rules keep reading the URL that was requested.
- **It requests the form a page linked.** A link to `/about/` is fetched as
  `/about/`, with its query in the order written; only the fragment and the
  parameters `drop_query_prefixes` or `allow_query_params` remove are cut. Pages
  are still told apart by a page key, which sorts the parameters and drops a
  trailing slash, and each is audited once. When pages link one page in more than
  one form, the first form found is audited, or the next one when the first ends on
  an error and the next answers 2xx; the other forms are each checked once, at most
  `max_pages` checks a crawl. See [Query
  parameters](configuration.md#query-parameters).
- **It follows hreflang and rel=next/prev targets.** Same-host targets of `<link
  rel="alternate" hreflang>` and `<link rel="next">` / `rel="prev"` are fetched
  within `max_pages`, once no page found by a link at their depth or above is
  waiting, so a home page's 30 alternates do not take a 10-page crawl from its
  navigation. Which pages fill a small `max_pages` can change; `exclude` keeps a
  locale path out. The hreflang target rules say how many of a page's targets were
  crawled (`targetsCrawled`), and `crawl-pagination-isolated` how many rel=next/prev
  targets the crawl found and fetched (`paginationTargets`). `seomator crawl`
  follows them too.
- **One robots.txt reading per run.** The crawl, the robots and sitemap checks, the
  target checks and the score caps read the same answer, fetched once. A 429 is
  retried as the start page is, honouring `Retry-After`; a 4xx other than 429 means
  no robots.txt, which allows everything. `respect_robots = false` still reads the
  file: the crawl stops obeying it, and the checks still report what it says.
- **A redirect loop no longer ends the crawl.** `links-redirect-chains` names links
  into a loop on the pages that carry them.

## New defaults, and how to turn them off

### Page HTML is stored

Each audited page's HTML is kept, compressed, in a new file beside `audits.db`:
`$SEOMATOR_HOME/html.db`. `seomator diff <url>` shows what changed on a page
between two audits, and `seomator db html` prints one.

- **Disk use.** It keeps the last 5 crawls of a site and at most 1 GB in all, and
  stores a page that did not change only once. Real pages of about 350 KB took 30
  to 45 KB each; a 100-page crawl of small pages took 0.8 MB, beside 2.7 MB in
  `audits.db`; 5,000 pages of 200 KB took 192 MB, beside 128 MB.
- **Past a limit** the oldest crawl's HTML goes; no audit is ever removed. Set the
  limits with `html_crawls_per_site` and `html_max_mb` under
  [`[storage]`](./configuration.md#storage).
- **To store none**, pass `--no-save-html` or set `save_html = false` under
  `[storage]`, and delete `html.db` if it is there. `--no-save` stores neither the
  audit nor the HTML, as before.

### A crawl reads the sitemap URLs no link led to

A crawl follows links first. When none is waiting and `max_pages` is not used up, it
fetches the sitemap URLs no link led to and audits them as pages. They have no click
depth and stay orphans. `coverage.sitemapPages` counts them, and the coverage line
says `Sitemap: crawled 90 pages no link leads to`. A crawl that reaches `max_pages`
on linked pages fetches none, so with the default of 10 little changes on most sites.

**This can change scores**: see [In a crawl](#in-a-crawl). To get the old set of
pages, set `crawl_sitemap_urls = false` under `[crawler]` or pass
`--no-crawl-sitemap-urls`. `compare` reads two crawls that differ in it as measured
differently.

Those left over are checked, not audited. After the pages, `audit --crawl` asks each
sitemap URL on its origin that it did not request (allowed by `include`, `exclude` and
robots.txt) for its first response: up to 500, or `max_pages` when smaller, one from
each child sitemap in turn. `crawl-sitemap-non-200` reads their status, and
`crawl-noindex-in-sitemap` a noindex in their `X-Robots-Tag`; the URLs are not scored
as pages and stay orphans. `check_sitemap_urls = false` or `--no-check-sitemap-urls`
turns both off. See [Sitemap URLs the crawl did not
reach](configuration.md#sitemap-urls-the-crawl-did-not-reach).

### Image checks

Every image of a page is checked, not the first 20, so a crawl asks for each unique
image once. Images on another host are asked while the pages are fetched. The
images past a page's first 20 are spaced like page requests, and a crawl goes on
asking for them at most 10 seconds after the first 20 of each page are done. A
100-page crawl of a local test site with 1,115 images took 47 s instead of 37 s
with the images on the site's own host, and 36 s instead of 34 s with them on a
second host.

A page with an image nobody reached says how many, and its image checks are not
measured. To check every image of a large site, raise `max_seconds` under
`[rule_options."images-broken"]` (at 300, the same crawl took 177 s: five requests a
second is what `per_host_delay_ms = 200` allows one host). With `max_per_page = 20`
the images asked for are as before.

An image whose `srcset` or `<picture>` makes common screens load another file than
`src` costs one more request, for that file, once a crawl. The 3,320 images of a
stored 1,246-page crawl name 1,622 such files, half as many again; a site that serves
every image through `/_next/image` can come close to twice the requests. They count
against the same `max_urls` and `max_seconds`, so a large crawl asks for part of them:
113 in a replay of that crawl from a local server. Where the budget ends first, `src` is
judged and the result says for how many images. A page of 40 such images makes 80
requests instead of 40, and one on a server that takes 1.5 s for each image took 51 s
instead of 32 s. A run without `images-size` and `images-broken` asks for none.

### Other limits

- **`-m, --max-pages` accepts up to 10,000** on `audit` and `crawl`; it stopped at
  1,000. The default is still 10. `serve --audit` and the MCP server keep 1,000.
  The number counts URLs requested, not pages scored: redirects and error pages use
  it too, as before, and the coverage line now says how many did, and how many URLs
  were found and left.
- **Each page's render stops after 60 s** (`[crawler] render_timeout_ms`), where it
  could hold a run for good. The page is scored from its HTML, and its render checks
  are not measured.
- **`seomator init --preset blog`** no longer writes `min_length = 120` and
  `max_length = 160` for `core-description-length`. A `seomator.toml` that sets them
  keeps them, and they still decide the rule's verdict.

## Reading the JSON report

`schemaVersion` is 10; 8.1 wrote 4. What a script has to change:

- `categoryResults[].results` lists `fail`, `warn` and `not-measured` results only.
  A pass is no longer an entry, on a crawl or on a single page.
- `categoryResults[].rules` is new: one entry for each rule that ran, with
  `ruleId`, `weight`, the number of pages it `passed`, `warned`, `failed` and was
  `notMeasured` on, `advisory` and `overridden` when they apply, and `passSample`,
  what it said on the first page it passed on, with up to four more in
  `otherPasses`.
- `coverage.pages`, `attempted`, `measured` and `crawledPages` do not count a URL
  that redirected off the host; `coverage.finalUrls` says where it landed.

To get every pass listed as before, run with `--include-passed` or set
`include_passed = true` under `[output]`: `results` then holds the same entries in
the same order as 8.1, next to the new fields. The report grows by about 170 KB a
page. Without it, the report of a 460-page crawl went from 81 MB to 25 MB.

A script that looked for a pass in `results` reads `rules` instead:

```bash
# 8.1
jq '[.categoryResults[].results[] | select(.ruleId == "core-title-present" and .status == "pass")] | length'
# 9.0
jq '.categoryResults[].rules[] | select(.ruleId == "core-title-present") | .passed'
```

Scores, `passCount`, `warnCount`, `failCount` and every other field of 8.1 are
there, with the same meaning. New fields:

| Field | What it holds |
|---|---|
| `pageMetrics` | For each audited page its `url`, what became of its browser `render`, and `metrics`: every number measured on it by name, pass or not. [The names](./STORAGE-ARCHITECTURE.md#page-metrics) do not change |
| `gate.skipped` | `fail_ci` rules that passed only because the run did not ask for their reading. Always present, usually empty |
| `coverage.loops`, `robotsBlocked` (first 50 URLs in `robotsBlockedSample`), `robotsTxtProblem` (`{ url, problem }`), `finalUrls` | Redirect loops, internal links robots.txt kept the crawl from, a robots.txt that could not be read, and the URL that served each requested URL. Present only when set |
| `coverage.sitemapProblems` (`[{ url, problem }]`, the first 10) | Sitemaps that gave no answer, a 429 or a 5xx: pages only they list were not crawled. Present only when set |
| `coverage.sitemapsNotRead`, `coverage.sitemapUrlLimit` | Sitemaps left unread by the limits of 10 files of sitemap indexes and 50,000 URLs a host, and the number of URLs they were cut at. Present only when set |
| `coverage.shellPages` | Pages that are a shell a script fills, scored without a render. Present only above zero |
| `coverage.formChecks`, `formChecksEligible` | The other forms pages linked an audited page in, and how many were checked |
| `coverage.sitemapEligible`, `sitemapChecked`, `sitemapCap`, `sitemapNotChecked`; `run.checkSitemapUrls` | The sitemap URLs the crawl did not reach, and whether it checked them. `compare` reads two crawls that differ in it as measured differently |
| `coverage.sitemapPages`; `run.crawlSitemapUrls` | How many pages came from the sitemap alone, and whether the crawl audited such pages |
| `coverage.outOfScope` (`[{ host, pages, links, excluded? }]`), `outOfScopeHosts` | Other hosts of the domain that the pages link to and the crawl left out: the 20 most linked, and how many there are. Present when there are any |
| `coverage.hosts` (`[{ host, pages, … }]`); `run.includeSubdomains`, `hosts`, `excludeHosts`, `maxPagesPerHost`, `phoneLayout` | The hosts of a crawl of several, and the options that asked for them. Present only when used |
| `coverage.offHost`, `offHostSample` | Linked URLs that redirect to another host. Present when above zero |
| `coverage.notHtml`, `notHtmlSample` (`[{ url, contentType, sizeBytes }]`) | Linked URLs that answered with a file, not an HTML page. Present when above zero |
| `coverage.redirected`, `errorResponses`, `pageLimit` | What the page limit was spent on |
| `coverage.errorPagesSample` | In a stored audit, the first 50 URLs that answered 4xx or 5xx |
| `coverage.botProtected`, `botProtectedSample` | How many of the error answers came from a bot protection service, and the first 50 of them. Present when above zero |
| `coverage.redirectedPages` | URLs that only redirect to a page the crawl has under another address: only the redirect rules ran on them. Present when there are any |
| `coverage.redirectsJudged` | How many of `redirected` are judged as the page they lead to, because the crawl has it under no other address. Present when above zero |
| `coverage.notRendered`, `renderTimeLimited`, `notRenderedSample` | Pages whose render did not finish |
| `extras.crawl.stoppedByMemory` | Whether the crawl stopped near the heap limit. Always present on a crawl |
| `extras.crawl.phases` | `{ ms, requests }` for each part of the crawl; `pageRules` is time inside `crawl`'s |
| `extras.resources` | What render runs downloaded, by resource type and by page, with the files a resource rule would report, kept under 900 KB. When it would be larger, it keeps the totals and says how many rows it left out. Each asset row has `transferBytes`, `decodedBytes` and `protocol` |

A render also adds details to its rules' results. `cwv-lcp` details carry
`element`, `resourceUrl` and `parts` (time to first byte, load delay, load time and
render delay); `cwv-cls` details carry `largestShift` (the element, the shift's
score and time, and what it moved); `perf-lcp-hints` and `perf-lazy-above-fold`
carry the measured LCP element with `measured: true`; the three phone checks carry
their readings with `measured: "phone-width render"`; the `a11y-axe-*` groups carry
`staticRuleViolations`; the accessibility rules that took axe-core's verdict carry
`staticCheck` and `staticAgrees`; and `perf-asset-cache-policy` carries
`optedOutCount`, and `hashedRevalidatedCount` when it lists a file with a content hash
in its name that is checked with the server on every use.

### Reports too large to parse

Node.js holds no string over about 512 MB, so `JSON.parse` fails on a larger report.
Two options, both off by default; the default JSON is unchanged:

- `--json-compact` (`json_compact = true` under `[output]`) drops the indentation,
  which makes the file about a third smaller.
- `--format ndjson` writes one record a line, with no upper limit. Findings are the
  `result` records; the last line is an `end` record, and a file without it was cut
  short. [The records](./ai-agent-integration.md#ndjson-output).

```bash
seomator audit https://example.com --crawl -m 5000 --format ndjson -o report.ndjson
jq -c 'select(.record == "result" and .status == "fail") | {ruleId, url: .details.pageUrl}' report.ndjson
```

## Reading the LLM report

`--format llm` starts each element on its own line instead of printing the whole
report on one. An XML parser sees no difference. A script that cuts issues out
with a regular expression over a single line needs `--compact`, which prints the
old layout. Findings from advisory rules carry `advisory="true"`, and a render adds
a `<resources>` block.

## The library

Every export of 8.1.0 is still there. What behaves differently:

- **`AuditResult` has the shape of the JSON report.** `new Auditor({ includePassed:
  true })` lists the passes.
- **`AuditsDatabase.getAllResults()` returns no passes for a new audit**, because
  none are stored: it returns what failed, warned or was not measured. For counts,
  use `getRuleSummaries()`. An audit stored by 8.x still returns every row.
- **`listAudits()` returns completed audits only.** A crawl is now stored while it
  runs, so the history also holds running and interrupted ones: ask for them with
  `status`, or `status: 'all'`. The method `AuditsDatabase.listAudits()` returns
  every audit unless you give it a `status`.
- **A stored audit can be without a score.** `getAuditDetail()` returns its result as
  a `StoredAuditResult`, whose `overallScore` is `null` and `noPages` is `true` when a
  crawl was cut short before its first page. `hasScore(result)` narrows it to an
  `AuditResult`. `listAudits()` rows, and `scoreDelta` of `compareStored()`, can be
  `null` the same way. The result of a run always has a number.
- **`CoreWebVitals` has more fields**: `context.cwv` adds `lcpParts`,
  `lcpResourceUrl`, `lcpNode` and `clsShift`.
- **Types** still need `@types/better-sqlite3` when `skipLibCheck` is `false`.

## Stored audits and crawls

Opening an 8.1 `audits.db` with 9.0 adds tables, and five columns to `audits`. Of the old
rows, only the `domain` of an audit whose start URL names a port changes, to include it: audits stored by 8.x are listed, opened and compared as
before.

- **What 8.x audits do not have.** They kept no list of pages, no links and no HTML, so
  `seomator pages` says so and exits 2, `seomator links` says so, `diff` and `db html` say no HTML was
  stored, and `compare` compares their issues only.
- **New audits** keep each page's facts and numbers in `audit_pages`, counts per
  rule in `audit_rules`, and only what did not pass in `audit_findings` ([Storage
  Architecture](./STORAGE-ARCHITECTURE.md#table-audit_rules)). The database of a
  460-page crawl went from 77 MB to 12 MB.
- **Audits of a host with a port are renamed** when 9.0 opens the database: `localhost`
  becomes `localhost:3000`, read from the start URL. Each port has its own history,
  trend and comparisons, where all ports of a host shared one.
- **The link cache** (`link-cache.db`) gains a column, `final_url`, for where a link
  ends. The rows of 8.x do not have it, so each of those links is asked again the first
  time a run needs it, once: the first audit of a site can take longer. The site's own
  `www.` form or bare name is no longer kept there.
- **An audit that is cut short is kept.** A crawl is stored page by page. A
  cancelled or killed one stays as an audit marked `interrupted`, which `seomator
  report <id>` opens. `seomator audit <url> --crawl --resume` continues it without
  fetching its pages again; the flag used to be accepted and ignored. See
  [Interrupted crawls](./STORAGE-ARCHITECTURE.md#interrupted-crawls-and---resume).
- **`seomator crawl`** writes `.seomator/crawls/<id>.jsonl`: a header line, one line
  per page and a closing line with the totals, renamed from `<id>.jsonl.partial`
  once complete, so a crawl of any size can be stored and read. `analyze`, the crawl
  list and `db migrate` read both formats. The command no longer keeps a page that
  redirected to another host, and says how many there were.

## Behaviour that changed without breaking anything

- **The default User-Agent is `SEOmatorBot/9.0 (+…)`**, with the major and minor of
  the release; it was `SEOmatorBot/3.0`. robots.txt groups match as before. Update a
  firewall rule that allows the whole old string.
- **20 new rules**, all advisory but `social-og-image-reachable`: the advisory ones are
  in every report and never move the score.
  There are 418 rules in all. [The list](../CHANGELOG.md#new-rules). Those that
  read a render are not measured without one, reason `needs-render`.
- **The grouped axe rules** (`a11y-axe-*`, advisory) also show rendered violations
  of axe rules an HTML check covers, with the elements and the HTML check's id, as a
  warning at most. No group fails where it did not before.
- **Memory.** A crawl holds each page as gzipped HTML (about 0.2 MB for a 400 KB
  page) instead of its parsed document (7 to 10 MB), and at most four parsed pages
  while scoring. Rules read the same HTML through the same parser, so no verdict
  changes. On a local site of 392 KB pages, 200 pages held 38 MiB after the crawl
  instead of 1,481 MiB, and 1,000 pages finished where the old engine ran out of
  memory after about 540. Peak memory varies from run to run with garbage
  collection. `seomator analyze` reads a stored crawl one page at a time the same
  way.
- **The stop near the heap limit** reads V8's old generation, the part that runs
  out, as its last full collection left it, so the garbage parsed pages leave behind
  does not count. It keeps 0.1 MB for each page fetched, for what the end of a run
  adds. It stops at 85% of the old generation's limit, so with
  `--max-old-space-size=128` a crawl of small pages stops after several hundred and
  writes its report. To crawl further, give Node more memory
  (`NODE_OPTIONS=--max-old-space-size=8192`).
- **Pages are scored while the crawl runs.** Rules that read one page run as soon as
  it is fetched; those that read the whole site run at the end. The results are the
  same.
- **The site's own link checks** (the status of every internal link target) run
  before scoring in a request pool of their own, sized like the crawl's per-host
  limit (`per_host_concurrency`), beside the external link checks. The requests are
  the same.
- **Fewer requests while scoring, a few more after the pages.** What belongs to the
  site is asked once per crawl, and a link's status check also answers what its
  redirect rules ask. The other linked forms of a page are checked with one HEAD
  each (GET when HEAD fails), and sitemap URLs the same way, each request spaced like
  page requests. With a time limit, the crawl keeps part of it (never more than
  half) for these checks. The `Crawl-delay` estimate counts both, so it can be up to
  three times the page-only estimate of 8.1. Under a `Crawl-delay`, or a
  `per_host_delay_ms` above its default, link checks, image checks and what the rules ask
  take turns too, so such a crawl is slower than the estimate: 20 pages at one second took
  86 s on a local site, where they took 22 s with those requests unspaced; the MCP server's `crawl-too-slow`
  refusal reads the same estimate and names `checkSitemapUrls: false` as a way out.
- **A redirect walk asks again with GET when HEAD fails.** A server that refuses
  HEAD no longer ends a link's redirect chain early, so `links-redirect-chains` can
  report more or longer chains on such servers.
- **Those checks show progress.** `audit`'s progress bar reads `checking link forms:
  3 of 31` or `checking sitemap URLs: 12 of 120` (with `--verbose` and no bar, a line
  when each starts and ends), the dashboard and desktop app say the same, and MCP
  `audit_status` carries `progress.checks` with `kind` (`link-forms` or
  `sitemap-urls`), `checked` and `total`.
- **The coverage line speaks up at full coverage** when there is something to say:
  `Redirect loops: 1`, `Robots.txt: 3 linked URLs not crawled`, `Link forms: checked
  23 of 31`, `Sitemap: checked 10 of 2,340 URLs the crawl did not reach (limit:
  max_pages)`, `Not crawled (other hosts of this domain): support.example.com (962
  pages link to it)`, or `robots.txt returned 503: crawled as if absent; robots checks
  not measured`.
- **No credentials in output.** `user:password@` is removed from `details.pageUrl`,
  messages, the coverage fields, the JSON report, the console, MCP replies and the
  database. Query strings are kept.
- **New audit in the dashboard and the desktop app audits the whole site**, up to 1,000
  pages, unless you choose **This page only**. It audited one page. The command line, the
  config file, MCP and the HTTP API keep their defaults.
- **New screens in the dashboard and the desktop app**: the pages of an audit, issues by
  folder, duplicates and the history of issues, each with a CSV export. A page opens in a
  panel beside the list. In a comparison, more than 20 new URLs are listed after the
  pages that changed. The terminal has the same as `pages`, `folders`, `duplicates`,
  `links` and `compare --trend --rule`. [The list](../CHANGELOG.md#pages-of-an-audit).
- **Image findings name their images**, up to five, with how to fix them, in the console,
  Markdown, HTML and LLM reports.
- **MCP.** `get_findings` adds `advisory` to every finding, and a `hint` to a finding
  that needs a render, saying how to get one from that server. `audit_url` summaries
  add `coverage.stoppedByMemory`, `coverage.stoppedByDeadline`, `coverage.offHost`
  and `coverage.offHostSample`, and `coverage.notHtml` with `coverage.notHtmlSample`,
  when they apply. The crawl estimate reads robots.txt
  once and, when the start URL lands on its `www.` or `https` form, uses that
  origin's `Crawl-delay`; a `Crawl-delay` on the start origin that already rules the
  crawl out is refused before any page is requested. It takes at most 5 seconds: it
  does not wait out a 429, and stops following a slow start URL. What it could not
  read, the run reads with its own retries.
- **The desktop app** runs the same rules and installs the same in-page collector
  (see [How to run and package the desktop app](./ELECTRON-APP.md)), with four
  differences. It has no phone render, so its phone checks read the source. It does
  not report what a page downloaded: `perf-http2` keeps reading the `alt-svc` header,
  the minify rules judge inline code only, and `perf-download-weight`,
  `perf-private-static-cache` and `perf-preconnect-unused` show as not measured,
  reason `unsupported`. Its renderer reports a shorter time to first byte (server
  time only), which `cwv-ttfb` scores on its runs.

## Rolling back

Pin `@seomator/seo-audit@8.1.0` again and compare against the 8.x baseline you
kept. 8.1.0 opens a database 9.0 wrote to, and audits 8.x stored are as they were,
except the site name of those with a port.
Of the audits 9.0 stored:

- **8.1.0 lists them** with the right score and counts, but `report <id>` shows no
  findings for them, because it looks in a table 9.0 does not write to.
- **Do not gate on 8.1.0's `compare` of them.** Two audits stored by 9.0 always read
  "No rules changed status"; only the scores in it are right. One stored by 9.0
  against one from 8.x lists every rule as new, and does not fail: the two used
  different scoring models.
- **Audits of a host with a port** are not found by its `compare` and `compare --trend`:
  9.0 filed them, old ones too, under `localhost:3000`, and 8.1.0 looks for `localhost`.
  `report --list` and `report <id>` still show them. New audits by 8.1.0 are filed under
  `localhost` until 9.0 opens the database again.
- **An interrupted crawl** is listed as an audit, with the score of the pages it had,
  or 0.
- **8.1.0's dashboard and desktop app** can stop with an error on such an audit's
  page, because they do not know the reason `not-requested`, and show the error codes
  `redirect-loop`, `too-many-redirects` and `credentials-in-url` as an unknown error.
  From 9.0 on, they show a reason they do not know with a generic label.
- **Crawls stored as `.jsonl`** cannot be analysed by 8.1.0, which lists only `.json`
  crawls. So `analyze` with no id (or `--latest`) opens the newest `.json` crawl, one
  stored before the upgrade, and analyses it without a word about the newer ones.
  Crawl again with 8.1.0, or pass the id of the crawl you mean.
- **`html.db`** is not read by 8.1.0. Delete it to free the space.
