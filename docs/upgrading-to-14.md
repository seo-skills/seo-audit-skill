# Upgrading to 14.0

14.0 is about large crawls. A crawl keeps each page gzipped once it has read
the page's links, and parses it again only while its rules run, so a crawl
of thousands of heavy pages fits Node's default memory. A crawl that still
nears the heap limit stops starting pages and scores what it fetched. The
site's own link checks have a request pool of their own, and a linked URL
that redirects to another site is no longer scored as the site's page.
`seomator crawl` stores one page per line. This page says which gates and
scores can change, what a script reading the JSON or a stored crawl may
notice, and how to move a pipeline across.

## Before you upgrade

1. **Pin the exact version in CI.** Use `npx -y @seomator/seo-audit@14.0.0`
   (or `"@seomator/seo-audit": "14.0.0"` in `package.json`), not a range. A
   range lets the scoring model change under a pipeline between two runs.
2. **Take a new baseline if you gate a crawl.** Run the crawl you gate on
   once with 14.0 and store it (the default; `--no-save` skips it), and
   compare later runs against that audit, not against one from 13.x. A
   single-page audit is scored as in 13.0 except for the two certificate rules
   below, and for a page with no canonical whose `www.` and bare name redirect
   to one host.
3. **Expect one quiet comparison.** Scores from 14.0 use scoring model 11.
   `compare` reads a 13.x audit (model 10) as measured differently, not as a
   regression, so `compare --fail-on-regression` exits 0 on the first pair
   that crosses the change, whatever moved. The next comparison, 14.0 against
   14.0, gates normally.
4. **Analyze stored crawls before you roll back.** 14.0 reads crawls stored
   by earlier versions (`.seomator/crawls/<id>.json`) and stores new ones as
   `<id>.jsonl`, which 13.x does not read.

## What can change a CI gate

Rules that judge differently change single pages too; they are [listed
below](#rules-that-judge-differently). Of the rest, with the exceptions named in
the table (the certificate rules, and `technical-www-redirect` on a page without
a canonical), only crawls change: `audit --crawl`, the dashboard's and the desktop app's
site audits, MCP `audit_url` with `crawl`, and `analyze` of a crawl stored
by 14.0, which no longer keeps such a page.

| What | 13.x | 14.0 | Gate effect |
|---|---|---|---|
| A linked URL that redirects to another host (the host's `www.` form or bare name is the same site) | Scored as the site's page, with the other site's content | Recorded as a redirect in `coverage.offHost`; not scored, not read for links, and left out of `pages`, `attempted` and `measured`, though it still used one of the crawl's `max_pages` | A `fail_ci` rule that failed only on such a page stops tripping. Cross-page rules (duplicates, hreflang and canonical targets) no longer compare that page, and read the URL as the redirect it is |
| `security-ssl-expiry` (weight 8) | Judged the HSTS header; warned when it was missing or its `max-age` was under a year | Judges the certificate: expired, not yet valid, untrusted or under 2 days left fails, under 14 days warns (less for short-lived certificates) | A gate can now trip on a certificate about to expire. A page with a good certificate and no HSTS header no longer warns here; `security-hsts` still fails it. A certificate that cannot be read is not measured, which exits 1 under `fail_ci` |
| `security-ssl-protocol` (weight 6) | Judged the HSTS header; failed when it was missing, warned without `includeSubDomains` and `preload` | Judges the negotiated TLS version: below 1.2 fails. Not measured on an HTTP page. The advice on the two directives moved to `security-hsts-directives`, which is not scored | A `fail_ci` gate on it stops tripping on a missing HSTS header or an HTTP page: gate `security-hsts` or `security-https` instead |
| A crawl near the heap limit | Died with no report | Stops starting pages and scores what it fetched; `completionState` is `completed-with-gaps` | `min_coverage` (`--min-coverage`) can trip where the run used to crash |
| `security-https-redirect` and `technical-www-redirect` in a crawl | Each page asked at its own path, so a missing page read its own 404 | The site asked once, at the start URL; every page reads that answer | A 404 page that warned now gets the site's own result, `fail` when http does not redirect |
| `technical-www-redirect` on a page without a canonical, when `www.` and the bare name redirect to one host (single pages too) | `fail`: both names answered 200 once redirects were followed | `pass` | A `fail_ci` gate on it stops tripping |
| `geo-markdown-page` in a crawl of more than 50 pages | Every page asked | The 50 pages nearest the start page asked; the rest are not measured. `max_pages` raises it | A `fail_ci` gate on it cannot read the unasked pages |

The start URL is not affected: a start URL that moves to its `www.` form or
to `https` still moves the crawl, and one that redirects to another site is
audited with the warning it had.

## Rules that judge differently

These change a verdict on the same page. A `fail_ci` gate or a `rule_options`
entry on one of them needs a look; the full list of corrected rules is in the
[changelog](../CHANGELOG.md).

| Rule | Before | 14.0 |
|---|---|---|
| `perf-page-weight` | 100 KB warns and 300 KB fails, on the uncompressed HTML | The same limits on the compressed size. The uncompressed size is still reported, and `htmlval-size-limit` judges it |
| `images-broken`, `images-size`, `images-responsive` | The first 20 images; only 404 and 410 were broken | Every image, up to 200 a page. A 400, a 5xx and a domain that does not resolve are broken. A page with images left unchecked is not measured |
| `core-canonical-external` | Always passed | Fails on a canonical to `localhost`, a private address or a reserved name; warns on a hosting platform's own address; not measured without a canonical |
| `geo-noai-signals`, `eeat-ymyl-detection`, `eeat-trust-signals`, `redirect-resource`, `i18n-hreflang-x-default` | Scored, and could never warn or fail | Advisory: reported, not scored |
| `perf-lazy-above-fold` | Warned on any lazy full-width image at the top | Only when the HTML shows it is tall; otherwise not measured without a render |
| `content-thin-vs-site` | Every page against the median of its kind | Against its own section when that median is lower. Index, contact, demo, sign-in and legal pages pass |
| `schema-required-fields` | Top-level and `@graph` nodes | Nested nodes that describe their thing as well: one without its required fields fails |
| `content-placeholder-text`, `content-keyword-stuffing`, `eeat-editorial-policy` | | Fewer false alarms; no new finding |
| `links-inbound-anchor-text` | A linked image had no anchor | Its `alt` is the anchor. An anchor one page gives to three or more addresses is generic, for text links too |
| `a11y-aria-labels` | Passed a link holding only an invisible character | Warns |
| `links-anchor-text`, `a11y-link-text`, `schema-type`, `content-mime-type`, `social-og-url-canonical`, `a11y-landmark-regions`, `links-https-downgrade`, `links-external-valid`, `content-heading-unique` | Charged a defect another rule had charged | Not measured, "counted under" the rule that scores it. Turning that rule off leaves the defect unscored |

## Why scores move

The corrected rules above move scores on single pages and crawls. Apart from them,
a crawl moves when it reaches a link redirecting to another site, because
that page's results leave the averages, and when one of the crawl rules in the
first table reads differently. Any page, crawled or not, can move by the two certificate
rules: up where a good certificate passes and a missing or short HSTS header
used to lose points in three rules, down where the certificate is about to
expire. In builds of 14.0 before its release these two were advisory; they
count toward the score again. Before any of these changed, on 27 recorded sites crawled
to 10 pages and replayed with no network, one URL changed: a shop's
customer-login link, which redirects to its account subdomain. 13.0 scored
the login page (no title, no description); 14.0 records the redirect. The
shop's overall score stayed 88 and its category scores moved by 1 to 5
points; its CI run went from exit 1 to exit 0, because its only `fail_ci`
failures (`core-title-unique`, `content-duplicate-description`) were on the
login page. No result changed on the 269 pages both versions scored.

## Behaviour that changed without breaking anything

- **Memory.** A crawl holds each page as gzipped HTML (about 0.2 MB for a
  400 KB page) instead of its parsed document (7 to 10 MB), and at most four
  parsed pages while scoring. Rules read the same HTML through the same
  parser, so no verdict changes. On a local site of 392 KB pages, 200 pages
  held 38 MiB after the crawl instead of 1,481 MiB, and 1,000 pages finished
  where 13.0 ran out of memory after about 540. Peak memory varies from run to
  run with garbage collection: at 200 pages the process peaked at 531 to
  1,362 MiB, typically 550 to 750 MiB, against 1,963 to 3,234 MiB on 13.0.
  `seomator analyze` reads a stored crawl one page at a time the same way.
- **The stop near the heap limit** reads V8's old generation, the part that
  runs out, as its last full collection left it, so the garbage parsed pages
  leave behind does not count. It keeps 0.1 MB for each page fetched,
  for what the end of a run adds. It stops at 85% of the old
  generation's limit, so with `--max-old-space-size=128` a crawl of small
  pages stops after several hundred and writes its report. To crawl
  further, give Node more memory
  (`NODE_OPTIONS=--max-old-space-size=8192`).
- **The site's own link checks** (the status of every internal link target)
  run before scoring in a request pool of their own, sized like the crawl's
  per-host limit (`per_host_concurrency`), beside the external link checks.
  They used to queue behind external hosts for the external pool's slots.
  The requests are the same.
- **Fewer requests while scoring.** What belongs to the site is asked once per
  crawl, and a link's status check also answers what its redirect rules ask.
- **More image requests.** Every image of a page is checked, not the first 20,
  so a crawl asks for each unique image once. Images on another host are asked
  while the pages are fetched. The images past a page's first 20 are spaced
  like page requests, and a crawl goes on asking for them at most 10 seconds
  after the first 20 of each page are done. A 100-page crawl of a local test
  site with 1,115 images took 47 s instead of 37 s with the images on the site's
  own host, and 36 s instead of 34 s with them on a second host. A page with an
  image nobody reached says how many, and its image checks are not measured. To
  check every image of a large site, raise `max_seconds` under
  `[rule_options."images-broken"]` (at 300, the same crawl took 177 s: five
  requests a second is what `per_host_delay_ms = 200` allows one host). With
  `max_per_page = 20` the images asked for are as before.
- **Phases.** `extras.crawl.phases` gives `{ ms, requests }` for `crawl`,
  `ownLinkChecks`, `externalChecks`, `imageChecks` and `scoring`, and `--verbose`
  prints them on one line. The link and image checks overlap in time.
  `imageChecks` counts the requests made during the crawl too; its time is
  what was left after it.
- **Pages are scored while the crawl runs.** Rules that read one page run as
  soon as it is fetched; the 73 that read the whole site run at the end. The
  results are the same. `extras.crawl.phases.pageRules` gives the time spent
  on the first kind, which is inside `crawl`'s.
- **An audit that is cut short is kept.** A crawl is stored page by page. A
  cancelled or killed one stays as an audit marked `interrupted`, which
  `seomator report <id>` opens. `seomator audit <url> --crawl --resume`
  continues it without fetching its pages again; the flag used to be accepted
  and ignored. See [Interrupted
  crawls](./STORAGE-ARCHITECTURE.md#interrupted-crawls-and---resume).
- **Each audited page's HTML is stored**, compressed, in a new file beside
  `audits.db`: `$SEOMATOR_HOME/html.db`. It is on by default, keeps the last 5
  crawls of a site and at most 1 GB in all, and stores a page that did not change
  only once: real pages of about 350 KB took 30 to 45 KB each. Past a limit the
  oldest crawl's HTML goes; no audit is ever removed. `seomator diff <url>` shows
  what changed on a page between two audits, and `seomator db html` prints one.
  To store none, pass `--no-save-html` or set `save_html = false` under
  [`[storage]`](./configuration.md#storage), and delete `html.db` if it is there.
  Audits stored by earlier versions have no HTML and open as before.
- **The JSON schema version is 10: passing results are counted, not listed.**
  See [below](#reading-the-json-report).
- **Stored audits** follow the same rule, in new tables of `audits.db`
  ([Storage Architecture](./STORAGE-ARCHITECTURE.md#table-audit_rules)).
  Audits stored by earlier versions open, report and compare as before, and
  their rows are not touched. SQL of your own that reads `audit_results`
  finds nothing there for new audits: read `audit_rules` for counts and
  `audit_findings` for what did not pass.
- **Schema 9**, the step before it, added `extras.crawl.stoppedByMemory`
  (always present on a crawl), `extras.crawl.phases`, and
  `coverage.offHost` with `coverage.offHostSample` (present when above
  zero). `coverage.pages`, `attempted`, `measured` and `crawledPages` no
  longer count a URL that redirected off the host; `coverage.finalUrls`
  still says where it landed.
- **Stored crawls.** `seomator crawl` writes `.seomator/crawls/<id>.jsonl`:
  a header line, one line per page and a closing line with the totals,
  renamed from `<id>.jsonl.partial` once complete, so a crawl of any size
  can be stored and read. `analyze`, the crawl list and `db migrate` read
  both formats. The command no longer keeps a page that redirected to
  another host, and says how many there were.
- **MCP** `audit_url` summaries add `coverage.stoppedByMemory`,
  `coverage.stoppedByDeadline`, `coverage.offHost` and
  `coverage.offHostSample` when they apply.

## Reading the JSON report

Schema 10 changes four things in `--format json`:

- `categoryResults[].results` lists `fail`, `warn` and `not-measured` results
  only. A pass is no longer an entry, on a crawl or on a single page.
- `categoryResults[].rules` is new: one entry for each rule that ran, with
  `ruleId`, `weight`, the number of pages it `passed`, `warned`, `failed` and
  was `notMeasured` on, `advisory` and `overridden` when they apply, and
  `passSample`, what it said on the first page it passed on, with up to four
  more in `otherPasses`.
- `pageMetrics` is new: for each audited page its `url`, what became of its
  browser `render`, and `metrics`, every number measured on it by name, pass
  or not. [The names](./STORAGE-ARCHITECTURE.md#page-metrics) do not change.
- `extras.crawl.phases.pageRules` is new.

To get every pass listed as before, run with `--include-passed` or set
`include_passed = true` under `[output]`: `results` then holds the same
entries in the same order as schema 9, next to the new fields.

Scores, `passCount`, `warnCount`, `failCount` and every other field are the
same. The report of a 460-page crawl went from 81 MB to 25 MB.

A script that looked for a pass in `results` reads `rules` instead:

```bash
# schema 9
jq '[.categoryResults[].results[] | select(.ruleId == "core-title-present" and .status == "pass")] | length'
# schema 10
jq '.categoryResults[].rules[] | select(.ruleId == "core-title-present") | .passed'
```

The library's `AuditResult` has the same shape; `new Auditor({
includePassed: true })` lists the passes.

## Reading the LLM report

`--format llm` starts each element on its own line instead of printing the whole
report on one. An XML parser sees no difference. A script that cuts issues out
with a regular expression over a single line needs `--compact`, which prints the
old layout. Findings from advisory rules carry `advisory="true"`.

## Rolling back

Pin `@seomator/seo-audit@13.0.0` again and compare against the 13.x baseline
you kept. Audits stored by 14.0 stay in the database; 13.0 lists them with their
score and counts but shows no findings for them, because it looks for them in
a table 14.0 does not write to. For the same reason its
`compare` of two such audits says "No rules changed status" whatever changed:
only the scores in it are right, so do not gate on it. An interrupted crawl is
listed there with the score of the pages it had, or 0. Their scores used model 11, so `compare` reads them against a 13.x audit as
measured differently. Crawls stored by 14.0 (`.jsonl`) cannot be analysed by
13.x, which does not see them at all: it lists only `.json` crawls. So
`analyze` with no id (or `--latest`) in 13.x opens the newest `.json`
crawl, one stored before the upgrade, and analyses it without a word about
the newer ones. Crawl again with 13.x, or pass the id of the crawl you
mean.
