# Technical Architecture

> **Type:** Explanation

This page explains how SEOmator turns a URL into findings and a score, and why the engine is built the way it is. Each section names the trade-off its design makes. For exact flags, keys, tables and rules, follow the links to the reference pages.

## The problem

An audit has to turn one page, or a crawl of a few hundred, into a score from 0 to 100 that means the same thing on every run. Five things get in the way.

1. **Inputs cost very different amounts.** The HTML is one request. Core Web Vitals and the rendered DOM need a real browser. Duplicate titles and orphan pages need every page of the site and the links between them.
2. **A check can lack its input.** Most checks pass when the thing they look for is absent, so a check that could not look would pass silently and the score would lie.
3. **An average cannot say "nothing else matters".** Most of the weight sits in checks that read the same on every page of a server: headers, TLS, compression. Before score caps, a page Google is told not to index scored 94, and a page holding one word scored 85.
4. **Several surfaces share one history.** The CLI, the local dashboard, the desktop app and the MCP server all write to the same database, and the audits in it were not all measured the same way.
5. **The site chooses what the audit fetches.** Links, redirects, images and sitemap entries are URLs the audited site picks, so a page must not be able to point the audit at the machine running it or at its network.

The sections below follow an audit from the command line to the database and show which part answers which problem.

## One engine, four surfaces

```
  Terminal                  Browser tab               Desktop window          AI agent
  seomator audit / analyze  seomator serve            Electron app            seomator mcp
  src/cli.ts                src/dashboard/server.ts   electron/main/          src/mcp/server.ts
  src/commands/             HTTP + SSE on             IPC through the         MCP over stdio
                            127.0.0.1:7360            preload bridge
        |                     |                         |                         |
        |                     +-- React UI from ui/ ----+                         |
        |                     |   (dist/web in the      |                         |
        |                     |    browser)             |                         |
        |                     +------------+------------+-------------------------+
        |                                  |
        |                   AuditSession   src/dashboard/audit-session.ts
        |                   one run at a time, progress, cancel, save
        |                                  |
        +----------------+-----------------+
                         |
                 Auditor   src/audit/auditor.ts
                         |
         rules (src/rules/)   scoring (src/scoring/scoring.ts)   caps (src/scoring/score-caps.ts)
                         |
         reporters (src/reporters/)        storage (src/storage/save-audit.ts)
                         |
              $SEOMATOR_HOME/audits.db
```

All four surfaces run the same `Auditor` and write through the same `saveAuditToDatabase()`. The CLI builds an `Auditor` itself. `seomator serve`, the desktop app and `seomator mcp` (`src/mcp/server.ts`, over stdio) go through `AuditSession`, which owns one run at a time, its cancellation, a bounded progress state and saving. Reading history goes through one module too: `src/dashboard/queries.ts` serves the dashboard's HTTP API, the desktop app's `electron/main/db-bridge.ts`, `seomator report` and the MCP server's read tools.

The React app in `ui/` is the same code in the browser and in Electron. `ui/lib/api-client.ts` picks the transport at run time: the IPC bridge when the preload script has put `electronAPI` on the window, the HTTP adapter (`ui/lib/http-api.ts`) otherwise. A change in `ui/` ships to both.

The desktop app renders pages in an Electron `BrowserWindow` (`electron/main/electron-fetcher.ts`), passed to the engine as its `browserFetcher` option, instead of Playwright. That window gives Core Web Vitals and a rendered DOM, but no mobile render and no synthetic interaction, so the desktop build reports those two as unavailable (`DESKTOP_CAPABILITIES` in `electron/main/audit-bridge.ts`). Both engines install the same measurement collector (`src/render/vitals.ts`) before navigation: Playwright with `addInitScript`, the hidden window through `webContents.debugger` and `Page.addScriptToEvaluateOnNewDocument`. It reads the LCP element, LCP's sub-parts and the largest layout shift inside the page.

**Trade-off.** One engine means one score for one site, whichever surface ran it, and a fix to a rule lands everywhere at once. What it does not remove is the difference in capabilities. The browser render, and with it Core Web Vitals, is off by default everywhere: the CLI renders with `--render` (`--cwv` is the older name for the same flag), the run form in `ui/` when "Core Web Vitals and the rendered page" is checked, and `seomator mcp` when a call passes `render`, which it accepts only from a server started with `--allow-private` (see [The network guard](#the-network-guard)). Only the CLI and `seomator mcp` read `seomator.toml`, so only they apply `[rules]` filters and the crawler's politeness settings, and only the CLI offers `--staging`. A browser run and a no-browser run of the same site score differently for reasons that have nothing to do with the site, so every stored audit records how it was measured, and `seomator compare` will not call a measurement difference a regression. [Storage Architecture](./STORAGE-ARCHITECTURE.md#the-run-profile-run_json) lists the recorded fields.

## How a single-page audit runs

```
 seomator audit https://example.com
        |
        v
 1. Network policy  src/net/policy.ts, auto mode: private addresses refused for every
        |             request; a local or intranet target, and the private hosts its
        |             start page redirects to, pinned to the addresses they resolved to
        v
 2. Load rules      src/rules/loader.ts imports every category; the imports register the rules
        |
        v
 3. Fetch           src/crawler/fetcher.ts: one GET through netFetch(), redirects
        |             followed by hand (20 hops max), body capped at 10 MB
        |             429 or 503              -> wait (Retry-After, or 5 s doubling), retry
        |                                        3 times, then AuditError 'rate-limited'
        |             empty body or not HTML  -> AuditError 'non-html'
        |             HTTP 400 or above       -> AuditError 'http-error'
        v
 4. Render          src/crawler/playwright-fetcher.ts (only with --render)
        |             Core Web Vitals, rendered DOM, console errors, failed requests,
        |             assets, probes, code coverage
        |             --mobile: a second render at a mobile viewport
        v
 5. Build context   createAuditContext(): Cheerio DOM, links, images, figures, SVGs, pictures
        |
        v
 6. Enrich          robots.txt (the run's timeout), then sitemaps (src/crawler/sitemap.ts)
        |
        v
 7. Run rules       external links checked once (src/site/external-links.ts), then
        |             category by category, rule by rule, minus [rules] filters
        v
 8. Score           src/scoring/scoring.ts: weighted averages, rule -> category -> overall
        |
        v
 9. Cap             src/scoring/score-caps.ts: hold the score under a ceiling if the page cannot rank
        |
        v
10. Gate            src/scoring/gate.ts: the run fails if any gate fails
        |             score below --fail-under, else [ci] fail_under (default 70)
        |             a [rules.override] rule with fail_ci failed on any page,
        |               or could not take a reading
        |             a [[custom.search]] with fail_ci failed, hit its regex time
        |               limit, or checked no page
        |             --min-coverage, else [ci] min_coverage (crawl only): too few
        |               of the attempted pages measured
        v
11. Store, report   saveAuditToDatabase() unless --no-save, then src/reporters/
                      exit 0    every gate passed
                      exit 1    a gate failed; the last stderr line names why
                      exit 2    the run could not happen (usage, config, AuditError)
                      exit 130  cancelled
```

**Refuse before scoring.** Step 3 turns some responses away because most rules pass when their subject is missing. An empty response body once scored 84, a JSON response 83, and a mistyped URL that returned 404 scored 87. The auditor now throws an `AuditError` instead of scoring such a response: a confident wrong score is worse than an error. The error carries a code (`dns`, `unreachable`, `tls`, `timeout`, `http-error`, `non-html`, `rate-limited`, `redirect-loop`, `too-many-redirects`, `credentials-in-url`, `private-address`, `playwright-missing`, `no-pages`, `config`, `aborted` or `unknown`, from `src/shared/errors.ts`, which also holds `crawl-too-slow`, `busy` and `run-not-found` for `seomator mcp`; the MCP tools add `usage`, `audit-not-found` and `unknown-rule` of their own) and usually a hint, so every surface can say what to do next. When the output is a document, the failure is written to stdout instead of stderr: a JSON error object under `--format json`, an `<error>` element under `llm`, `html` and `markdown`. An agent reading stdout would otherwise get an empty string that looks like a clean audit.

**The browser is optional and allowed to fail.** The render is the expensive step, so it runs only when you ask for it with `--render` (or `--cwv`). When it is off, or when it fails, the audit continues on the HTTP response alone, and the checks that needed the render return `notMeasured()` instead of passing. One Chromium instance serves every render in an audit (`initBrowser()` caches it) and is closed when the audit ends, including when it is cancelled, because a leaked browser outlives the process that started it. Closing waits at most five seconds (`closeBrowser()`): helper processes a system Chrome starts, such as its updater while an update is pending, can hold the browser's output pipes open after it exits, so past the limit the browser is killed if still running and its pipes are released, and the audit finishes and exits. Each render has one time limit for all of its steps (`crawler.render_timeout_ms`, 60 s by default; `src/render/time-limit.ts`): Playwright bounds only the navigation, and every later call into the page waits on its main thread, so a script that never yields would hold the run for good. Past the limit, or when the tab crashes, `fetchPageWithPlaywright()` leaves the render behind and closes its tab; Chrome ends an unresponsive tab's process after about half a second. A tab still open after five seconds has its browser retired: new renders launch another, and the old one is killed when its last render ends. `--mobile` adds a second render with the real Playwright renderer, roughly doubling render time, which is why it is off by default.

**Render-only rules and probes.** A rule that can only be answered by a render declares `requiresRender: true`. When no render was asked for, the auditor reports it not measured with reason `needs-render`, without running it, and the console, HTML and Markdown reports count them under that reason ("needs a browser render: N checks; rerun with --render"). When the render was asked for and failed, the reason is `could-not-verify`. Checks that need something only the page knows (an image's displayed size, the accessibility tree) use **render probes** (`src/render/probes.ts`): a script string evaluated in the rendered page after the metrics are read, returning JSON. The Playwright fetcher runs them through `page.evaluate`, the desktop fetcher through `webContents.executeJavaScript`, so both run the same code. Results land on `context.probes[id]`; a probe that fails is absent and its rule is not measured. A render's results reach the context through one function, `applyRender()`, in both the single-page and crawl paths, and the crawl's renderer returns the fetcher's result unchanged, so no field can be dropped on the way. The mobile render of a single-page `--mobile` audit runs the same probes plus three phone-layout ones (`src/render/phone-layout.ts`: displayed font sizes, content width against the viewport, tap target sizes and spacing), whose results land on `context.mobileProbes`; `mobile-font-size`, `mobile-horizontal-scroll` and `a11y-touch-targets` read them and fall back to their source checks when they are absent.

**Resource ledger.** The Playwright render opens a DevTools session on the page before navigation (`src/crawler/network-ledger.ts`) and folds the network events into per-request facts: transfer size from `loadingFinished.encodedDataLength` (headers included), decoded size as the sum of `dataReceived.dataLength` (counted as the body streams in, so no body is held), and the protocol from `responseReceived`. Every request adds to `context.resourceLedger` (totals by type, failed requests, the origins reached, the page's own document), including those past the 500 asset rows a page keeps; the kept rows in `context.assets` carry their sizes and protocol. Requests made inside a frame from another site, or by a web worker, belong to a separate browser target and are not seen: they are left out of the totals, and their rows carry no sizes or protocol. Coverage text is judged for minification in `collectCoverage` (`src/render/minify-estimate.ts`) while the page is in memory, and only the count is kept. After the rules run, `summarizeResources()` (`src/site/resources.ts`) builds `extras.resources` within a 900 KB budget, shares its flag logic with the rules, and counts what it left out. The desktop app's window feeds the same ledger from its own DevTools session (`electron/main/render-capture.ts`). Which script errors, console messages, failed requests and asset rows are kept, and how a redirect chain is read, is decided in `src/render/capture.ts` for both engines.

**Order of enrichment.** robots.txt is fetched before the sitemaps because it can name them: the sitemap module reads every `Sitemap:` line, follows sitemap indexes and decompresses gzipped files. A robots.txt that cannot be fetched is treated as absent rather than as a failure.

**Running the rules.** Each receives the page's `AuditContext`. Categories run in order; the rules of one category run together, since rules read the context and never write it, and their results keep the rules' order. The auditor adds the rule's weight and the page URL to each result. A rule that throws becomes a `not-measured` result with reason `rule-error`: it took no reading, so it stays visible in every report without marking the site down for a bug in SEOmator. A category whose rules are all filtered out by `[rules]` is dropped from the result rather than scored 0, so a narrower audit is not reported as a disastrous one. A category that ran but in which nothing could be measured stays in the result, is shown as not measured, and is left out of the overall score.

**The exit code is a set of gates.** `evaluateGate()` in `src/scoring/gate.ts` reads per-page results, never an aggregate, so a `fail_ci` rule that fails on one page of fifty fails the run at any score. A gated rule that could not take a reading on some page (it needed a render or a crawl, a resource could not be verified, the check crashed) also exits 1, because a gate that cannot run must not pass silently; a page with nothing to find (`not-applicable`, `not-compared`) satisfies it. A `fail_ci` rule that `[rules]` or `--categories` leaves out could never run, so `findFilteredGates()` reports it as a config error before the first request, and the run exits 2. The verdict travels on the result as `gate`, so every format carries it, and a run that exits 1 names every reason on its last stderr line. Overrides re-rank findings; they never change the score. [CI gates](./ci-gates.md) shows how to use them in a pipeline.

## The network guard

An audit requests URLs the audited site chooses: the links on its pages, its redirects, its images, the entries of its sitemap. Any of them can name `127.0.0.1`, a router on the local network or the cloud metadata endpoint at `169.254.169.254`, and without a check the machine running SEOmator would request it on the page's behalf. The guard in `src/net/` refuses those destinations unless the run's own target put them in scope.

```
 any engine request: page, redirect hop, robots.txt, sitemap, link check, rule request
        |
        v
 netFetch()        src/net/fetch.ts; a test fails on a bare fetch( anywhere else in src/
        |
        v
 run's policy      currentNetPolicy(), carried by AsyncLocalStorage;
        |            the open policy when no runWithNetPolicy() scope is set
        v
 connect           allowed host:port  -> connect
                   pinned host        -> connect to its pinned addresses, no DNS
                   any other host     -> resolve once, check every address
                                         (src/net/address.ts), open the socket
                                         to the address that was checked;
                                         blocked and not pinned -> refused
```

**Checked at connect time.** Under a blocking policy, `netFetch()` sends the request through an undici agent whose connector makes the check when it opens a connection, after DNS. The socket opens to the address that was checked, so a DNS answer that changes between check and connect (rebinding) cannot slip through. An IP literal skips the resolver and is checked directly. Each redirect hop opens a new connection through the same connector, so a public page that redirects to `127.0.0.1` is refused at that hop. `src/net/address.ts` blocks loopback, private, link-local, shared address space (`100.64.0.0/10`), unique-local, multicast and reserved ranges and the unspecified address; IPv4-mapped, NAT64 and 6to4 IPv6 forms are checked as the IPv4 address they carry, and an answer that is not a parseable address is refused. A refused request fails like a network error, with a `PrivateAddressError` as its cause. When that request is the page fetch, the audit fails with `private-address`; when it is a link check, the link is reported as not verified ("private address"), not as broken.

**Three modes.** `policyForTarget()` builds the policy when a run starts.

| Mode | Used by | Private destinations |
|---|---|---|
| `auto` | `seomator audit`, `crawl` and `analyze`, the dashboard, the desktop app | Refused, except a local or intranet target, which is pinned |
| `strict` | `seomator mcp` | Refused for every request, the target included |
| `open` | `seomator mcp --allow-private` | Allowed |

`--allow-host <host:port>`, repeatable, is the narrow alternative on `seomator mcp`: that host and port connect without the check while every other private destination stays refused. An IPv6 address is written as a URL writes it, `[::1]:3000`; every spelling of one address is the same entry, and an entry that is not a host and a port stops the server at its start. Over MCP a private target is refused before the run starts, with a hint that names both options. The CLI has neither flag; auto mode covers its local and intranet targets.

**Local and intranet targets.** Auditing your own dev server or an intranet site is ordinary use, so auto mode does not refuse a target whose DNS answer is entirely private. It pins the hostname to the addresses it resolved to when the run started: later requests to it connect to those addresses without asking DNS again, so an answer that changes mid-run cannot open the guard. A target whose answer mixes public and private addresses is not pinned, and stays refused. Before the run, `pinEntryRedirects()` follows the start URL's redirects, up to five hops, each with the run's timeout, and pins every hop whose host resolves only to private addresses, so a short name that redirects to its full name, a proxy or a sign-in hop still reaches the page. The walk stops at the first public hop, or at a hop on a metadata or link-local address, which is never pinned. Only the entry chain is pinned: a private host that a page links to later is still refused, and a public target gets no pins at all. A pin holds on every port of its addresses. Holding it to the ports the entry chain used was tried and left out: a dev site reaches an API, images and a reload socket on other ports of the same machine, and with the pin on one port its image and link checks went unmeasured and a guarded render lost the content its API call fills in.

**Every entry point sets a policy.** `runWithNetPolicy()` puts the policy in `AsyncLocalStorage`, so a rule ten calls deep makes its requests under the policy of the audit that called it, and two runs in one process (`serve`, the desktop app, MCP) never see each other's. Outside any scope, `netFetch()` uses the open policy. Each entry point therefore sets one: the Auditor's `underNetPolicy()` wraps `audit()`, `auditWithCrawl()` and an `auditPages()` call made outside a run, which is how `seomator analyze` replays a stored crawl; `crawlSite()` in `src/commands/crawl.ts` does it for `seomator crawl`; and the MCP server wraps the Crawl-delay check it makes before a run. A new code path that makes requests without one is not guarded.

**Behind a proxy, only IP literals.** With `HTTPS_PROXY` or `HTTP_PROXY` set, `src/net/proxy.ts` sends a request, the certificate reading's connection and Chromium through that proxy, which resolves the names. The guard then refuses a private address written as an IP literal, at the first request or at any redirect hop, and cannot see where a name leads; that is the proxy's to decide, and `audit_url` says so in its `warnings`. Loopback targets and `NO_PROXY` hosts are asked directly, under the whole guard. With neither variable set none of this runs, and requests use the same dispatchers and connection pools as without it. [What follows the proxy](./configuration.md#proxy).

**Browser renders: through a guard, on request.** Playwright's Chromium and the desktop app's `BrowserWindow` load the page and its resources through their own network stack, so `netFetch()` never sees those requests, and a host check made before navigation cannot bind Chromium's connection to the address it checked. A policy with `guardRenders` set therefore gives the render's browser a proxy on this machine, `src/net/render-guard.ts`, open for as long as the render. Every connection the browser wants is opened there: the name is resolved once per render, checked by the same `lookupUnder()` a request is checked by, and the socket is opened to that address, so the browser never resolves a name and a changed DNS answer has nothing to change. A redirect, a frame, a worker, a service worker, `fetch`, XHR, EventSource, a preconnect and a WebSocket all reach it, and nothing is bypassed, loopback included. An `https:` or WebSocket connection is a CONNECT tunnel, so TLS and HTTP/2 stay between the browser and the site; an `http:` request is passed on byte for byte with the request line a direct request has. WebRTC is set to send no UDP around the proxy. With `HTTPS_PROXY` set, the guard asks that proxy, with the guard a proxied request has. A refused request ends without an answer; the render keeps it in `RenderDiagnostics.blockedRequests`, apart from the failed requests, and a host that could not be reached is reported under the error a browser connecting by itself gives.

`policyForTarget()` sets `guardRenders` in `strict` mode, so `seomator mcp` renders under its policy, and in `auto` mode only when `SEOMATOR_RENDER_GUARD=1`. It is not the default there because HTTP/3 does not pass a proxy: a site whose DNS record offers HTTP/3 is rendered over HTTP/2, a round trip later to its first byte, and its Core Web Vitals would read differently from one release to the next (measured: TTFB 199 ms without the guard, 278 ms with it, on a site 72 ms away; unchanged over HTTP/2 and HTTP/1.1). WebTransport, which is HTTP/3 only, is not carried either. Without the variable a `--render` run on the CLI, the dashboard or the desktop app can still reach a private address that a page loads a resource from. [The variable](./configuration.md#browser-renders-and-private-addresses).

## The rule system

```
 src/rules/<category>/<rule>.ts    defineRule({ id, name, description, category, weight, run })
            |                        checks every field; weight must be 0 to 100
            v
 src/rules/<category>/index.ts     registerRule(rule), once per rule
            |                        a duplicate id throws at import time
            v
 src/rules/loader.ts               static import of all 20 category index files
            |                        importing a file is what registers its rules
            v
 src/rules/registry.ts             Map of id -> rule; getRulesByCategory(), getRuleById()
            |
            v
 RuleRunner.runCategories()        each category's rules, filtered by isRuleEnabled()
```

A rule is a plain object with a `run(context, options)` function, where `options` are the defaults the rule declares with any `rule_options` from `seomator.toml` laid over them. The context always carries the URL, the served HTML and its Cheerio DOM, headers, status, response time, Core Web Vitals (possibly empty) and the extracted links, images, figures, inline SVGs and picture elements. Other inputs are present only when the run produced them: robots.txt and sitemap data, the redirect chain, the external link answers, the rendered DOM, render diagnostics, asset data, probe results, code coverage, the mobile DOM, and in a crawl the site graph. A rule returns `pass` (100), `warn` (50), `fail` (0) or `notMeasured` through the helpers in `src/rules/define-rule.ts`. [SEO Audit Rules](./SEO-AUDIT-RULES.md) lists all 425 rules.

`[rules] enable` and `[rules] disable` in `seomator.toml` hold rule id patterns, where `*` matches any run of characters. A rule runs when it matches an enable pattern (an empty list enables everything) and no disable pattern. Disable wins. `src/rules/pattern-matcher.ts` holds the logic, and [Configuration](./configuration.md) documents the keys.

**Trade-off: registration by import.** Adding a rule takes a file and one `registerRule()` call, and the registry becomes the single source of the rule count: the CLI's help text, the package's `getRuleCount()` and `npm run check:docs` all read it. The cost is that the coupling is invisible. A rule file that is never imported never runs, and no type error says so. All rules load at start-up through static imports, even for a `-c core` run; `loadAllRules()` is kept for API compatibility and does nothing. In exchange there is no module lookup at run time that could fail.

**Cross-page questions** are answered from **the site graph** (`SiteContext`, built by the crawler after the crawl). It is complete and shared by reference with every page: inbound and outbound links, click depth, how each URL was discovered, and a per-page record of status, canonical, indexability and content fingerprints. Every page sees the whole site, so a verdict never depends on the order pages were audited in. Groups such as "pages with this title" and the near-duplicate analysis are computed once per site from it and memoised on the `SiteContext` (`src/site/groups.ts`). Rules hold no state of their own between pages; there is no registry to reset between audits. A rule reads another page's status through `pageStatus()` or `pageOutcome()`, never `SitePageInfo.statusCode`: those fold a timed-out or rate-limited page into "unknown" so it is never read as broken, and a test fails on a direct read. A rule that needs the whole sitemap checks `sitemapComplete`: the loader records every sitemap it could not fetch or parse, the URLs past 50,000, and the sitemaps a limit kept it from reading.

A single-page audit has no site graph, so `core-title-unique` and the other cross-page rules report not measured and point to `--crawl`.

**Requests other than pages** go through one `UrlService` per run (`src/net/url-service.ts`, on `context.urls`), and like page fetches through `netFetch()` and the run's network policy. Each distinct request (URL, method, redirect mode, headers, byte range) is made once, whichever page or rule asks: robots.txt, the 404 probe, GEO well-known files and a link every page carries are one request per run, not one per page. The service limits requests globally (`[external_links] concurrency`) and per host (`crawler.per_host_concurrency`), backs off on 429 and 503 as a crawl does, and keeps settled external link statuses, each with the URL the link ends at, in the link cache. A stored status is used only where the run's network policy would let the request itself through. Before rules run, the auditor checks every unique external link of the run once (`src/site/external-links.ts`); `links-external-valid` and `links-external-redirect` only read the answers. With `[external_links] enabled = false` it marks every page so, and nothing on the run requests an external URL. A rule called on its own, as in tests, gets a fresh service through `urlServiceFor()`.

**The certificate** is read by the same service. `fetch` verifies it but never shows it, so `UrlService.certificate()` makes one TLS handshake per host and run (`src/net/tls.ts`), inside the host's request limits, with the run's timeout and cancellation and the network guard's own resolver, and closes the connection without sending a request. The auditor puts the reading, or the reason there is none, on `context.tls` of every page the host served; pages scored during a crawl wait for it once. Verification is off for that one connection so that a bad certificate can be read and reported; page requests verify as always. Nothing is read when `security-ssl-expiry` and `security-ssl-protocol` are both off.

## Scoring

```
 rule result     pass 100 | warn 50 | fail 0 | not-measured: weight 0
                 advisory rule: reported, left out of the average
       |  x rule weight (1 to 25 across the registry)
       v
 category score  = sum(score x weight) / sum(weight)       every scored result, every page
       |  x category weight (they add up to 100)
       v
 overall score   = sum(category x weight) / sum(weights of the categories that ran)
       |
       v
 score caps      = the lowest ceiling below the average, if any condition holds
```

Every step rounds to a whole number. A rule's weight sets how far it moves its category: `core-title-present` carries 25, `core-title-unique` 5. The category weights are core 11, perf 10, links 8, images 8, security 8, a11y 7, technical 7, crawl 5, schema 5, content 5, js 5, social 3, eeat 3, url 3, redirect 3, mobile 2, i18n 2, htmlval 2, geo 2 and legal 1. `validateCategoryWeights()` in `src/categories/index.ts` can confirm they add up to 100, but nothing calls it during a run: the overall score divides by the weights of the categories that actually ran, so a filtered audit still lands between 0 and 100. The verdict bands in `src/scoring/verdict.ts` (A at 90, B at 80, C at 70, D at 50, F below) are shared by every surface.

**Unmeasured means weight 0.** A check that could not take a reading returns `notMeasured()`: status `not-measured`, weight 0. It appears in every report, so the gap is visible, but it adds nothing to either side of an average and is counted apart from passes, warnings and failures. Earlier versions recorded it as a warning, which produced category rows reading "score 100, 13 warnings": a score that excluded the very rules the count advertised. Stored audits from those versions still read correctly; [Storage Architecture](./STORAGE-ARCHITECTURE.md#table-audit_results) lists the three encodings.

**Advisory rules are reported, not scored.** A rule declared `advisory: true` runs on every page and its findings appear in every report (JSON marks each result `advisory: true`; the dashboard and the desktop app show a chip), but `calculateCategoryScore()` skips its results and the category counts them in `advisoryCount`, apart from passes, warnings and failures. New rules start advisory and are promoted once their verdicts have been checked on real sites, so a new check can be read before it can move anyone's score. A rule that also declares `informational: true` is a note for good (`core-canonical-loop`, `core-canonical-header`, and the hints no search engine scores: `core-title-length`, `core-description-length`, `perf-js-file-size`, `perf-inline-css-size`, `security-x-content-type-options`, `security-x-frame-options`, `security-external-links`): `explain` and the report chips say it is never counted, instead of "not counted yet".

**Trade-off.** Leaving unmeasured checks out keeps a score honest about what was seen, but two scores then cover different sets of checks. A run without `--render` leaves dozens of checks unmeasured that a browser run grades. The score is still correct for what it measured, and it is not comparable with a browser run. That is the reason for the run profile.

**`SCORING_VERSION`** in `src/scoring/scoring.ts` covers the other way two scores can differ while the site stays the same: a change to the model. It names the scoring model, not the package version, and is bumped whenever weights, arithmetic or a rule's verdicts change:

| Version | Introduced | Change |
|---|---|---|
| 1 | Through 4.1.0 | The original model. |
| 2 | 5.0.0 | The five core presence checks (title, description, h1, viewport, canonical) were raised from weight 1. A blank document had scored 84. |
| 3 | 6.0.0 | Page-level score caps. |
| 4 | 7.0.0 | A crawl is capped when its start page cannot be indexed. |
| 5 | 8.0.0 | Soft-404, duplicate, external-link, share-image-size and rendered accessibility verdicts changed; a crashed check is not measured; advisory rules are reported but not scored. |
| 6 | Not released | Rules that flagged correct pages were fixed; a canonicalized page and a canonical header mismatch became advisory notes; findings two rules scored are scored once; `<head>` is read as a browser builds it and share tags count only there; `perf-http2` is not measured without a render. |
| 7 | Not released | A crawl lands where its start URL lands (`www.` or `https`) and reads that origin's robots.txt once per run; a page compares itself under the URL that served it; a redirect loop is scored on the looping URL instead of ending the crawl; canonical, hreflang and sitemap targets are judged against robots.txt as Googlebot reads it; the URL checks read hrefs as written; a crawl requests the form a page linked and checks the other forms, checks the sitemap URLs it did not reach, and crawls hreflang and rel=next/prev targets. |
| 8 | Not released | With a render, `perf-lcp-hints` and `perf-lazy-above-fold` judge the LCP element the page reported; with a phone render, `mobile-font-size`, `mobile-horizontal-scroll` and `a11y-touch-targets` measure the page as a phone displays it. Runs without a render score as in 7. |
| 9 | Not released | With a render, `perf-http2` judges the protocol the site's own static files arrived over, `perf-minify-css` and `perf-minify-js` judge external files from their text, `perf-asset-compression` sizes files by what the browser decoded, and `perf-asset-cache-policy` reads `Expires`. Runs without a render score as in 7. |
| 10 | Not released | Thresholds and severities follow public sources: title and description length, inline script and style size, `X-Content-Type-Options`, `X-Frame-Options` and `target="_blank"` links are advisory; time to first byte is scored once on web.dev's 800/1800 ms; HSTS is not measured on HTTP pages; onclick anchors with a crawlable href pass; an instant meta refresh or `Refresh` header warns and a delayed one fails; a page with no Open Graph tags gets one finding. With a render, static files need a 30-day cache lifetime, and 16 accessibility rules score axe-core's verdict. |
| 11 | 9.0.0 | A crawl records a linked URL that redirects off the crawled host as a redirect, and no longer scores the other site's page it lands on or follows its links, asks whether http leads to https and `www.` to the bare name once for the site rather than for each page, and asks at most 50 pages for Markdown. `security-ssl-expiry` and `security-ssl-protocol` score the host's real certificate and TLS version instead of its HSTS header. The rules that compare pages with each other meet a page once, whatever URLs redirect to it. Rules checked against the live pages of four sites lost their false alarms, every image of a page is checked, six rules that could never fail were fixed or made advisory, and a defect several rules charged is charged by one. A crawled error page is judged by its answer alone, lazy-loaded images by their real files, and pages are read in the encoding they are written in. A category in which nothing could be measured is left out of the overall score. A share image that does not load is scored (`social-og-image-reachable`), and a broken internal link weighs 15 instead of 1. |
| 12 | 9.1.0 | Rules of every category corrected after a check on more than a hundred sites they had not been tuned on; `eeat-disclaimers` is advisory. By rule in the [changelog](../CHANGELOG.md) |

SEOmator 9.0 went from model 5 to 11 in the steps above. Models 6 to 10 were used in development and were never on npm, so an audit stored by a published version has model 5 or lower, 11 (9.0) or 12 (9.1). [Upgrading from 8.1 to 9.0](./upgrading-to-9.md) says what the whole change does to scores and gates.

The version is stored in each audit's run profile, and `compare` treats a different version, or one that was never recorded, as a material difference rather than a regression.

## Score caps

The problem is in the arithmetic. `core`, where the title and the indexing directives live, carries 11% of the weight, so even a zero there moves the overall score by at most eleven points. No change to individual rules can make an average say "this page cannot be found, so nothing else matters". A cap is the missing operator: while a condition holds, the overall score is held at or below a ceiling, and the result records which condition and what the average would have been.

| Cap | Ceiling | Condition |
|---|---|---|
| `noindex` | 20 | A robots meta tag (`robots` or `googlebot`) or X-Robots-Tag keeps the page out of Google's index |
| `robots-disallowed` | 20 | robots.txt blocks Googlebot from the page |
| `empty-page` | 30 | No `<title>` and fewer than 20 words of main content |
| `thin-content` | 49 | Fewer than 20 words of main content |
| `no-title` | 69 | No `<title>` |

The first two are **indexability** caps: the page is kept out of search. The other three are **content** caps, and at most one of them applies, the most specific. Every ceiling is below 70, so a capped audit fails a CI run at the default `fail_under` of 70.

How `src/scoring/score-caps.ts` applies them:

- **Facts come from the page, not from rule results.** Turning a rule off with `[rules] disable` cannot turn a cap off.
- **Title and content come from the rendered DOM** when the audit rendered the page, because that is what Google indexes. Directives come from the served HTML and headers, which Google reads before it decides to render. Header directives for other crawlers, such as `bingbot: noindex`, do not count.
- **An unrendered app shell gets no content cap.** A served page that is an empty `#root`, `#app`, `#__next`, `#__nuxt` or `#__svelte` mount reads as empty without a render, and Google does render it. A cap is most costly when it is wrong in that direction.
- **Only binding caps are recorded.** A ceiling above the page's average changed nothing, so it is not listed. Category scores are never changed.
- **A single-page audit is capped by its own page.** A crawl is capped by its **start page only, and by indexability only.** A site-wide block, such as noindex shipped from staging or `Disallow: /`, always reaches the start page, while a page kept out of search on purpose (a login or thank-you page) is almost never the start page. Content is already scored on every page.
- **`--staging`** (on `audit` and `analyze`) waives the indexability caps and keeps the content caps. The waived caps are reported as `waivedCaps`, a list of what to lift at launch, and a staging crawl also ignores robots.txt so that a `Disallow: /` staging site can be crawled at all.

The JSON report records the cap next to the score. On a local three-page test site whose home page is noindex, `seomator audit <url> --crawl -m 3 --format json` printed:

```json
"overallScore": 20,
"scoreCap": {
  "uncappedScore": 86,
  "caps": [
    {
      "id": "noindex",
      "ceiling": 20,
      "reason": "A noindex directive (robots meta tag or X-Robots-Tag) keeps the start page (http://127.0.0.1:49258/) out of Google's index. On a staging site that is expected: audit it with --staging."
    }
  ]
}
```

With `--staging` the same crawl scored 86 and listed the cap under `waivedCaps`, and it exited 0 instead of 1. Every report format shows the cap. The terminal, Markdown and HTML reports print `Capped from 86, the category average:` followed by each reason, with how to fix it where the cap has advice of its own, and `--format llm` emits a `<score-cap>` element, with that advice in a `<fix>`. Waived caps follow under `Waived for staging, would cap the score in production:`, or in a `<waived-caps>` element for `--format llm`.

**Alternatives considered.**

- *Raise the weights of the indexing and title rules.* Rejected because of the 11% ceiling described above.
- *Leave crawls uncapped.* This was 6.0.0. A five-page site that was noindex on every page scored 20 in a single-page audit and 92 in a crawl, and one behind `Disallow: /` crawled to 93. Those are the two common launch accidents, and the mode meant to check a whole site missed both.
- *Cap a crawl on any noindex page.* Rejected: it would mark down every site that has a login page.
- *A soft-404 cap.* Rejected: the soft-404 heuristic fires on the word "error" in a title.

**Trade-off.** A cap overrides arithmetic people can otherwise check by hand. The `scoreCap` record keeps the uncapped average next to the capped score so that no surface shows a capped score without its reason. The audits database keeps that record too, in `audits.extras_json`, so a stored audit viewed later still has it.

## Crawl mode

```
 seomator audit https://example.com --crawl -m 50
        |
        v
 network policy for the run (see The network guard)
        |
        v
 robots.txt and sitemaps fetched once by the Auditor, shared with every page
        |
        v
 Crawler   src/crawler/crawler.ts
   reads robots.txt again: the group for its own user agent, and Crawl-delay
   queue: first in, first out (so breadth-first)  <-----------------------------+
     |   --concurrency workers; stop at -m pages or at the time limit           |
     |     (--max-duration, [crawler] max_duration_s): fetched pages are kept   |
     |                                                                          |
     |   before each request, wait for a turn ([crawler] keys):                 |
     |     delay_ms               gap between the starts of any two requests    |
     |     per_host_delay_ms      gap between two requests to one host, or the  |
     |                            site's Crawl-delay when longer (10 s cap; off |
     |                            with --ignore-crawl-delay or                  |
     |                            respect_crawl_delay = false)                  |
     |     per_host_concurrency   most requests in flight to one host           |
     |     and any pause the host asked for (429 or 503, below)                 |
     v                                                                          |
   fetch                                                                        |
     |   429 or 503: pause the host for Retry-After (max_retry_after_ms cap)    |
     |     or 5 s doubling to 60 s; requeue the page, 3 retries, then record    |
     |     it rate-limited (the start page: AuditError 'rate-limited');         |
     |     every second backoff in a row lengthens the host's delay for the run |
     |   10 failed pages in a row on one host (error, 5xx, rate-limited):       |
     |     give the host up; its queued pages are recorded as not fetched       |
     v                                                                          |
   optional browser render -> AuditContext                                      |
     |                                                                          |
     +-- internal links on the same host, plus canonical targets ---------------+
           skipped: nofollow, non-HTML extensions, URL filter,
                    robots.txt for the crawler's own user agent
        |
        v
 buildSiteContext()   inbound and outbound links, click depth, discovery
                      sources (entry, link, canonical, redirect, sitemap)
        |
        v
 auditPages()         external links checked once, then every page through every
                      rule, four pages at a time, merged in page order
        |
        v
 category scores over every rule-page result -> overall -> start-page caps
        |
        v
 Link Score per page (src/site/link-score.ts): a metric, changes no score
```

The crawl finishes before any rule runs. That is what lets every page see the complete site graph: inbound links, orphans and click depth are only known once the crawl is over. The price is memory, because every page's context, DOM included, is held until the audit ends.

Some choices about scope, most of them explained in comments in `src/crawler/` (`crawler.ts`, `link-discovery.ts`, `page-queue.ts`) and the files of `src/audit/`:

- **Canonical targets are queued**, a deliberate small widening of scope: a canonical is a strong page-equivalence signal, and without it the "reachable only through a canonical" checks could never fire. Redirect targets are recorded as discovered but not queued, since the fetch already followed them.
- **hreflang and rel=next/prev targets are queued after links.** Same-host targets of `<link rel="alternate" hreflang>` and `<link rel="next">` / `rel="prev"` are recorded as discovered (`hreflang`, `pagination`) and wait in a side queue. They are released, ahead of any deeper URL, only when no URL found by a link at their depth or above is queued or being fetched, so a page's links get the page slots first whichever page answered first. URL patterns and robots.txt apply to them as to links.
- **Sitemap URLs are marked as discovered but never queued.** Queuing them would let a large sitemap take over the crawl. `audit --crawl` checks the first response of up to 500 of them (or `max_pages`) after the pages instead, and keeps the answers apart from the pages (`site.sitemapStatusByUrl`).
- **Depth is the shortest path over followed links.** While the crawl runs, the depth noted when a URL is first found only orders the queue. Once every link is known, the site graph counts the clicks again: a URL that redirects is as far as the page it leads to, and a page that only an hreflang, a rel=next, a canonical or the sitemap names has no depth.
- **The crawler obeys robots.txt for its own user agent** (`SEOmatorBot` by default, `[crawler] user_agent`), while the `robots-disallowed` cap reads the Googlebot group. `[crawler] respect_robots = false` or `--staging` turns the crawler's check off. A disallowed URL an audited page links to is not read, but the link checks ask for its status (HEAD, then GET when the HEAD gets an error).

With `--render`, the browser render in a crawl measures Core Web Vitals and captures the rendered DOM for every page. It does not do the mobile render or the synthetic interaction; `--mobile` and `--simulate-interaction` apply to single-page audits.

**Politeness.** A crawl should not be the reason a site slows down or starts refusing requests. Each worker reserves its start time before it waits, so `delay_ms` and `per_host_delay_ms` hold at any `--concurrency` instead of every worker reading the same "last request" time and starting together. Once a site's robots.txt has a `Crawl-delay`, or `per_host_delay_ms` is raised above its default, every other request to that host waits in the same queue: sitemaps, status checks, link and image checks and what the rules ask, during the crawl and after it (`Crawler.pace`, given to `UrlService`). The start page before robots.txt, a redirect's next hop and what a browser loads do not wait. A 429 or 503 is the site asking for fewer requests, not a finding: the page is retried after the wait, and a page still refused after three retries is recorded as rate-limited, not scored, and never read as broken by a cross-page rule. The CLI's defaults are `delay_ms = 100`, `per_host_delay_ms = 200`, `per_host_concurrency = 2`, `max_retry_after_ms = 120000` and `max_duration_s = 0` (no time limit). The dashboard and the desktop app do not read `seomator.toml`: their crawls honour Crawl-delay and back off the same way, but add no fixed delay and no per-host limit below the run's concurrency. Every `AuditSession` run (dashboard, desktop, MCP) stops requesting pages after an hour unless told otherwise, and `seomator mcp` refuses a crawl with `crawl-too-slow` before it starts when the site's Crawl-delay would make it outlast that limit.

**Completed with gaps.** Rate-limited pages, failed pages, and pages that a given-up host, the time limit or the heap limit left unfetched are counted, not hidden. The result's `coverage` records attempted, measured, rate-limited, failed and not-fetched pages, `completionState` becomes `completed-with-gaps`, `extras.crawl` names the hosts, and `--min-coverage` turns too little coverage into exit 1.

**Memory.** A crawl keeps every page until scoring ends, and a parsed page (cheerio over parse5) costs 7 to 10 MB of heap for a 400 KB document. Once the crawl has read a page's links, canonical and annotations, and taken its site-graph record, `parkPage()` (`src/crawler/park.ts`) keeps the HTML, and the rendered HTML when there is one, gzipped (about 0.2 MB) and drops the parsed documents: `html`, `$`, `renderedHtml` and `rendered$` become getters that decompress and parse on first read. The page's lists (links, images, inline SVGs and the like) are kept the same way once they hold eight entries, since a page with hundreds of inline SVGs otherwise keeps more in its lists than in its HTML. Compressed bytes are copied out of zlib's 64 KB output block (`src/shared/gzip-exact.ts`), which a small result would otherwise keep whole. The scoring worker opens a page, runs its rules and custom checks, reads the start page's facts for the score cap while it is open, and releases it, so at most four parsed pages are alive. parse5 stays the parser: the head-source rules depend on its browser-like tree repair, and a test runs every rule on every rule-test HTML fixture, plain and parked, and compares the results. `seomator analyze` parks each stored page as it reads it. A crawl that still nears the heap limit stops starting pages and scores what it fetched, recorded as `extras.crawl.stoppedByMemory`. The guard (`src/crawler/heap.ts`) reads what V8's old generation (every heap space but the young generation's) kept after its last full collection, from a `v8.GCProfiler` that runs while the crawl's queue does, or its current use before the first one. Garbage does not count: each parked page leaves its parsed document behind, and in a crawl of 1,000 heavy pages the current use read up to 1,704 MiB with 86 MiB live. The guard adds what the end of the run will need for the pages fetched or in flight: 0.1 MB a page, or 0.04 MB a page and 256 bytes for each link on them when that is more, since the site graph holds an edge per link; once that passes 85% of the old generation's limit, after the start page, no worker starts another page. V8 does not report that limit: it is `--max-old-space-size` when given, otherwise `heap_size_limit` less the young generation's reservation (3/67 of it, at most 192 MiB). The other 15% is left for scoring's working set, four parsed pages at a time, and for what the heap gained since the last full collection; V8 runs those more often as the heap nears its limit.

**Pages that leave the host.** A linked URL whose redirects end on another host lands on another site's page. Hosts are compared by name against the host the crawl settled on, with its `www.` form and bare name counted as one site, as the landing and the request pool count them. The crawl records the redirect (`coverage.offHost`, and a site-graph record with its first hop's 3xx and `offHost`), and neither renders, scores nor reads that page for links. Such a URL still uses one of the crawl's `max_pages`, since only the request shows where it lands. The start page is never one: where it lands decides the crawl's host, as above.

**Files that are not pages.** A linked URL can answer with JSON, a feed, plain text or an image. `isHtmlAnswer()` (`src/crawler/html-answer.ts`) reads the `Content-Type` and how the body starts, so HTML sent as `text/plain` or `application/json` is still a page whose header is the finding. A file is recorded with its status, type and size (`coverage.notHtml`, state `not-html`), and is not rendered, scored or read for links; it uses one of `max_pages`. An answer of 4xx or 5xx is an error page whatever it holds, and a start URL that is a file still ends the run as `non-html`.

**Request pools and phases.** The run's `UrlService` gives the audited host (its bare name and `www.` form counted as one) a pool of its own, sized like the crawl's per-host limit (the smaller of `concurrency` and `per_host_concurrency`); every other host shares the external pool (`[external_links] concurrency`) and its per-host slots. Before scoring, the status of every internal link target the crawl did not already fetch or check is asked once in that pool, beside the external link checks and the image checks (`src/site/image-checks.ts`: each unique image once, those past a page's first 20 spaced like page requests and within the budget of `images-broken`'s options; images on other hosts are asked during the crawl by `EarlyImageChecks`, fed by `onPageReady`, and only what it did not reach is left for this step. The site's own images wait, because the page fetches use the turns its limits give). When the images are done, each script, stylesheet and image that is no `<img>`, and that no browser loaded, is asked once (`src/site/file-checks.ts`, `src/audit/run-files.ts`): a GET whose body is counted and not kept, because most servers state no length for a file they compress; a picture gets a HEAD, and a GET when that is refused or names no size. The files on most pages come first. Every host, the site's or another, is asked at the speed of its slots (`UrlService.requestsAtOnce`), the crawl's hosts under their Crawl-delay, others with a gap only when `per_host_delay_ms` is above its default. The whole part has one time limit, 30 seconds or half of the `crawl` phase when that is more (a tenth for a host that has answered nothing), inside `--max-duration`, besides `max_per_page` and `max_urls` of `images-broken`. `FileHost` (`src/site/file-hosts.ts`) decides per host: three files in a row without an answer end its requests, and a 429 brings a pause, one file as a probe, then half as many at once, rising again as it answers, with two pauses in a row at most. These requests are sent with `refusedAtOnce`: the service returns their 429 or 503 at once and notes no pause or gap for the host, so that the rules' own requests afterwards do not wait. A request takes 10 seconds at most. Under `--max-duration`, a pause that a 429 or 503 brings to any other check ends where a gap does, one more limit after the first. `coverage.filesNotAsked` counts what was left out, `filesHostStopped` the part of it on hosts left alone, and `filesNotListed` what pages loaded past the 500 resources a render records. Redirects are followed one address at a time, and robots.txt is asked at each. They skip what robots.txt disallows on the site and, with `[external_links] enabled = false`, other sites. `context.fileCheck` holds the answers for the rules, images included. `extras.crawl.phases` records the time and the HTTP requests started by each part: `crawl`, `ownLinkChecks`, `externalChecks`, `imageChecks`, `fileChecks` and `scoring` (counted in `netFetch()` per part through `countRequests()`, so a request that followed redirects counts once; `crawl` includes the start URL's redirect trace `pinEntryRedirects()` makes for a local site; a render's own requests are not counted).

A category's score in a crawl is the weighted average over every rule result from every page, so a rule that fails on 3 of 50 pages pulls the category down in proportion instead of deciding it. A page that failed to load stays in the site graph, so sitemap checks can see it, and is skipped by the rules. A crawl that finds no page at all fails with `no-pages`.

**Flags and config.** For `seomator audit`, `-m`, `--concurrency` and `--timeout` override `[crawler] max_pages`, `concurrency` and `timeout_ms` only when typed (`getOptionValueSource() === 'cli'`); otherwise the config file's values apply. `--max-duration` overrides `max_duration_s`, `--min-coverage` overrides `[ci] min_coverage`, and `--ignore-crawl-delay` turns `respect_crawl_delay` off for one run.

**Replaying a stored crawl.** `seomator crawl` fetches with the same `[crawler]` politeness settings and network policy as `audit --crawl` (`crawlerOptionsFor()` and `crawlSite()` in `src/commands/crawl.ts`), saves pages to `.seomator/crawls/<id>.jsonl`, one JSON record per line (a header, one record per page, and the totals last), and `seomator analyze` reads that file one page at a time, parking each page, and replays it through the same `auditPages()`. No string holds more than one page, so a crawl past V8's longest string (about 512 MB) reads as easily as a small one; crawls stored before as one `<id>.json` document are still read. The replay runs under the network policy an audit of that site would have. A replay has no site graph, robots.txt or sitemap data, so the checks that need those inputs have nothing to read. It caps on the start page's noindex only, since robots.txt is not stored with a crawl, and it takes the first stored page as the start page because the crawler records the entry before it queues a link.

## Link Score

A crawl also measures which pages the site's own links favour. After the pages are scored, `computeLinkScores()` in `src/site/link-score.ts` runs PageRank over the site graph:

```
 nodes     crawled pages that answered 200 and were not rate-limited, each under
           the URL its recorded redirects end at, so an alias adds no node
 edges     every internal link from one node to another, self-links left out
             canonicalised page   -> one link to its canonical; its own links ignored
             nofollow link        -> counts in the page's out-degree, passes nothing
             link to a non-node   -> dropped
             no links left        -> the page's rank spread evenly over every page
 iterate   damping 0.85, every page starting at 1/n, until the total change
           is below 1e-6 or after 50 rounds
 rescale   100 x ln(rank / floor) / ln(best / floor), floor = 0.15 / n,
           clamped to 0..100, one decimal
```

`floor` is the rank of a page that only PageRank's random jump reaches, so that page scores 0 and the best-linked page scores 100. When every page has the same rank, or the crawl has one page, every page scores 100. The scale is relative to one crawl: 100 means the best-linked page of that crawl, not a property of the page.

**A metric, not a rule.** No rule reads it, and it changes no score, cap or gate. It answers a different question from the findings: not "what is wrong" but "where does the internal linking send its weight".

**Where it is kept and shown.** The result carries every page's score in `extras.linkScores`, by the page's address as the crawl asked for it (`/de/`, not its key `/de`), and a summary in `extras.linkScoreSummary`: the ten best-linked pages and the ten weakest pages a search engine would index (200, not noindex, not blocked by robots.txt, no canonical pointing elsewhere, not a later page of a series), leaving out pages already in the top ten or scoring as high as the best. `saveAuditToDatabase()` writes the per-page scores to their own table, `audit_link_scores`, in the same transaction as the audit, because one row per page is too much for `audits.extras_json`; the summary stays in `extras_json`, and `getAuditDetail()` in `src/dashboard/queries.ts` puts the two back together. The terminal, Markdown and HTML reports and `--format llm` (a `<link-score>` element) print the summary when the crawl has more than one page; JSON carries both fields; the dashboard and the desktop app list "Pages by Link Score" in an audit's site section from five pages up. Only a live crawl has Link Scores: a single-page audit and an `analyze` replay have no site graph.

## Saving and comparing

When the audit is done, the result goes to the reporters (`src/reporters/`: console, JSON, HTML, Markdown and LLM) and, unless `--no-save` or `[output] save = false`, to `saveAuditToDatabase()`. One transaction writes the audit row, its categories, one row per rule per page, a crawl's Link Scores, the values custom extractions pulled from each page, and a comparison with the previous audit of the same domain. If storing fails, the CLI prints why and still prints the report.

The stored row carries a run profile: crawl mode, page limit, concurrency, Core Web Vitals, mobile parity, simulated interaction, categories, scoring version, rule filters, rule options, staging and timeout. The engine records its own part of the profile on the result, and `saveAuditToDatabase()` merges it beneath what the calling surface knows, so the scoring version and rule filters reach the database from every surface. `seomator compare` reads both profiles and reports any difference that can move a score on its own as "not a like-for-like comparison"; in that case `--fail-on-regression` does not fail. [Storage Architecture](./STORAGE-ARCHITECTURE.md) has the tables, the profile fields and the comparison rules.

## Related

- [Storage Architecture](./STORAGE-ARCHITECTURE.md): data locations, every table and column, the run profile and the `seomator db` commands.
- [SEO Audit Rules](./SEO-AUDIT-RULES.md): every rule with its id, weight and category.
- [Configuration](./configuration.md): `seomator.toml` keys, including `[crawler]`, `[ci]`, `[rules]` and `[output]`, and CLI options.
- [Web Dashboard](./WEB-DASHBOARD.md): `seomator serve`, its API and its security model.
- [Desktop App](./ELECTRON-APP.md): the Electron app built on the same engine and UI.
- [AI Agent Integration](./ai-agent-integration.md): driving audits from an agent, `seomator mcp` and its `--allow-private` and `--allow-host` options, and reading machine output.
- [Quickstart](./quickstart.md): install SEOmator and run a first audit.
- [Documentation index](./README.md): all SEOmator docs.
