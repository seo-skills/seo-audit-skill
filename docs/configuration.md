# Configuration

> **Type:** Reference

SEOmator takes its settings from a `seomator.toml` file in your project, two
optional JSON settings files, and command-line flags. This page lists every
`seomator.toml` key with its type, default, valid values and effect, which
command reads which key, the `seomator init` and `seomator config` commands,
and the flags that override keys. Three task recipes follow at the end, under
[How-to guides](#how-to-guides).

## Sources and precedence

A command that reads configuration merges these sources in order. A later
source overrides an earlier one.

| Order | Source | Location | Written by |
|---|---|---|---|
| 1 | Built-in defaults | The code | - |
| 2 | Global settings | `$SEOMATOR_HOME/settings.json`, or `~/.seomator/settings.json` when `SEOMATOR_HOME` is not set | `seomator config <key> <value> --global` |
| 3 | Project file | The first `seomator.toml` found walking up from the current directory. The walk ends at your home directory, which is checked, or at the filesystem root, which is not. | `seomator init`, or by hand |
| 4 | Local settings | `.seomator/settings.json` in the current directory | `seomator config <key> <value>` |
| 5 | Flags | See [Flags that override keys](#flags-that-override-keys) | - |

- Only one `seomator.toml` is read. A file in a parent directory is not merged
  with one below it.
- `seomator audit --config <path>` reads the named file instead of searching.
  Global and local settings still apply. A path that does not exist stops the
  audit with exit code 2 and error code `config`. `analyze`, `mcp` and
  `config validate` accept `--config` too; no other command does.
- Tables merge key by key. Any other value, a list included, replaces the
  earlier one whole: an `exclude` list in local settings replaces the list in
  `seomator.toml`.
- A settings file that is not valid JSON is not used, and every command that
  reads configuration says so in a warning that names the file. An empty file
  counts as no settings.
- `.seomator/settings.json` and `[output] path` are relative to the current
  directory, not to the directory that holds `seomator.toml`.
- `seomator config validate`, `audit`, `analyze` and `mcp` check types and
  ranges, and an error stops a run before its first request. `crawl` uses
  whatever it reads.
- A key that does not exist has no effect and does not stop a run. Every
  command that reads the file warns about it once on stderr, with the key, the
  file and the key you probably meant, and JSON reports list it in `warnings`:
  `Config warning: crawler.max_pagez: unknown key, so it has no effect. Did you mean "crawler.max_pages"? (/path/to/seomator.toml)`.
  Under `[ci]` and `[rules.override]` it is an error instead, because there a
  typo would turn a gate off.
- A TOML syntax error stops every command that parses the file, with exit code
  2, error code `config-syntax` and one line that says where:
  `Failed to parse /path/to/seomator.toml at line 4, column 13: Unexpected character, ...`.
  JSON errors add `details.file`, `details.line` and `details.column`.
  `config path` does not parse the file and still works.
- Requests also follow the proxy variables of the environment: see
  [Proxy](#proxy).

## Which commands read it

| Command | Reads |
|---|---|
| `seomator audit` | `[project] name`, `[crawler]`, `[rules]` (with `[rules.override]`), `[rule_options]`, `[external_links]`, `[custom]`, `[ci]`, `[output]`, `[storage]`. A single-page audit uses `user_agent`, `timeout_ms`, `render_timeout_ms`, `max_retry_after_ms` and `per_host_concurrency` from `[crawler]`; the other `[crawler]` keys apply with `--crawl`. `-m`, `--concurrency` and `--timeout` override `max_pages`, `concurrency` and `timeout_ms` only when typed: see [Flags and [crawler]](#flags-and-crawler). |
| `seomator crawl` | `[project] name`, and from `[crawler]`: `max_pages`, `concurrency`, `timeout_ms`, `delay_ms`, `per_host_delay_ms`, `per_host_concurrency`, `respect_crawl_delay`, `max_retry_after_ms`, `max_duration_s`, `respect_robots`, `user_agent`, `include`, `exclude`, `drop_query_prefixes` and `allow_query_params`. `-m` replaces `max_pages` only when you pass it. |
| `seomator analyze` | `[rules]` (with `[rules.override]`), `[rule_options]`, `[external_links]`, `[custom]`, `[ci]` and `[output] save` and `include_passed`, from `--config <path>` or the `seomator.toml` the search finds. It takes the project name from the stored crawl and ignores `[output] format` and `path` (use `--json`). It fetches no pages, so `[crawler]` has no effect; external links are still checked. |
| `seomator mcp` | At the start of every run, from `--config <path>` or the `seomator.toml` the search finds from the server's working directory: `[rules]` (with `[rules.override]`, whose `priority` is applied to stored audits; `fail_ci` does nothing, as MCP has no exit code), `[rule_options]`, `[external_links]`, `[custom]`, `[output] save`, `[storage]`, and from `[crawler]` every implemented key except `max_pages`, `concurrency` and `max_duration_s`. Those three come from the `audit_url` arguments instead: `maxPages` (default 10), a fixed concurrency of 3, and `maxDurationS` (default 3600). It does not read `[ci]` or `[output] format` and `path`. |
| `seomator config` | All sources. |
| `seomator serve` and the desktop app | At the start of every run, from `serve --config <path>` or the `seomator.toml` the search finds from the folder `serve` was started in; in the desktop app, from the file chosen in the form: `[rules]` (with `[rules.override]`, whose `fail_ci` does nothing), `[rule_options]`, `[external_links]`, `[custom]`, `[storage]` and `[crawler]`. What the run form shows (pages, concurrency, timeout, time limit, hosts) comes before the same keys of the file, and the file's are held to the dashboard's limits. With no file and nothing set, a run keeps its own defaults: no delay between requests and no cached link answers. See [Use a project's settings](./WEB-DASHBOARD.md#use-a-projects-settings). |
| `seomator report`, `compare`, `db`, `explain`, `self doctor` | Nothing. `self doctor` reports only whether `seomator.toml` exists in the current directory. |

### Flags and [crawler]

`-m`, `--concurrency` and `--timeout` override `crawler.max_pages`,
`crawler.concurrency` and `crawler.timeout_ms` only when you type them. Without
the flag, `audit` uses the value from `seomator.toml` or a settings file, and
the built-in default (10 pages, concurrency 3, 30000 ms) when neither sets it.

The `Config:` line of the `audit` console banner names the `seomator.toml` in
use, whether it came from `--config` or the search.

## seomator.toml keys

"Valid values" are what `seomator config validate` enforces. A value outside
them is an error, which makes `config validate` exit 2 and stops `audit` and
`analyze` before they make a request (exit 2, error code `config`). A warning leaves the
file valid. Defaults are the built-in defaults, which apply to every key you
leave out.

### [project]

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `name` | string | `""` | Any string | Project name stored with each audit and crawl. `seomator report` shows it, and `report --project <name>` filters on it. Empty is stored as `default`. |
| `domains` | list of strings | `[]` | Strings. Warning for an entry that does not look like a domain name. | None: read by no command. A crawl follows links on the start URL's hostname only, whatever this lists; to crawl more hosts, set `crawler.include_subdomains` or `crawler.hosts`. The key is accepted so existing files keep working, and `config validate` warns that it has no effect. |

### [crawler]

Except for `user_agent`, `timeout_ms`, `render_timeout_ms`,
`max_retry_after_ms` and `per_host_concurrency`, which every audit uses, these keys apply to crawls
only: `seomator crawl`, `seomator audit --crawl` and a `seomator mcp` crawl.
`mcp` takes `max_pages`, `concurrency` and `max_duration_s` from its own
arguments instead; see [Which commands read it](#which-commands-read-it).

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `max_pages` | integer | `10` | 1 to 10000. Warning above 5000. | Most URLs one crawl requests as pages. A URL that redirects, one that answers 4xx or 5xx and one that is a file (JSON, a feed) each use one, so a crawl of a site with many of them reads fewer pages than the limit; the coverage line says how many (see [Coverage](#rate-limits-crawl-delay-and-coverage)). Pages are found through links, canonical tags, and the same-host targets of `<link rel="alternate" hreflang>` and `<link rel="next">` / `rel="prev"`; those last two take the slots left once no page found by a link at their depth or above is waiting, so 30 alternates of the home page do not crowd out its navigation. It also caps the status checks of other linked forms of those pages (see [Query parameters](#query-parameters)) and of sitemap URLs the crawl did not reach (at most 500; see `check_sitemap_urls`). A typed `-m` overrides it. |
| `concurrency` | integer | `3` | 1 to 20. Warning above 10. | Pages a crawl fetches at the same time. A typed `--concurrency` overrides it. |
| `timeout_ms` | integer | `30000` | 1000 to 300000 | Timeout in milliseconds for each page request, for loading each page in the browser, and for the crawl's robots.txt request. A typed `--timeout` overrides it. |
| `render_timeout_ms` | integer | `60000` | 1000 to 600000 | Longest one page's browser render may take, in milliseconds: opening the tab, loading the page and every measurement after it. Closing the tab can add up to 5 s. The limit is never less than `timeout_ms` plus 10 s, whatever this says, so a page that loads just in time can still be measured. A page over it is scored from its HTML, its render checks are not measured, and the report's coverage names it (`Render: 1 page not measured, stopped at the time limit`). The `--mobile` render has its own limit of the same length. |
| `delay_ms` | integer | `100` | 0 to 60000 | Minimum gap in milliseconds between the starts of any two page requests. |
| `per_host_delay_ms` | integer | `200` | 0 to 60000 | Minimum gap in milliseconds between the starts of two page requests to one host. A crawl of one host goes at the larger of the two delays: 200 ms by default. In a crawl of several, each host has its own gap. Raised above 200, it also spaces the link, image, sitemap and rule requests to the hosts the crawl covers; at 200 or less those are held only by `per_host_concurrency`. |
| `respect_robots` | boolean | `true` | `true`, `false` | When `true`, a crawl does not follow URLs that robots.txt disallows for the configured user agent; it counts them in the report's coverage (`Robots.txt: 3 linked URLs not crawled`). The start URL is always fetched. A disallowed URL that an audited page links to is not read, but the link checks (`links-*`, such as `links-broken-internal`) still ask once what it answers: a HEAD, and a GET when the HEAD gets an error, since some servers refuse HEAD only. These requests keep the crawl's delays, and `[rules] disable = ["links-*"]` leaves them out. `audit --staging` crawls past robots.txt whatever this says. Either way robots.txt is requested once per run, from the origin the crawl settles on (the start URL's own, or the `www.` or `https` form it redirects to), and the checks that judge canonical, hreflang and sitemap targets read it as Googlebot does: `false` stops the crawl obeying the file, not the checks reporting what it says. A robots.txt that answers 4xx (other than 429) counts as absent and allows everything; a 429 is retried as the start page is, honouring `Retry-After` up to `max_retry_after_ms`; a 5xx, a 429 that never lifts, a timeout or a network error leaves the crawl running as if robots.txt were absent, and those target checks not measured (`could-not-verify`). The robots.txt score cap does not depend on this key: the cap always reads Googlebot's rules. |
| `user_agent` | string | `""` | Any string | `User-Agent` header on every request: pages, browser renders, robots.txt, sitemaps and the requests some rules make. It also picks the robots.txt group a crawl obeys: a group applies when its `User-agent` line is the start of a product token in the header (`SEOmator` matches `SEOmatorBot/9.0`; `bot` does not), the longest match wins, and `*` applies when none does. Empty means `SEOmatorBot/9.0 (+https://www.npmjs.com/package/@seomator/seo-audit)`. The `--mobile` render always sends an Android Chrome user agent that ends with this default. |
| `include` | list of strings | `[]` | Strings | Path patterns a crawl may follow. Empty means every path. See [URL patterns](#url-patterns). |
| `exclude` | list of strings | `[]` | Strings | Path patterns a crawl never follows. |
| `drop_query_prefixes` | list of strings | `["utm_", "gclid", "fbclid", "mc_", "_ga"]` | Strings | Query parameters whose names start with one of these are removed from each URL a crawl requests and from its page key. Ignored while `allow_query_params` is not empty. See [Query parameters](#query-parameters). |
| `allow_query_params` | list of strings | `[]` | Strings | When not empty, a crawl keeps only these query parameters and removes all others. |
| `per_host_concurrency` | integer | `2` | 1 to 5 | Most page requests in flight to one host at the same time. In a crawl of one host, the smaller of this and `concurrency` is how many pages load at once: 2 by default. The same number sizes the request pool for the site's own link checks, which run apart from the external ones. |
| `respect_crawl_delay` | boolean | `true` | `true`, `false` | When `true`, a crawl waits at least the `Crawl-delay` of the matching robots.txt group between the starts of two requests to that host, capped at 10 s. That holds for every request of the run, during the crawl and after it: pages, sitemaps, link and image checks, and what the rules ask. Each host the crawl covers has its own robots.txt and its own gap. Five things are not spaced: what is asked before robots.txt is read (the start page), the hop a redirect leads to, which follows at once, a certificate reading, a browser render (`--render`), which loads a page and its files as a browser does, and hosts the crawl only links to, whose robots.txt is not read. A single-page audit does not space its requests. `audit` prints how long the crawl may take before it starts. The estimate counts the pages and the status checks after them; link, image and rule requests come on top. A local 20-page site with `Crawl-delay: 1` took 86 s, 94 requests one at a time. `--ignore-crawl-delay` turns it off for one run, and `--staging` always ignores it. |
| `max_retry_after_ms` | integer | `120000` | 0 to 600000 | Longest a crawl waits on one `Retry-After` from a 429 or 503 before it asks again. A longer `Retry-After` is cut to this. |
| `max_duration_s` | integer | `0` | 0 to 86400 | Stop requesting pages after this many seconds and score the pages fetched so far. The rest are reported as not fetched. It limits the pages, not the whole run: the checks of links on those pages (external ones up to `links-external-valid`'s own `max_seconds`), what the rules ask, and scoring come after it. The requests for scripts and stylesheets end with it. `0` means no limit. A typed `--max-duration` overrides it. Part of the limit, at most half of it, is kept for the status checks that follow the pages (other linked forms and sitemap URLs). On a host that spaces its requests (`Crawl-delay`, a raised `per_host_delay_ms`, an HTTP 429), link, image and rule requests start after those, and go on for at most as long again; what is left then is reported as not verified. |
| `check_sitemap_urls` | boolean | `true` | `true`, `false` | When `true`, `audit --crawl` checks the first response of sitemap URLs the crawl did not reach, so a listed URL that answers 404, redirects or sends noindex in its `X-Robots-Tag` is reported even when no page links it. Only URLs on the crawl's origin that its URL patterns and robots.txt allow are checked, at most 500 or `max_pages`, whichever is smaller, one URL from each child sitemap in turn. Each check is a HEAD (a GET when the HEAD fails), each request spaced like page requests (`delay_ms`, `per_host_delay_ms`, `Crawl-delay`). The answers are statuses, not pages: they are never scored as pages and the URLs stay orphans. A single-page audit never checks them. `false` also turns `crawl_sitemap_urls` off. `--no-check-sitemap-urls` turns it off for one run. See [Sitemap URLs the crawl did not reach](#sitemap-urls-the-crawl-did-not-reach). |
| `crawl_sitemap_urls` | boolean | `true` | `true`, `false` | When `true`, `audit --crawl` audits the sitemap URLs no link led to as pages, with the slots of `max_pages` left once no linked page is waiting. `false` only checks their status, as `check_sitemap_urls` says. `--no-crawl-sitemap-urls` turns it off for one run. `seomator crawl` follows links only. |
| `include_subdomains` | boolean | `false` | `true`, `false` | When `true`, a crawl covers every host under the start URL's domain that its pages lead to. `--include-subdomains` turns it on for one run. See [Crawling several hosts](#crawling-several-hosts). |
| `hosts` | list of strings | `[]` | Host names, without a scheme or path; `*.example.com` is every host under it | Hosts a crawl covers besides the start host. `--hosts a,b` replaces it for one run. |
| `exclude_hosts` | list of strings | `[]` | As `hosts` | Hosts a crawl of several leaves out. The start host cannot be left out. `--exclude-hosts a,b` replaces it for one run. |
| `max_pages_per_host` | integer | `0` | 0 to 10000 | Most of `max_pages` one host may take in a crawl of several. `0` sets no limit of its own. `--max-pages-per-host` overrides it. |
| `phone_layout` | boolean | `false` | `true`, `false` | With `--render`, a crawl also lays each page out at a phone's width, in the tab already open, and measures its font size, horizontal scroll and tap targets. It adds about 34 ms a page on a local crawl, and on a page whose layout moves at that width the time its transitions take, one second at most. The page is not fetched as a phone: a site that serves phones other HTML needs a single-page `--mobile` audit. The desktop app has the same option in its form. `--phone-layout` turns it on for one run. |
| `breadth_first` | boolean | `true` | `true`, `false` | Not implemented. The queue is always breadth-first. |
| `follow_redirects` | boolean | `true` | `true`, `false` | Not implemented. Redirects are always followed. |
| `max_prefix_budget` | number | `0.25` | 0 to 1 | Not implemented. No prefix budget is applied. |

The three "Not implemented" keys are parsed and validated, and no code reads
them. Their defaults describe what the crawler does anyway. `config validate`
warns about each one you change, with a message that begins
`<key> is not implemented and has no effect`.

#### Rate limits, Crawl-delay and coverage

A crawl slows down when a site asks it to, and reports what it could not
fetch instead of scoring it.

- **429 and 503.** The page is asked for again, up to 3 more times. Each wait
  is the response's `Retry-After` (seconds or an HTTP date, cut to
  `max_retry_after_ms`), or 5 s doubling with jitter when there is none. While
  a host is backing off, no other request goes to it, and every second backoff
  in a row doubles that host's delay, up to 60 s.
  A 503 counts there once per URL: one page that is down keeps its own retries
  and waits, and the pages after it are not slowed. Every 429 counts.
  The added delay is halved each time the host answers 10 pages in a row, from
  5 s to none in four steps; the configured delays and `Crawl-delay` always
  stay. A 429 after that raises it again at once, and from then on each step
  down takes twice as many answers.
  The link, image and rule checks that follow the pages keep a gap too once the
  crawled host answers one of them 429: 0.6 s, doubled at each further 429, and
  taken off again in the same way.
- **A page that never clears** is recorded as rate-limited. It is not scored
  and no rule reports it as broken or missing; it counts against coverage
  instead. If it is the start page, the run stops with error code
  `rate-limited` and exit 2. A single-page `audit` retries the same way.
- **A page that gives no answer** (a timeout, a broken connection) is asked for
  once more after a second. When several fail in a row, only the first is; the
  others are asked once more when the rest of the crawl is over, if their host
  has answered since. The start page, of a single-page audit too, also gets its
  second request, and the run ends when that fails. No page is asked a third
  time, and none after the time limit.
- **A host that keeps failing.** After 10 pages in a row end rate-limited or
  5xx, the crawl stops asking that host. Its queued pages are reported as not
  fetched.
- **Crawl-delay** sets a minimum gap between all requests of the run to the
  host, its link, image and rule checks included. Pages keep the larger of it
  and `per_host_delay_ms`. See `respect_crawl_delay` above.
  When such a gap spaces the link and image checks, the progress line says about
  how long they still take: `checking own links 12 of 3,790, about 2 h 40 min left`.
- **Coverage.** Every report shows how many of the attempted pages were
  measured, for example `Measured 3 of 4 pages · 1 rate-limited`. A run that
  skipped pages ends `completed-with-gaps` in JSON (`completionState`). To fail
  CI on it, set `[ci] min_coverage` or pass `--min-coverage`.
- **What the page limit went to.** Redirects and error pages use `max_pages`,
  so the coverage line counts them: `Of 5,010 URLs: 5,000 pages, 5 redirected
  to a page, 5 answered 4xx or 5xx`. A crawl that reached the limit also says
  what it left: `Page limit: stopped at 5,000 URLs (max_pages); 510 more found
  and not crawled`. More may lie behind those. Reaching the limit is not a gap:
  `completionState` stays `completed`. JSON has both as `coverage.redirected`,
  `errorResponses` and `pageLimit`, with the URLs that only redirect in `redirectedPages`.
  A redirect to a page the crawl has under no other address is judged as that page;
  the line then says how many are (`coverage.redirectsJudged`).
- **What bot protection answered.** A 403, 429 or 503 with a protection service's page is
  no reading of the site, and neither is a firewall's "Request Rejected" page sent with 200. The coverage line counts such URLs apart: `Bot protection: 19
  URLs were answered by a protection page, so what the site serves there was not
  measured`. JSON has `coverage.botProtected` and the first 50 in `botProtectedSample`.
- **What was not read.** Pages whose HTML is a shell that a script fills are counted when
  the run rendered nothing: `11 of 11 pages are a shell that a script fills, so what they
  hold was not read: run again with --render` (`coverage.shellPages`). So are sitemaps past
  this program's limits, 10 files of sitemap indexes and 50,000 URLs a host (`coverage.sitemapsNotRead`,
  `sitemapUrlLimit`). Neither changes the score or `completionState`.
- **What was out of scope.** A crawl of one host names the other hosts of its
  domain that its pages link to: `Not crawled (other hosts of this domain):
  support.example.com (962 pages link to it) and 4 more; include them with
  --include-subdomains`. JSON has the 20 most linked in `coverage.outOfScope`
  and how many there are in `outOfScopeHosts`. It is a note, not a gap.

#### Crawling several hosts

By default a crawl stays on the host its start URL settles on. To cover a whole
domain, or some of its hosts:

```toml
[crawler]
max_pages = 2000
include_subdomains = true          # support.example.com, docs.example.com, ...
exclude_hosts = ["app.example.com"]
max_pages_per_host = 800           # optional
```

`hosts = ["support.example.com"]` in place of `include_subdomains` covers only
the hosts you name. On the command line: `seomator audit https://www.example.com
--crawl -m 2000 --include-subdomains --exclude-hosts app.example.com`.

- **Which hosts.** `include_subdomains` covers hosts of the start URL's
  registrable domain (`example.com`, `example.co.uk`) that a page links to. The
  domain is worked out from a short built-in list of suffixes, which knows
  `co.uk`, `com.tr`, `github.io` and the like but not every regional one. On a rare
  suffix, name the hosts with `hosts` instead.
- **Pace.** Each host has its own robots.txt, `Crawl-delay`, `per_host_delay_ms`
  and `per_host_concurrency`, and no host is asked faster than in a crawl of its
  own. `delay_ms` and `concurrency` apply to all of them together, so a crawl of
  several hosts can be quicker than the same pages on one.
- **Pages.** `max_pages` is the total. Pages are taken nearest the start first,
  whatever their host. `max_pages_per_host` keeps a large help center or forum
  from taking it all.
- **Links and sitemaps.** A link between covered hosts is internal: it counts as
  an inbound link and is followed. Each host's own sitemaps are read, and their
  unlinked pages are crawled as on one host.
- **Checks of the whole site** (robots.txt, sitemap, TLS, `http` to `https`, the
  404 page) are made once per host, and each page is judged by its own host's
  answer.
- **What is reported.** `Hosts: www.example.com 1,190 pages, support.example.com
  962 pages`, with each host's `Crawl-delay` when it asked for one; JSON
  `coverage.hosts`; and the `host` field of `seomator pages` and the dashboard's
  page list. `compare` reads two crawls with a different scope as measured
  differently. The database keeps the robots.txt and sitemap URLs of the start
  host only.
- **`seomator crawl`** follows the same keys, from `seomator.toml`.

#### Fast settings for your own site

The defaults suit a site you do not run: at most five page requests a second,
two at a time. On a server you run and have capacity on, these are the highest
values that do not warn:

```toml
[crawler]
max_pages = 5000
concurrency = 10
per_host_concurrency = 5
delay_ms = 0
per_host_delay_ms = 0
```

Watch the server while it runs. A 429 or 503 still slows the crawl down, and a
robots.txt `Crawl-delay` still applies unless you pass `--ignore-crawl-delay`.
Rules run on one CPU core, so past some speed the crawl waits for them, not for
the network.

#### Sitemap URLs the crawl did not reach

A crawl follows links first. Once no linked page is waiting, `audit --crawl` spends
what is left of `max_pages` on the sitemap URLs no link led to, one from each
sitemap in turn, and audits them as pages (`crawl_sitemap_urls`, on by default). They
have no click depth, and `links-orphan-pages` fails on them. The coverage line says
`Sitemap: crawled 90 pages no link leads to, checked 500 of 2,340 URLs the crawl did
not reach (limit: 500)`.

The rest get a status check only. With `check_sitemap_urls` on (the default),
`audit --crawl` asks each such URL for its first response after the pages, and
`crawl-sitemap-non-200` reads it: a 4xx or 5xx fails, a redirect warns.

- **Which URLs.** Those on the origin the crawl settled on, allowed by
  `include`, `exclude` and robots.txt (when `respect_robots` is on), without
  `user:password@`, and whose exact URL the crawl did not request. Another
  host or port is never asked. A URL listed with `http://` for a host the crawl
  reads on `https://` (or the reverse) is asked for under the crawl's scheme, here
  and when it is audited as a page.
- **How many.** At most 500, or `max_pages` when that is smaller. When a
  sitemap index lists several sitemaps, the checks take one URL from each
  sitemap in turn, in the order they were read, so a long first sitemap does
  not use them all up. The rest are counted, not checked.
- **What it costs.** One request per URL, a HEAD, spaced like page requests,
  so a `Crawl-delay` of 10 s makes 100 checks take about 17 minutes. When the
  HEAD gets no usable answer, a GET follows, spaced the same way, so a server
  that refuses HEAD doubles that. The `Crawl-delay` estimate `audit` prints
  counts one request per check, and while they run the progress bar reads `checking sitemap
  URLs: 12 of 120` (the link-form checks before them read `checking link
  forms: 3 of 31`).
- **The time limit.** With `max_duration_s` (or `--max-duration`) set, the
  crawl keeps part of the limit for the checks. A check still under way at
  the limit, such as one waiting out a 429's `Retry-After`, is stopped and
  counted as not checked. (A host the crawl gave up on after repeated
  failures is not asked either; those URLs are counted apart, as on a host
  the crawl gave up on, not blamed on the limit.) When the limit stops them
  before the cap, `crawl-sitemap-non-200` reports `could-not-verify` unless a
  check already found an error, `crawl-noindex-in-sitemap` does the same
  unless it already found a noindex, and `audit` says how many were left.
- **Nothing to check.** When no listed URL is one the crawl would request,
  for example a sitemap that lists only another host,
  `crawl-sitemap-non-200` is not measured (`not-applicable`), and a gate on
  it passes.
- **What is reported.** The coverage line, for example `Sitemap: checked 10
  of 2,340 URLs the crawl did not reach (limit: max_pages)`, and JSON
  `coverage.sitemapEligible`, `sitemapChecked`, `sitemapCap` and
  `sitemapNotChecked`. The rule's details break the checks down per sitemap
  and name child sitemaps that could not be read. A check that got no answer
  (a timeout, a dropped connection, a 429 that never lifted) is counted as
  not verified, never as broken.
- **A canonical in the `Link` header.** A checked URL that answered 2xx with
  a `Link: <…>; rel="canonical"` pointing elsewhere is reported by
  `crawl-sitemap-non-canonical`; a canonical in the HTML is not read, since
  the page was not downloaded.
- **A noindex in the `X-Robots-Tag` header.** A checked URL that answered
  2xx with `X-Robots-Tag: noindex` or `none`, for every crawler or for
  `googlebot`, is reported by `crawl-noindex-in-sitemap` on every page of the
  crawl; a `robots` meta tag is not read, for the same reason, and a noindex
  addressed to another crawler is left alone.

### [rules]

Read by `audit`, `analyze` and `seomator mcp`.

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `enable` | list of strings | `["*"]` | Strings | Rule ID patterns to run. An empty list also means every rule. |
| `disable` | list of strings | `[]` | Strings | Rule ID patterns to skip. `disable` wins over `enable`. |

- A skipped rule is neither run nor reported.
- A category left with no rules is dropped from the result. The overall score
  is the weighted average of the categories that remain.
- Anything other than the defaults (an `enable` that is not `["*"]` or empty,
  or a `disable` that is not empty) is a filter. `audit` then prints this note
  on stderr, and `config validate` prints the same text as a warning:

  ```
  Note (/path/to/seomator.toml): a rule filter is in force, so this score is not comparable to an unfiltered audit. `compare` reports the difference rather than calling it a regression.
  ```

- The patterns are stored with each audit. `seomator compare` reports two
  audits run with different patterns as not like-for-like, and
  `--fail-on-regression` does not fail on such a pair.

Pattern syntax is under [Rule patterns](#rule-patterns).

### [rules.override]

Read by `audit`, `analyze` and `seomator mcp`. Re-ranks findings and gates CI
on them. **It never changes the score**: the score describes the site, not a
team's preferences about it. `seomator mcp` applies `priority` to the audits
it stores; it has no exit code, so `fail_ci` has no effect there.

```toml
[rules.override]
"core-description-present" = { priority = "low" }
"url-underscores"          = { priority = "ignore" }
"core-canonical-present"   = { fail_ci = true }
```

| Key | Type | Valid values | Effect |
|---|---|---|---|
| `priority` | string | `high`, `normal`, `low`, `ignore` | Moves the finding up (`high`) or down (`low`) the "what to fix first" order. `ignore` takes it out of every findings list and shows it in a collapsed "Ignored by config" section instead. JSON keeps the result, marked `"overridden": { "priority": "ignore" }`. |
| `fail_ci` | boolean | `true`, `false` | A `fail` from this rule on any page exits 1, whatever the score. A warning never does. |

- Every id must be a registered rule (`seomator explain --list`). An unknown
  id, an unknown key or a bad value stops `audit` and `analyze` with exit 2 and
  error code `config`, with a "Did you mean" suggestion; an MCP run fails with
  the same code. A typo must never turn a CI gate off.
- A `fail_ci` rule that `[rules] enable/disable` or `--categories` leaves out
  is the same error: its gate could never run.
- A `fail_ci` rule that ran but took no reading on any page (for example a
  browser-render check on a run without `--cwv`) exits 1, and the last line
  says why. `[ci] unmeasured = "ignore"` lets it pass instead, named on stderr:
  a gate that could not be evaluated never passes silently.
- `priority = "ignore"` and `fail_ci = true` together hide the finding from
  reports and still gate CI.

### [ci]

Read by `audit` and `analyze`.

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `fail_under` | number | `70` | `0` to `100` | Exit 1 when the overall score is below this. `--fail-under` wins over it. `0` never fails on score. |
| `min_coverage` | number | `0` | `0` to `100` | With `audit --crawl`, and for `analyze`: exit 1 when fewer than this percentage of the attempted pages were measured. Pages that were rate-limited, failed or not fetched count against it. `--min-coverage` wins over it. `0` never fails on coverage. |
| `unmeasured` | string | `"fail"` | `fail`, `ignore` | What a `fail_ci` rule that took no reading does to the exit code. `fail` exits 1. `ignore` passes it and lists it on stderr and in `gate.skipped`. A `fail_ci` custom search that could not run fails either way. See [CI gates](./ci-gates.md#gate-on-rules-that-must-never-fail). |

### [output]

Read by `audit`. `analyze` reads `save` and `include_passed`, `seomator mcp` reads `save`.

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `format` | string | `"console"` | `console`, `text`, `json`, `html`, `markdown`, `llm`, `ndjson` | Report format when you pass neither `--format` nor `--json`. `text` means `console`. |
| `path` | string | `""` | Any string | File the report is written to, for every format except `console`. Missing directories are created, and a `... saved to: <path>` line goes to stderr, after one line for each part of the run (a spinner in a terminal). Empty means stdout. Ignored when you pass `--format` or `--json`: the report then goes to stdout unless you also pass `-o`. |
| `save` | boolean | `true` | `true`, `false` | Store each result in `$SEOMATOR_HOME/audits.db`, which `compare`, `report` and the dashboard read. `--no-save` always skips storing. The deprecated `--save` flag stores even when this is `false`. |
| `include_passed` | boolean | `false` | `true`, `false` | List every passing check page by page in the JSON report, as reports did before 9.0. The report grows by about 170 KB a page. Without it, passes are counted per rule. |
| `json_compact` | boolean | `false` | `true`, `false` | Write the JSON report without indentation, about a third smaller. For a report too large to parse as one document, use `format = "ndjson"`. |

### [storage]

Read by `audit`, `seomator mcp`, `seomator serve` and the desktop app. It covers
the HTML of audited pages, which is kept in `$SEOMATOR_HOME/html.db` so that
`seomator diff` and `seomator db html` can read it. The audits themselves are
never deleted by these limits.

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `save_html` | boolean | `true` | `true`, `false` | Store each audited page's HTML with the audit. `--no-save-html` turns it off for one run. An audit that is not stored (`--no-save`, `[output] save = false`) stores no HTML either. |
| `save_rendered_html` | boolean | `true` | `true`, `false` | On runs that render in a browser, store the rendered DOM beside the served HTML. It is about as large again. |
| `html_crawls_per_site` | number | `5` | `1` to `1000` | Crawls of one host whose HTML is kept. Older ones lose their HTML when a newer one completes. Single-page audits are counted by themselves, per address. |
| `html_max_mb` | number | `1024` | `1` to `1048576` | Most disk space page HTML takes, over all sites. Past it, the oldest audits lose their HTML first. |

An audit whose HTML was dropped opens as before; asking for its HTML answers
`HTML no longer stored for this crawl` and names the limit. When a single crawl
alone is larger than `html_max_mb`, its first pages are kept and the audit says
that the rest is missing. A lower limit takes effect at the end of the next
stored audit. [How it is stored](./STORAGE-ARCHITECTURE.md#page-html-htmldb).

### [external_links]

Read by `audit`, `analyze` and `seomator mcp`. An audit checks every external
link once per run, however many pages carry it: a footer link on 500 pages is
one request. `links-external-valid` reads the answers.

| Key | Type | Default | Valid values | Effect |
|---|---|---|---|---|
| `enabled` | boolean | `true` | `true`, `false` | `false` requests no external URL, whichever rules run: no external link, and no share image or mobile or AMP page on another site. The rules that would check them are reported as not measured. |
| `cache_ttl_days` | number | `7` | 0 to 365 | Days a settled answer is kept in the link cache (`$SEOMATOR_HOME/link-cache.db`) and reused by later runs. `0` keeps nothing. `audit --refresh` checks every link again and stores the fresh answers. |
| `timeout_ms` | number | `10000` | 1000 to 60000 | Per request. A link that does not answer in time could not be verified, and never counts as broken. |
| `concurrency` | number | `5` | 1 to 20 | External requests in flight at once. `crawler.per_host_concurrency` also limits requests to any one host. |

- **Broken** means the target is gone: 404, 410, another 5xx, or a domain that
  does not resolve. Only that warns.
- **Could not verify** means the server refused the check (401, 403, 429,
  999, other 4xx) or did not answer. It is listed and never changes the
  status.
- **Cached** are only `ok` answers and 404 or 410, with the URL each link ends at.
  A 5xx or a DNS failure can be a short outage, so it is remembered for the run
  only. So are the answers of the audited site, under its `www.` and bare name.
- **Budget.** A single-page audit checks every external link on the page within
  30 seconds. A crawl checks up to `max_urls` (2000) unique targets within
  `max_seconds` (300), most-linked first; both are `[rule_options]` of
  `links-external-valid`, and bound the same check when only
  `links-external-redirect` runs. Links past the budget are reported as not
  checked.
- **Hosts that refuse or stay silent.** After a few failures in a row the rest of
  a host's links and images are not asked and are reported as not verified, with
  the reason. For 429 that is 3 URLs and 3 pauses, or one pause when the host
  asks for far longer than `max_retry_after_ms`; for no answer in time, 3 URLs
  (20 once the host has answered). One answer starts the count again. It holds
  for the site's own links too, whose check has no other time limit.
- Every report lists broken targets once each, with the pages that link to
  them. JSON carries the list in `extras.externalLinks`.

`enabled = false` does not stop the `crawl-pdf-size` rule, which sends a
`HEAD` request to up to eight linked PDFs per page, on any host.

### [rule_options]

Read by `audit`, `analyze` and `mcp`. Per-rule thresholds and lists, keyed by
rule id. Each rule declares the options it reads; `seomator explain <rule-id>`
lists them with their type, default and range, and prints a block to paste.

```toml
[rule_options."technical-soft-404"]
min_words = 800                       # an error-shaped title fails only below this
extra_title_phrases = ["Sorry, that page is gone"]

[rule_options."core-description-length"]
min_length = 100
max_length = 170
```

- A key the rule does not declare, a value of the wrong type and a number out
  of range are errors: `audit` and `analyze` stop with exit 2 and error code
  `config`, and the message lists the keys the rule does read.
- An entry for an unknown rule id is an error in `config validate` and a
  warning when a run starts: the run continues and says the entry is ignored,
  so a config written before options were read keeps working.
- Values that differ from a rule's defaults are stored with the audit.
  `seomator compare` reports two audits run with different options as not
  like-for-like.

### [custom]

Read by `audit`, `analyze` and `seomator mcp`. Your own checks, run on every
page beside the rules. They are reported in a "Custom checks" section of every
report and in JSON `extras.custom`, and they **never change the score**.

```toml
[[custom.search]]
name = "Old brand name"
where = "text"           # text | html | head | body | selector
text = "Acme Old"
expect = "absent"        # present | absent: what a passing page shows
severity = "fail"        # warn | fail: how a failing page is shown
fail_ci = true           # exit 1 when any page fails

[[custom.search]]
name = "Products show a price"
where = "selector"
selector = "[itemprop=price]"   # no text: the selector must match
scope = "/products/"            # only pages under this path

[[custom.extract]]
name = "SKU"
selector = "[itemprop=sku]"
attribute = ""           # empty: the element's text
multiple = false         # true: every match, not just the first
```

| Key | Default | Effect |
|---|---|---|
| `search[].name` | required | Shown in reports and in the CI exit line. |
| `search[].where` | `"text"` | `text` is the page's body text; `html` the whole HTML; `head` and `body` those elements' HTML; `selector` the elements `selector` matches. |
| `search[].selector` | | CSS selector, required with `where = "selector"`. |
| `search[].text` | | What to find. Required unless `where = "selector"`, where leaving it out tests that the selector matches; with it, the text is searched inside the matched elements. |
| `search[].match` | `"literal"` | `regex` reads `text` and `scope` as regular expressions. |
| `search[].expect` | `"present"` | What a passing page shows. |
| `search[].severity` | `"warn"` | How a failing page is shown. |
| `search[].fail_ci` | `false` | Exit 1 when any page fails, when no page was checked (a scope that matches nothing), or when the time limit stopped a regular expression on any page. The last line says which. |
| `search[].scope` | every page | A URL path prefix, or a regular expression with `match = "regex"`. |
| `extract[].name` | required | Shown in reports. |
| `extract[].selector` | required | CSS selector. |
| `extract[].attribute` | `""` | Read this attribute instead of the text. |
| `extract[].multiple` | `false` | Every match instead of the first. |

- Every selector and regular expression is checked before the run starts. A
  bad one is a `config` error (exit 2) that names the entry, for example
  `custom.search[1] ("Products show a price"): selector "div[" is not valid CSS`.
- A regular expression gets 50 ms per page. One that takes longer (a pattern
  that backtracks catastrophically) is stopped and counted as `stopped`, and
  the crawl carries on.
- Stored audits keep every extracted value; the markdown report lists them one
  row per value, so the table pastes into a spreadsheet.

## Pattern syntax

### URL patterns

`include` and `exclude` patterns are matched against the URL path only: no
scheme, host, query string or fragment. A pattern must match the whole path,
and a path always starts with `/`.

| Token | Matches |
|---|---|
| `*` | Any characters except `/` |
| `**` | Any characters, `/` included |
| `?` | Exactly one character |
| `/**` at the end | Also the path in front of it: `/admin/**` matches `/admin` |
| Any other character | Itself. `[`, `]` and `.` are literal. |

Results from the matcher:

| Pattern | Matches | Does not match |
|---|---|---|
| `/admin/**` | `/admin`, `/admin/users` | `/administrator` |
| `/blog/*` | `/blog/post` | `/blog`, `/blog/a/b` |
| `**/*.pdf` | `/doc.pdf`, `/files/doc.pdf` | |
| `*.pdf` | Nothing | `/doc.pdf`, because `*` cannot match the leading `/` |

- A pattern that can match no path, such as `*.pdf` or a whole URL, is warned about
  by `config validate` and at the start of each run.
- When `include` is not empty, a URL must match one of its patterns. A URL that
  matches any `exclude` pattern is dropped.
- The patterns filter the links a crawl discovers. The start URL is always
  fetched.
- A crawl never follows a link whose path ends in one of these extensions,
  whatever the patterns say: `.pdf`, `.doc`, `.docx`, `.xls`, `.xlsx`, `.ppt`,
  `.pptx`, `.zip`, `.rar`, `.tar`, `.gz`, `.jpg`, `.jpeg`, `.png`, `.gif`,
  `.svg`, `.webp`, `.ico`, `.mp3`, `.mp4`, `.avi`, `.mov`, `.wmv`, `.css`,
  `.js`, `.json`, `.xml`.

### Query parameters

A crawl tells pages apart by a page key, and requests each page in a form a
page linked.

The page key is the URL with:

1. The fragment (`#...`) removed.
2. If `allow_query_params` is not empty, every parameter whose name is not in
   it removed. Names must match exactly, case included, and
   `drop_query_prefixes` is not used.
3. Otherwise, every parameter whose name starts with an entry of
   `drop_query_prefixes` removed, ignoring case. Entries are prefixes: `ref`
   also removes `referrer`.
4. The remaining parameters sorted, so `?b=2&a=1` and `?a=1&b=2` are one
   page, and a trailing slash removed, so `/about` and `/about/` are one page.

Each page key is audited once. The URL requested is the link as written,
without its fragment and without the parameters steps 2 and 3 remove; the
rest of the query keeps its order and encoding, and a trailing slash stays.
A site that only links `/about/` is asked for `/about/`.

| Settings | Link found | URL requested | Page key |
|---|---|---|---|
| Defaults | `https://example.com/p?_ga=1&mc_cid=2&gclid=3&fbclid=4&ref=5` | `https://example.com/p?ref=5` | `https://example.com/p?ref=5` |
| Defaults | `https://example.com/p?b=2&a=1#top` | `https://example.com/p?b=2&a=1` | `https://example.com/p?a=1&b=2` |
| Defaults | `https://example.com/about/` | `https://example.com/about/` | `https://example.com/about` |
| `drop_query_prefixes = ["ref"]` | `https://example.com/p?referrer=x&REF=y&id=1` | `https://example.com/p?id=1` | `https://example.com/p?id=1` |
| `allow_query_params = ["page"]` | `https://example.com/p?page=2&utm_source=a&sort=asc` | `https://example.com/p?page=2` | `https://example.com/p?page=2` |

When pages link one page key in more than one form (`/a` and `/a/`, or the
same parameters in another order):

- The first form found is fetched, following redirects, and audited. If it
  ends on a 4xx or 5xx, gets no answer or redirects in a loop, the next
  linked form is fetched, and audited instead if it answers 2xx.
- Every other form is checked once: a HEAD, confirmed with GET when HEAD
  fails, that records the first response without following a redirect. At
  most `max_pages` checks a crawl, spaced like page requests (`delay_ms`,
  `per_host_delay_ms`, `Crawl-delay`). A form a page fetch already passed
  through needs no check. The coverage line counts them: `Link forms:
  checked 23 of 31`.
- `links-broken-internal` and `links-redirect-chains` judge the form each
  page linked, so a broken `/b` linked beside a working `/b/` is reported
  whichever was found first, and `/a` answering 301 to `/a/` is a redirect.
  A check that gets no answer means the link could not be checked, never
  that it is broken.
- `redirect-type` and `redirect-broken` skip a redirect from one form of
  the page to another (a trailing slash, a removed parameter): which form
  was fetched first is the crawl's choice. A redirect that changes letter
  case is still judged; the page key keeps the case of the path.
- robots.txt is matched against the URL requested: `Disallow: /x/` keeps
  out a link to `/x/` and not one to `/x`.

One case still depends on the order links are found: two forms that both
answer 2xx with different content. The first one fetched is the one
audited.

### Rule patterns

`enable` and `disable` patterns are matched against whole rule IDs, case
included. `*` matches any run of characters, an empty one included, anywhere in
the pattern. Every other character is literal.

Rule IDs have the form `<category>-<name>`. The separator is `-`, not `/`. The
category is one of `core`, `technical`, `perf`, `links`, `images`, `security`,
`crawl`, `schema`, `a11y`, `content`, `social`, `eeat`, `url`, `mobile`,
`i18n`, `legal`, `js`, `redirect`, `htmlval`, `geo`. One exception: the five
Core Web Vitals rules in `perf` are `cwv-lcp`, `cwv-cls`, `cwv-inp`, `cwv-ttfb`
and `cwv-fcp`, so `perf-*` does not match them. To skip the whole category, use
`disable = ["perf-*", "cwv-*"]`.

| Pattern | Matches |
|---|---|
| `*` | Every rule |
| `security-*` | Every rule in `security` |
| `content-*-h1` | `content-duplicate-h1`, `content-title-same-as-h1` |
| `a11y-color-contrast` | That rule only |
| `CORE-*`, `meta-tags/*` | Nothing |

Rule IDs are listed in [SEO Audit Rules](./SEO-AUDIT-RULES.md) and appear as
`ruleId` in `--format json` output.

## Presets

`seomator init --preset <name> -y` writes one of these. Every preset also
writes `[project]` with `name` (the `--name` value or the directory name) and
`domains = []`.

| Preset | Keys written besides `[project]` |
|---|---|
| `default` | None |
| `blog` | `[crawler]`: `max_pages = 500`, `exclude = ["/wp-admin/**", "/wp-content/uploads/**", "**/*.pdf"]`. Before 9.0 it also wrote `[rule_options."core-description-length"]` `min_length = 120`, `max_length = 160`; a file that has them keeps them. |
| `ecommerce` | `[crawler]`: `max_pages = 1000`, `include = ["/products/**", "/categories/**", "/collections/**"]`, `exclude = ["/cart/**", "/checkout/**", "/account/**", "**/*.pdf"]`, `allow_query_params = ["category", "sort", "filter", "page"]`. |
| `ci` | `[crawler]`: `max_pages = 100`, `delay_ms = 0`, `per_host_delay_ms = 0`, `respect_robots = false`. `[external_links]`: `enabled = false`, `cache_ttl_days = 7`, `timeout_ms = 10000`, `concurrency = 5`. `[output]`: `format = "json"`, `path = "reports/audit.json"`. |

Preset values with limited or no effect:

- `"**/*.pdf"` in `blog` and `ecommerce`: a crawl never follows a link that ends
  in `.pdf` anyway. Before 9.0 both presets wrote `"*.pdf"`, which matches no path.
- A `ci` file written before 9.0 has no `per_host_delay_ms = 0`, so its crawls
  still space requests 200 ms apart. Add the key to remove the delay.
- `[external_links] enabled = false` in `ci`: CI runs request no external
  link, so `links-external-valid` is reported as not measured. Remove the line
  to check external links in CI.

## seomator init

Creates `seomator.toml` in the current directory.

```
$ seomator init --help
Usage: seomator init [options]

Create seomator.toml config file

Options:
  --name <name>    Project name
  --preset <type>  Use preset (default, blog, ecommerce, ci)
  -y, --yes        Use defaults without prompts (default: false)
  -h, --help       display help for command
```

| Option | Default | Effect |
|---|---|---|
| `--name <name>` | Name of the current directory | Value of `[project] name`. Used only with `-y`. |
| `--preset <type>` | `default` | One of the [presets](#presets). Used only with `-y`. Any other value exits 2. |
| `-y, --yes` | Off | Skips the name and preset prompts. |

- Without `-y`, `init` prompts for a project name (default: the directory name)
  and a preset number (default: `1`, the `default` preset). It ignores `--name`
  and `--preset` in this mode, so pressing Enter twice after
  `seomator init --preset ci` writes the `default` preset.
- When `seomator.toml` exists, `init` asks `Overwrite? (n)`, with or without
  `-y`. Any answer other than `y` prints `Aborted.` and keeps the file.
- With answers piped on stdin, only the first prompt reads them and no file is
  written. Use `-y` in scripts.
- The file always goes in the current directory. `init` creates nothing else.
- Exit code 0 when the file is written or the overwrite is declined, 1 for an
  invalid option value.

In a directory named `my-site`:

```
$ seomator init -y

Created seomator.toml

Next steps:
  1. Edit seomator.toml to customize settings
  2. Run: seomator audit <url>

$ cat seomator.toml
[project]
name = "my-site"
domains = [ ]
```

`seomator init --preset ci -y` prints the same lines and writes:

```
$ cat seomator.toml
[crawler]
max_pages = 100
delay_ms = 0
per_host_delay_ms = 0
respect_robots = false

[external_links]
enabled = false
cache_ttl_days = 7
timeout_ms = 10_000
concurrency = 5

[output]
format = "json"
path = "reports/audit.json"

[project]
name = "my-site"
domains = [ ]
```

The prompts:

```
$ seomator init --preset ci
Project name (my-site):
Select a preset:
  1. default - Standard configuration
  2. blog - Optimized for blog/content sites
  3. ecommerce - Optimized for e-commerce sites
  4. ci - Minimal config for CI/CD pipelines
Enter choice (1):
```

An unknown preset:

```
$ seomator init --preset shop -y
error: option '--preset <type>' argument 'shop' is invalid. Invalid preset: "shop". Valid: default, blog, ecommerce, ci
```

## seomator config

```
$ seomator config --help
Usage: seomator config [options] [key] [value]

View or modify configuration

Options:
  --global    Modify global settings (default: false)
  --local     Modify local settings (default: false)
  --list      Show all config values (default: false)
  -h, --help  display help for command
```

| Form | Effect | Exit code |
|---|---|---|
| `seomator config` or `seomator config --list` | Prints the `seomator.toml` in use, or `(using defaults)`, then the merged configuration as JSON. | 0 |
| `seomator config show` | Prints the four file-based sources in priority order, each with its path or `(not found)`, then the merged configuration as JSON. | 0 |
| `seomator config path` | Prints the global directory, the global settings file, the `seomator.toml` the search finds, and the local settings file, each with whether it exists. Parses nothing. | 0 |
| `seomator config validate [--config <path>] [--json]` | Runs the checks `audit` and `analyze` run before they start, rule ids in `[rules.override]` included, then prints errors and warnings to stderr. `--config` checks that file instead of searching for `seomator.toml`. `--json` prints `{ valid, configPath, errors, warnings }` to stdout. | 0 with no errors (warnings allowed), 2 with errors |
| `seomator config <key>` | Prints one merged value as JSON. `<key>` is a dotted path such as `crawler.max_pages`. | 0, or 1 with `Key not found: <key>` and the nearest key |
| `seomator config <key> <value>` | Writes the value to `.seomator/settings.json` in the current directory, or with `--global` to `$SEOMATOR_HOME/settings.json`. Never edits `seomator.toml`. | 0, or 2 when the key does not exist, no audit would accept the value, the file cannot be written, or the file is there but is not valid JSON (error code `config-syntax`); nothing is written then |
| `seomator config <key> <value> --force` | Writes even when the settings file is not valid JSON: the damaged file is kept beside it as `settings.json.bak` (`.bak2` and so on when that exists) and a new one is started. | As above |

- `<value>` is parsed as JSON when it parses: `50` is a number, `true` a
  boolean, `'["cwv-*"]'` a list. Anything else is stored as a string. The key
  must exist: a setting from the tables above, or
  `rules.override.<rule-id>.priority` (or `.fail_ci`) and
  `rule_options.<rule-id>.<option>` for a real rule and option. The value must be
  one an audit accepts: `seomator config crawler.concurrency lots` writes nothing
  and exits 2 with `crawler.concurrency must be a number from 1 to 20`.
- A value written to local settings overrides `seomator.toml`. A value written
  with `--global` does not. When another file sets the same key to something else,
  the command names that file and says which of the two wins. See [Sources and precedence](#sources-and-precedence).
- `--local` changes nothing: local settings are already where values go.
  `--global` affects writes only.

```
$ seomator config crawler.max_pages
100
$ seomator config crawler.max_pages 50
Set crawler.max_pages = 50 (local)
$ cat .seomator/settings.json
{
  "crawler": {
    "max_pages": 50
  }
}
$ seomator config output.format markdown --global
Set output.format = "markdown" (global)
$ seomator config crawler.max_page
Key not found: crawler.max_page. Did you mean "crawler.max_pages"?
$ seomator config crawler.max_page 50
Error: Unknown key: crawler.max_page. Did you mean "crawler.max_pages"?
  Nothing was written. `seomator config` lists every key.
```

`config validate` on a file with errors:

```toml
[project]
name = "my-site"
domains = ["example.com", "not a domain"]

[crawler]
max_pages = 20000
concurrency = 12

[output]
format = "pdf"
```

```
$ seomator config validate
Validating configuration...
Config file: /path/to/my-site/seomator.toml

✗ crawler.max_pages: crawler.max_pages must be between 1 and 10000
  Value: 20000
✗ output.format: output.format must be one of: console, text, json, html, markdown, llm
  Value: "pdf"
⚠ crawler.concurrency: crawler.concurrency is high (>10), may cause performance issues
  Value: 12
⚠ project.domains[1]: project.domains[1] may not be a valid domain name
  Value: "not a domain"
⚠ project.domains: project.domains is not implemented and has no effect — no command reads it; which hosts a crawl covers follows from its start URL
  Value: ["example.com","not a domain"]

✗ Configuration has 2 errors
```

`config path`, with your own paths in place of the ones shown:

```
$ seomator config path
Configuration Paths
==================================================

Global directory:
  /Users/you/.seomator
  (exists)

Global settings:
  /Users/you/.seomator/settings.json
  (does not exist)

TOML config file:
  /path/to/shop/seomator.toml
  (exists)

Local settings:
  /path/to/shop/.seomator/settings.json
  (does not exist)
```

## Flags that override keys

| Flag | Command | Key | Notes |
|---|---|---|---|
| `-m, --max-pages <n>` | `audit` | `crawler.max_pages` | Applied only when typed. Range 1 to 10000, the same as the key. |
| `--concurrency <n>` | `audit` | `crawler.concurrency` | Applied only when typed. Range 1 to 20. |
| `--timeout <ms>` | `audit` | `crawler.timeout_ms` | Applied only when typed. Range 1000 to 120000. |
| `--fail-under <n>` | `audit`, `analyze` | `ci.fail_under` | Range 0 to 100. |
| `--min-coverage <pct>` | `audit`, `analyze` | `ci.min_coverage` | Range 0 to 100. Crawls only. |
| `--max-duration <s>` | `audit` | `crawler.max_duration_s` | Range 1 to 86400. Crawls only. Limits page requests and the requests for scripts and stylesheets, not the link checks and scoring; checks of a site that spaces its requests get at most as long again. |
| `--resume` | `audit`, `crawl` | None | On `audit`, with `--crawl`. Continue the last interrupted crawl of this URL. The config and flags it started with apply; see [Interrupted crawls](./STORAGE-ARCHITECTURE.md#interrupted-crawls-and---resume). |
| `--ignore-crawl-delay` | `audit`, `crawl` | `crawler.respect_crawl_delay` | Sets it to `false` for this run. |
| `--no-check-sitemap-urls` | `audit`, `serve --audit` | `crawler.check_sitemap_urls` | Sets it to `false` for this run. Crawls only; a single-page audit prints a note that it has no effect. |
| `--no-crawl-sitemap-urls` | `audit`, `serve --audit` | `crawler.crawl_sitemap_urls` | Sets it to `false` for this run. Crawls only. |
| `--include-subdomains` | `audit`, `serve --audit` | `crawler.include_subdomains` | Sets it to `true` for this run. Crawls only. |
| `--hosts <list>`, `--exclude-hosts <list>` | `audit`, `serve --audit` | `crawler.hosts`, `crawler.exclude_hosts` | Comma-separated; replaces the key's list. Crawls only. |
| `--max-pages-per-host <n>` | `audit`, `serve --audit` | `crawler.max_pages_per_host` | Range 0 to 10000 (`serve`: 1000). Crawls only. |
| `--phone-layout` | `audit`, `serve --audit` | `crawler.phone_layout` | Sets it to `true` for this run. Needs `--crawl` and `--render`. |
| `--json-compact` | `audit` | `output.json_compact` | Sets it to `true` for this run. |
| `-r, --refresh` | `audit` | `external_links.cache_ttl_days` | Ignores the link cache for this run and stores the fresh answers. |
| `-f, --format <type>` | `audit` | `output.format` | `console`, `json`, `html`, `markdown`, `llm` or `ndjson`. Also cancels `output.path`. |
| `-j, --json` | `audit` | `output.format` | Deprecated form of `--format json`. Also cancels `output.path`. |
| `-o, --output <path>` | `audit` | `output.path` | |
| `--no-save` | `audit`, `analyze` | `output.save` | |
| `--include-passed` | `audit`, `analyze` | `output.include_passed` | Sets it to `true` for this run. |
| `--compact` | `audit` | None | With `--format llm`: the whole report on one line. |
| `--config <path>` | `audit`, `analyze`, `mcp`, `config validate` | Which `seomator.toml` is read | |
| `--staging` | `audit` | `crawler.respect_robots` | A crawl ignores robots.txt. Also waives the noindex and robots.txt score caps. No config key sets it. |
| `-m, --max-pages <n>` | `crawl` | `crawler.max_pages` | Applied only when given. Range 1 to 10000, the same as the key. |

These exist only as flags, with no config key: `--crawl`, `-c, --categories`,
`--render` (or `--cwv`), `--mobile`, `--simulate-interaction`, `--json-report` and
`-v, --verbose` on `audit`. The `--output <path>` flag of `crawl` names the
directory the crawl is stored under. It is not `[output] path`.

## Proxy

Set `HTTPS_PROXY` and `HTTP_PROXY` when a forward proxy is the way out of your
network. There is no config key: the variables are those that curl, npm and git
read.

```bash
export HTTPS_PROXY=http://proxy.example:3128
export HTTP_PROXY=http://proxy.example:3128
export NO_PROXY=intranet.example,10.1.2.3
seomator audit https://example.com
```

| Variable | Effect |
|---|---|
| `HTTPS_PROXY` | Proxy for `https://` URLs, through a CONNECT tunnel. Without it `ALL_PROXY` is used, and `HTTP_PROXY` when only that is set. |
| `HTTP_PROXY` | Proxy for `http://` URLs. Without it `ALL_PROXY` is used. |
| `ALL_PROXY` | Proxy for whatever has none of its own above, as in curl. |
| `NO_PROXY` | Hosts asked directly, separated by commas or spaces. `example.com` and `.example.com` both cover the host and everything under it; `example.com:8443` covers that port only; `*` turns the proxy off. An IP address matches exactly, and a range such as `10.0.0.0/8` or `fd00::/8` covers the addresses in it. A range is compared with a host written as an address: a name is not looked up to see whether it leads into one. |

The lower-case names work too and win. A proxy is written `http://host:port`,
`https://host:port` or `host:port`, with `user:password@` before the host when
it asks for one (percent-encode special characters). `socks5://host:port` works
too. A value that is no address stops the
run with exit 2 and code `config`.

What goes through it, in `audit`, `crawl`, `analyze`, `mcp`, `serve` and the
desktop app: pages, robots.txt, sitemaps, llms.txt, link and image checks, the
connection that reads the TLS certificate, and browser renders.

What does not:

- **This machine.** `localhost`, `127.0.0.0/8`, `::1` and a name that resolves
  only to them (such as `shop.test` in `/etc/hosts`) are always asked directly.
- **A proxy password in the desktop app's render.** The rest of the audit sends
  it; the browser window does not, and its checks are not measured. With
  `SEOMATOR_RENDER_GUARD=1` the window's requests leave through [the render
  guard](#browser-renders-and-private-addresses), which sends it.

A few things read differently behind a proxy:

- **The proxy resolves names, not SEOmator.** The check that keeps a page from
  sending requests to private addresses then sees only addresses written as
  numbers, such as `http://169.254.169.254/`, and still refuses those. Which
  hosts a name may reach is the proxy's to decide. `seomator mcp` repeats this
  in the `warnings` of a run.
- **An intranet site** goes to the proxy like any other. Name it in `NO_PROXY`
  if the proxy does not serve it.
- **Errors from the proxy.** One that cannot be reached, or that refuses the
  tunnel to an `https://` site, stops the run with exit 2 and a message that
  names the proxy; a link that could not be checked for that reason is not
  called broken. For `http://` URLs the proxy answers in the site's place, so
  its own 403, 407 or 502 reads as the site's status.

## Browser renders and private addresses

Every request the audit itself makes is checked: a page on a public site
cannot send it to a loopback, private or link-local address. A browser render
loads the page's scripts, frames and sockets through the browser's own network
stack, where that check does not reach.

```bash
export SEOMATOR_RENDER_GUARD=1
seomator audit https://example.com --render
```

| Variable | Effect |
|---|---|
| `SEOMATOR_RENDER_GUARD` | `1` or `true`: a browser render connects through a guard on this machine that applies the same check to every request the page makes, in `audit`, `crawl`, `serve` and the desktop app. `seomator mcp` does this without the variable, unless it runs with `--allow-private`. |

With the guard, the name of every host is resolved by SEOmator, once per
render, and the connection is opened to the address that was checked. That
covers the page itself, redirects, frames, workers and service workers,
`fetch`, XHR, EventSource, preconnects and WebSockets. WebRTC is kept to what
a proxy carries, so it sends no UDP. A local site still reaches itself on its
other ports, as its other requests do.

It is off by default outside MCP because the guard is a proxy, and two things
do not pass one:

- **HTTP/3.** A site that offers it is rendered over HTTP/2. Where its DNS
  record offers HTTP/3 for the first request, the page's first byte arrives one
  round trip later, and TTFB, FCP and LCP read later by as much. Measured on a
  site 72 ms away: TTFB 278 ms with the guard, 199 ms without. Sites served
  over HTTP/2 or HTTP/1.1 measured the same either way.
- **WebTransport**, which runs over HTTP/3 only. The page's sessions are not
  opened.

A request the guard refused is not one of the page's failed requests:
`js-failed-requests` counts it apart ("2 requests were not made under the
network policy"), and its console line is not a console error. When the page
itself is sent to a private address, the render ends with the refusal the
audit's own request ends with.

## Debugging an unexpected error

An error SEOmator did not foresee prints one line and exits 2. Set
`SEOMATOR_DEBUG=1` to get the stack trace for a bug report.

## Examples

A `seomator.toml` that uses only keys `audit` acts on:

```toml
[project]
name = "shop"

[crawler]
delay_ms = 250
exclude = ["/cart/**", "/checkout/**", "/account/**"]
drop_query_prefixes = ["utm_", "gclid", "fbclid", "mc_", "_ga", "ref"]

[rules]
disable = ["cwv-*"]

[output]
format = "json"
path = "reports/audit.json"
```

```
$ seomator config validate
Validating configuration...

Config file: /path/to/shop/seomator.toml

✓ Configuration is valid (with warnings)

⚠ rules: a rule filter is in force, so this score is not comparable to an unfiltered audit. `compare` reports the difference rather than calling it a regression.
  Value: {"enable":["*"],"disable":["cwv-*"]}
$ seomator audit https://example.com --crawl -m 25
Note (/path/to/shop/seomator.toml): a rule filter is in force, so this score is not comparable to an unfiltered audit. `compare` reports the difference rather than calling it a regression.
Report saved to: reports/audit.json
$ jq '{url, overallScore, crawledPages}' reports/audit.json
{
  "url": "https://example.com",
  "overallScore": 88,
  "crawledPages": 1
}
```

Local settings override the file:

```
$ seomator config crawler.delay_ms 500
Set crawler.delay_ms = 500 (local)
$ seomator config crawler.delay_ms
500
$ seomator config show | head -9
Merged Configuration
==================================================

Sources (in priority order):
  1. Built-in defaults
  2. Global settings: (not found)
  3. TOML config: /path/to/shop/seomator.toml
  4. Local settings: /path/to/shop/.seomator/settings.json
```

---

## How-to guides

> **Type:** How-to

### How to create a config file from a preset

Write a `seomator.toml` for your project from one of the four presets.

#### Prerequisites

- SEOmator installed: `seomator --version` prints `9.1.0`.
- A terminal open in your project's directory.

#### Steps

1. Pick a preset from [Presets](#presets).
2. Run `init` with `-y`. Without `-y`, `--preset` and `--name` are ignored.

   ```bash
   seomator init --preset ecommerce --name shop -y
   ```

3. Edit `seomator.toml` to suit the site. A typed `-m` on `seomator audit`
   overrides `max_pages`.
4. Check the file:

   ```bash
   seomator config validate
   ```

#### Verification

For `ecommerce`, `config validate` prints `✓ Configuration is valid.` (for
`blog` and `ci` it adds warnings about keys that are not implemented).
`config show` lists the file as source 3, and the preset's values come back
from `config`:

```
$ seomator config show | head -9
Merged Configuration
==================================================

Sources (in priority order):
  1. Built-in defaults
  2. Global settings: (not found)
  3. TOML config: /path/to/shop/seomator.toml
  4. Local settings: (not found)

$ seomator config crawler.include
[
  "/products/**",
  "/categories/**",
  "/collections/**"
]
```

#### Troubleshooting

| Symptom | Fix |
|---|---|
| The file has only `[project]`, and `name` is the directory name | You ran `init` without `-y`. Run it again with `-y` and answer `y` to `Overwrite? (n)`. |
| `Overwrite? (n)` appears, then `Aborted.` | `seomator.toml` already exists. Answer `y`, or delete the file first. |
| `error: option '--preset <type>' argument '...' is invalid` | Use `default`, `blog`, `ecommerce` or `ci`. |
| `seomator audit --crawl` stops at 10 pages although the file says more | Check `seomator config path`: the file you edited may not be the one in use. A typed `-m` also wins over the file. |

### How to run only some rules

Make `seomator audit` and `seomator analyze` skip the rules you name, or run
only those rules.

#### Prerequisites

- A `seomator.toml`. `seomator init -y` creates one.
- The rule IDs you want, from [SEO Audit Rules](./SEO-AUDIT-RULES.md) or the
  `ruleId` fields of `--format json` output.

#### Steps

1. Add a `[rules]` section to `seomator.toml`. To skip rules, list them in
   `disable`:

   ```toml
   [rules]
   disable = ["cwv-*", "a11y-color-contrast"]
   ```

   To run only some rules, list them in `enable` instead:

   ```toml
   [rules]
   enable = ["security-*"]
   ```

2. Check the file. The `rules: a rule filter is in force` warning is expected.

   ```bash
   seomator config validate
   ```

3. Run the audit:

   ```bash
   seomator audit https://example.com
   ```

#### Verification

The audit prints `Note (<path>): a rule filter is in force, ...` on stderr, and
the skipped rules are missing from the report. With the `disable` list above:

```
$ seomator audit https://example.com --no-save --format json 2>/dev/null | grep -cE '"ruleId": "(cwv-|a11y-color-contrast)'
0
```

Without the `[rules]` section, the same command prints `6`. With
`enable = ["security-*"]`, `security` is the only category in the result.

#### Troubleshooting

| Symptom | Fix |
|---|---|
| `disable = ["perf-*"]` still reports `cwv-lcp` and the other Core Web Vitals | Their IDs start with `cwv-`. Add `"cwv-*"`. |
| A pattern matches nothing | Patterns match the whole ID, case included, and the separator is `-`. Start from a category ID such as `core` or `a11y`: `meta-tags/*` and `CORE-*` match nothing. |
| A category is missing from the report | Every rule in it was filtered out. Categories with no rules are dropped, and the overall score is averaged over the rest. |
| `compare` says the audits are not like-for-like | The two audits ran with different filters. Compare audits made with the same `[rules]`. |
| Audits started from `seomator serve` ignore the filter | The dashboard was started in another folder. The run form names the file it reads under "Project settings"; name one with `serve --config`, or choose it there in the desktop app. |

### How to write a JSON report in CI

Make every `seomator audit` in a pipeline write its report to
`reports/audit.json` and set the job's exit code from the score.

#### Prerequisites

- Node.js and SEOmator on the runner.
- Playwright's Chromium (`npx playwright install chromium`), if you pass
  `--cwv`.

#### Steps

1. In the repository root, create the config file and commit it:

   ```bash
   seomator init --preset ci -y
   ```

   It sets `[output] format = "json"` and `path = "reports/audit.json"`.
2. In the CI job, run the audit:

   ```bash
   seomator audit https://example.com
   ```

   For a crawl, add `--crawl`. `audit` takes `max_pages`, `concurrency` and
   `timeout_ms` from the file (the `ci` preset sets `max_pages = 100`), and a
   typed `-m`, `--concurrency` or `--timeout` overrides them:
   `seomator audit https://example.com --crawl -m 50 --concurrency 5`.
3. Let the exit code decide the job: `0` when every gate passed, `1` when one
   failed (a score below `[ci] fail_under` or `--fail-under`, default 70, or a
   `fail_ci` rule), `2` when the audit could not run (bad flag, invalid config,
   unreachable site), `130` when it was cancelled. Treat `1` as a finding and
   `2` as a broken job: the last stderr line of a `1` says which gate failed.
4. Keep `reports/audit.json` as a build artifact. Add `--no-save` if the runner
   should not store audit history in `$SEOMATOR_HOME/audits.db`.

#### Verification

Stdout stays empty. The `Report saved to` line goes to stderr:

```
$ seomator audit https://example.com --no-save
Report saved to: reports/audit.json
$ echo $?
0
$ jq '{url, overallScore}' reports/audit.json
{
  "url": "https://example.com",
  "overallScore": 88
}
```

#### Troubleshooting

| Symptom | Fix |
|---|---|
| Exit code 2, no file, JSON on stdout | The audit failed. Stdout carries `{ "error": true, "code", "message", "hint" }`, for example `"code": "dns"` for a host that does not resolve. Follow the `hint`. |
| The report went to stdout instead of the file | `--format` or `--json` on the command line cancels `[output] path`. Add `-o reports/audit.json`, or drop the flag. |
| A crawl stops at 10 pages | The `seomator.toml` in use sets no `max_pages` (check `seomator config path`), or a typed `-m` lowered it. |
| Exit code 2 with `"code": "playwright-missing"` | Run `npx playwright install chromium` on the runner, or audit without `--cwv`. |
| Exit code 2 with `"code": "config"` | The path given to `--config` does not exist, or `seomator.toml` has an error. `seomator config validate` names every problem. |
| A staging site scores 20 | The site is kept out of search on purpose (noindex, or robots.txt blocks Googlebot). Audit it with `--staging`. |

## Related

- [Quickstart](./quickstart.md): run a first audit
- [Introduction](./introduction.md): what SEOmator checks
- [SEO Audit Rules](./SEO-AUDIT-RULES.md): all 425 rules and their IDs
- [AI Agent Integration](./ai-agent-integration.md): drive SEOmator from an agent
- [Storage Architecture](./STORAGE-ARCHITECTURE.md): the databases under `$SEOMATOR_HOME`
- [The local dashboard](./WEB-DASHBOARD.md): `seomator serve`
- [Technical Architecture](./technical-architecture.md): how the engine fits together
