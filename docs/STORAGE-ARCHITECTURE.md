# Storage Architecture

> **Type:** Reference

SEOmator keeps audit history in SQLite databases under one data directory, and keeps crawls and legacy reports as JSON files in the directory you run it from. This page lists every location, table, column and stored field, the `seomator db` commands, and the storage functions the package exports, as `src/storage/` defines them.

## Data directory

The data directory is `$SEOMATOR_HOME` when that variable holds a non-blank value, and `~/.seomator` otherwise (`getGlobalDir()` in `src/storage/paths.ts`). It is created on first use.

| Path | Format | Written by | Read by |
|---|---|---|---|
| `audits.db` | SQLite | `audit`, `analyze`, `seomator serve`, `seomator mcp` and the desktop app, unless saving is off (see [When an audit is stored](#when-an-audit-is-stored)); `db migrate` for legacy reports | `report`, `compare`, `seomator serve`, `seomator mcp`, the desktop app, `db stats` |
| `audits.db-wal`, `audits.db-shm` | SQLite write-ahead log | SQLite, while a connection is open | SQLite |
| `html.db` | SQLite, mode `0600` | `audit`, `seomator serve`, `seomator mcp` and the desktop app, unless `[storage] save_html = false`. See [Page HTML](#page-html-htmldb). | `diff`, `db html`, `db stats`, `seomator serve`, the desktop app |
| `runs/<audit id>.db` | SQLite, mode `0600` | Every stored crawl, while it runs; removed when it completes. See [Interrupted crawls](#interrupted-crawls-and---resume). | `audit --crawl --resume` |
| `projects/<domain>/project.db` | SQLite | `db migrate` only | `db stats --verbose` only |
| `link-cache.db` | SQLite | `audit`, `analyze` and `seomator mcp`, when they check external links. See [Link cache](#link-cache-link-cachedb). | The same commands; `db stats` prints its size if the file exists |
| `settings.json` | JSON | `seomator config <key> <value> --global` | Every command that loads config |
| `serve.json` | JSON, mode `0600` | `seomator serve` at start-up, removed on shutdown | Scripts and agents that need the dashboard's port and token |

`<domain>` is the hostname of the crawl's start URL, lowercased, with a leading `www.` removed (`extractDomain()`). It is then made safe for a directory name: characters other than `a-z`, `0-9`, `.` and `-` become `_`, runs of `.` or `_` collapse to one, and leading or trailing `.`, `_` and `-` are trimmed (`sanitizeDomain()`).

### Project directory

These paths are relative to the current working directory.

| Path | Written by | Read by |
|---|---|---|
| `.seomator/crawls/<crawl-id>.jsonl` | `seomator crawl` (relative to `--output <path>` when given): a header line, one line per page, and a closing line with the totals; written as `<crawl-id>.jsonl.partial` and renamed once complete. Crawls stored before 9.0 are one `<crawl-id>.json` document, still read. A file cut short, damaged, or in a format this version does not read fails with its name and what is wrong; `analyze` with no id passes it over, says so on stderr, and opens the newest crawl it can read | `seomator analyze` (one page at a time), `db migrate` |
| `.seomator/crawls/<crawl-id>.resume.db` | `seomator crawl`, while it runs: SQLite, mode `0600`, the pages it has so far. Removed when the crawl completes; a stopped crawl's is removed by the next crawl a week later. | `seomator crawl <url> --resume` |
| `.seomator/reports/<report-id>.json` | `audit` or `analyze` with `--json-report` (also the deprecated `--save`) | `seomator report` when the audits database has no match, `db migrate` |
| `.seomator/settings.json` | `seomator config <key> <value>` without `--global` | Every command that loads config |
| `.seomator/crawls.bak/`, `.seomator/reports.bak/` | `db migrate --archive` | `db restore` |

### Identifiers

Audit, crawl and report ids have the form `YYYY-MM-DD-xxxxxx`: the UTC date, then six hex characters from three random bytes (`generateId()` in `src/storage/utils/hash.ts`). Example: `2026-11-18-262601`.

### Timestamps

Every `_at` column in `audits.db` and `project.db` defaults to `datetime('now')`. SQLite writes that as UTC text in the form `YYYY-MM-DD HH:MM:SS`, with no `T` and no zone designator. `parseSqliteUtc()` in `src/storage/sqlite-time.ts` reads these values as UTC. The link cache's `checked_at` is an ISO 8601 string instead.

## When an audit is stored

`audit` and `analyze` decide with `resolvePersistence()` in `src/commands/persistence.ts`. The first matching row wins.

| Condition | Stored in `audits.db` | Legacy JSON report written |
|---|---|---|
| `--no-save` | No | Only with `--json-report` |
| `--save` (deprecated, prints a notice) | Yes, even when `[output] save = false` | Yes |
| `[output] save = false` in `seomator.toml` | No | Only with `--json-report` |
| Default | Yes | Only with `--json-report` |

`seomator serve` and the desktop app store every finished run unless the run request sets `"save": false`. The dashboard's `POST /api/runs` accepts that field; the run form in the UI never sends it. `seomator mcp` stores every finished run unless `[output] save = false` in the `seomator.toml` it reads.

A crawl run by `audit`, `seomator serve`, the desktop app or `seomator mcp` is stored while it runs (`AuditWriter` in `src/storage/audit-writer.ts`):

1. When the run starts, insert the `audits` row with `status = 'running'` and the process that writes it.
2. As pages are scored, write each page's row, its findings and the counts of the rules that ran on it, in one transaction per ten pages or per second, whichever comes first. A page scored during the crawl is written again when the site-wide rules have run on it.
3. At the end, in one transaction: the last pages, the categories, robots.txt and the sitemap, and the `audits` row's status, score and counts, then an `audit_comparisons` row when the same `domain` has an earlier completed audit of the same kind (a crawl for a crawl, one page for one page).

A single-page audit and `analyze` go through `saveAuditToDatabase()` in `src/storage/save-audit.ts`, which writes all of it in one transaction. So does a crawl whose page-by-page writes failed: nothing is lost as long as the run ends. With saving off, nothing is written at any point.

A write that fails with `SQLITE_BUSY`, `SQLITE_BUSY_SNAPSHOT` or `SQLITE_LOCKED` is retried up to 20 times, 500 ms apart (about 10 seconds), before the error surfaces. While a crawl runs it does not wait: the pages stay queued and go with the next write, so two audits can write to one database at the same time. When storing fails, `audit` prints `Could not store this audit in <path>` to stderr and still prints the full report. The exit code does not change.

## Interrupted crawls and `--resume`

A crawl that is cancelled, fails or is killed leaves an audit with `status = 'interrupted'`, holding every page written before it stopped, with the counts and scores of those pages. The rules that need the whole site have not run, so the score covers the others. Every report of it, the dashboard's included, says beside the score that the crawl was interrupted and how many checks did not run, and lists them (`interrupted` in the JSON). History lists, `compare`, trends and the domain list leave it out; `report --list` shows it with its status.

A killed process cannot mark its own audit. Each running audit carries its writer (`writer_pid`, `writer_host`) and a `heartbeat_at` renewed at least every 30 seconds, and opening the database marks as interrupted any run whose process is gone on this machine, or that has been silent for ten minutes (`src/storage/audits-db/runs.ts`).

`seomator audit <url> --crawl --resume` continues the last interrupted crawl of that URL. While a crawl runs, each page's response (and browser render) is kept in `runs/<audit id>.db`, with the settings the run started with. The resumed run is the same crawl run again from its start: pages in that file are answered from it, in the order they first arrived and without waiting out a delay, and everything else is requested. So there is no queue to restore, and on a site that did not change the result is the one an uninterrupted crawl gives.

- The audit keeps its id. Its pages are cleared and written again as they are scored.
- The settings are the first run's: config and the flags that change what is crawled or checked are not read again. `--format`, `-o`, `[output]` and the `[ci]` gates are the new command's.
- Not kept, and so requested again: robots.txt, sitemaps, link checks, a page that failed, was rate-limited or answered with a 5xx, a page still loading when the run stopped, and a URL carrying credentials.
- `--max-duration` counts from the start of the resumed run.
- Its HTML is stored anew as well, every page once; the documents already there are reused. The HTML is stored when the first run and the resuming command both allow it.
- With nothing to resume, it says so and starts a new crawl.
- The file is removed when the crawl completes, and a week after an interrupted one last wrote to it. The next stored crawl does the removing.
- It is the same for every surface: `audit --resume` continues a crawl the dashboard, the desktop app or MCP ran, and **Resume** on an interrupted audit there continues one that `audit` ran. The desktop app refuses a crawl started with `--mobile` or `--simulate-interaction`, which its renderer cannot do, and gives the command instead.
- `run_json` is written whole when the row is created, so an interrupted audit says how it was measured. `compare` skips what an older row did not record.

`seomator crawl <url> --resume` does the same for a crawl that is not an audit, from `.seomator/crawls/<crawl-id>.resume.db` in the same directory (or the same `--output`). The crawl keeps its id, its time and its settings: the config, `--max-pages` and `--ignore-crawl-delay` given with `--resume` are not used. A crawl that is still running is never taken over.

## Audits database (`audits.db`)

Every connection sets `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA foreign_keys = ON` and `PRAGMA busy_timeout = 500` (`initializeAuditsSchema()` in `src/storage/audits-db/schema.ts`). Deleting an `audits` row deletes everything stored under it through `ON DELETE CASCADE`. The dashboard (`DELETE /api/audits/:id`), the desktop app and [`db prune`](#seomator-db-prune) are the only callers that delete, each when a person asks.

### Table `audits`

One row per stored audit.

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. The other tables reference this, not `audit_id`. |
| `audit_id` | TEXT | NOT NULL, UNIQUE | Public id, such as `2026-11-18-262601`. `report <id>`, `compare --against` and the dashboard take this value. |
| `domain` | TEXT | NOT NULL | Hostname of the audited URL as given, with `www.` kept (`domainOf()`). `compare`, score trends and the domain list group by this value, so `www.example.com` and `example.com` are separate histories. Rows created by `db migrate` have a leading `www.` removed. |
| `project_name` | TEXT | | `[project] name`, or `default` when it is empty, for `audit`. The crawl's project for `analyze`, with the same fallback. NULL for the dashboard and the desktop app. |
| `crawl_id` | TEXT | | The legacy report's crawl id on rows created by `db migrate`. NULL otherwise. |
| `start_url` | TEXT | NOT NULL | The audited URL, with any `user:password@` removed. |
| `overall_score` | INTEGER | NOT NULL | Overall score after any score cap. The cap and the uncapped score are in `extras_json`. |
| `total_rules` | INTEGER | DEFAULT 0 | Number of results: one per rule per page, unmeasured ones included. On migrated rows, the legacy report's own total. |
| `passed_count` | INTEGER | DEFAULT 0 | Passing results, summed over categories. Unmeasured and advisory results are not counted here. |
| `warning_count` | INTEGER | DEFAULT 0 | Warnings, counted the same way. |
| `failed_count` | INTEGER | DEFAULT 0 | Failures, counted the same way. |
| `pages_audited` | INTEGER | DEFAULT 1 | Pages the audit covered. |
| `config_json` | TEXT | | The fully resolved config as JSON, for `audit` and `analyze`. NULL for the dashboard and the desktop app. |
| `started_at` | TEXT | DEFAULT `datetime('now')` | When the row was inserted: the start of a crawl, the save time of a single-page audit, of `analyze`, and of every audit stored by earlier versions. On migrated rows, the time of the migration. |
| `completed_at` | TEXT | | When the audit completed. On an interrupted one, the last sign of life. |
| `status` | TEXT | DEFAULT `'running'` | `running`, `completed`, `interrupted` (see [Interrupted crawls](#interrupted-crawls-and---resume)) or `failed`, which is written only by `AuditsDatabase.failAudit()`, called by no command. `compare`, score trends, history lists and the domain list read `completed` rows only. |
| `writer_pid`, `writer_host`, `heartbeat_at` | INTEGER, TEXT, TEXT | | The process writing a crawl, its machine, and when it last wrote. NULL on audits written in one transaction. |
| `links_state` | TEXT | | What the audit has of its [links](#tables-audit_link_targets-audit_links-and-audit_link_edges): `complete`; `partial` while a crawl runs and when it was cut short; `missing` when it was stored without them. NULL when an older version stored it. |
| `link_counts` | INTEGER | | `1` when `audit_pages.inlinks` counts each linking page once. NULL when the audit was stored before that, and a page and each URL redirecting to it were counted separately; the readers say so. |
| `files_state`, `files_left_out`, `files_uncounted` | TEXT, INTEGER, INTEGER | | What the audit has of its [files](#tables-audit_files-and-audit_file_uses), in the words of `links_state`, how many files of other sites were not listed, and how many files pages loaded past the 500 resources a render records of each. |
| `source` | TEXT | | The surface that saved the audit: `cli`, `dashboard`, `desktop`, `mcp` or `api`. `saveAuditToDatabase()` writes `cli` when the caller passes no source. No SEOmator surface writes `api`. NULL on rows written before 3.4.0 and on migrated rows. |
| `engine_version` | TEXT | | SEOmator version that wrote the row, read from `package.json`. NULL on rows written before 3.4.0 and on migrated rows. |
| `run_json` | TEXT | | The run profile. See [The run profile](#the-run-profile-run_json). NULL on rows written before 3.4.0 and on migrated rows. |
| `extras_json` | TEXT | | JSON object of the result's extra sections: `scoreCap`, `waivedCaps`, `overrides` (the `[rules.override]` applied, by rule id), `completion` (how a crawl ended and the counts behind its coverage line: `{ state, attempted, measured, rateLimited, failed, notFetched }`), and every `extras` section except `linkScores`. `custom` keeps only counts; the extracted values are rows of `audit_custom_values`, and Link Scores rows of `audit_link_scores`. A section larger than 1 MB is stored as `{ truncated, bytes }` and left out when read. NULL when there is no section, and on rows written before 8.0. |

### Table `audit_categories`

One row per category that ran. A category left out with `-c`, or whose rules were all filtered out by `[rules]`, does not run and gets no row.

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `audit_id` | INTEGER | NOT NULL, references `audits(id)` | The audit. |
| `category_id` | TEXT | NOT NULL | Category id, such as `core`. UNIQUE together with `audit_id`. |
| `category_name` | TEXT | NOT NULL | Category display name, such as `Core`. On migrated rows, the category id. |
| `score` | INTEGER | NOT NULL | Category score, 0 to 100. |
| `weight` | INTEGER | NOT NULL | The category's weight in the overall score. On migrated rows, 100 divided by the number of categories in the legacy report. |
| `pass_count` | INTEGER | DEFAULT 0 | Passing results in this category. Unmeasured and advisory results are not counted. |
| `warn_count` | INTEGER | DEFAULT 0 | Warnings, counted the same way. |
| `fail_count` | INTEGER | DEFAULT 0 | Failures, counted the same way. |

### Table `audit_rules`

One row per rule of an audit: on how many pages it passed, warned, failed and took no reading. Every score, total and summary comes from these counts. Passing results have no row of their own: a crawl of 450 pages makes 190,000 results, nearly three quarters of them passes. The numbers they were measured at are kept (see [Page metrics](#page-metrics)), and `--include-passed` lists every one in the JSON report of the run.

| Column | Type | Contents |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | Row id, which `audit_findings.rule_ref` names. |
| `audit_id` | INTEGER | The audit. UNIQUE together with `rule_id`. |
| `category_id`, `rule_id`, `rule_name` | TEXT | The rule. |
| `position` | INTEGER | The rule's place in every listing. |
| `weight` | REAL | The rule's weight where it took a reading; `0` when it took none on any page. |
| `advisory` | INTEGER | `1` for an advisory rule, which never counts in a score. |
| `pass_pages`, `warn_pages`, `fail_pages`, `not_measured_pages` | INTEGER | The counts. Their sum is the number of pages the rule ran on. |
| `pass_page_url`, `pass_message`, `pass_details_json` | TEXT | What the rule said on the first page it passed on. NULL when it passed on none. |
| `pass_more_json` | TEXT | What it said on the next four: `[{ pageUrl, message }]`. |

### Table `audit_pages`

One row per URL a run requested, in crawl order. `id` is the page's identity within the audit: refer to it to store more about a page.

| Column | Type | Contents |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | The page's id. |
| `audit_id`, `position` | INTEGER | The audit, and the page's place in it from 0. UNIQUE together. |
| `url` | TEXT | As requested, without credentials. |
| `state` | TEXT | How the request ended. See below. |
| `status_code`, `first_status` | INTEGER | Status of the last response, and of the first: a 301 where the last is the 200 it led to. NULL when there was none. |
| `redirects`, `redirect_target`, `final_url` | INTEGER, TEXT, TEXT | Redirects followed; where the first one pointed (NULL without any); and where they ended, which is the URL itself without any. |
| `error` | TEXT | Why there is no page, when there is none. |
| `schema_types` | TEXT | The schema.org types in the page's structured data, nested ones too: `Product, Offer`. Empty: the page has none. NULL: stored before the column, or not read. |
| `content_type`, `lang`, `page_kind` | TEXT | From the response header, the `<html lang>`, and the page's schema and markup. |
| `depth` | INTEGER | Clicks from the start page along followed links; a redirect is no click. NULL when none lead there. |
| `indexability`, `indexability_reason` | TEXT | `indexable`, `noindex`, `blocked` (robots.txt), `canonicalised`, `redirect`, `error` or `not-a-page`, and why in words. |
| `nofollow` | INTEGER | `1` when a robots directive says nofollow. |
| `noindex` | INTEGER | `1` when a robots directive says noindex, also on a page that `indexability` gives another reason for. NULL: stored before the column, or no page. |
| `hreflang` | TEXT | The hreflang codes in the page's HTML and `Link` header, in lower case: `de, en-gb`. Empty: none. NULL as above. |
| `modified_on` | TEXT | The day the page itself says it was last changed: `2026-05-01`. Empty: it says none. NULL as above. |
| `compression` | TEXT | How its HTML came compressed: `br`, `gzip`, `zstd`, `deflate`, `other` or `none`. NULL as above, or without response headers. |
| `title`, `description`, `h1`, `canonical` | TEXT | From the served HTML. |
| `word_count`, `response_ms`, `size_bytes`, `images` | INTEGER | Words of main content, time to the response, size of the HTML, images. |
| `inlinks`, `outlinks`, `external_links` | INTEGER | Pages of the site with an `<a>` link here, each counted once whatever URLs redirect to it (see `audits.link_counts`); pages of the site linked from here; links to other sites. |
| `in_sitemap` | INTEGER | `1` or `0`: listed in a sitemap the run read. NULL when that is not known. |
| `content_hash` | TEXT | Hash of the visible text. |
| `main_hash` | TEXT | Hash of the main content without what changes on every load (build ids, relative dates, counters): it differs between two audits when the content was edited. |
| `fail_count`, `warn_count`, `not_measured_count` | INTEGER | Findings on this page, those of advisory rules included. `audits.failed_count` and `warning_count` leave advisory rules out, so the pages add up to more. |
| `render_state` | TEXT | What became of the page's browser render. See below. |
| `lcp_ms`, `cls`, `inp_ms`, `fcp_ms`, `ttfb_ms`, `tbt_ms` | REAL | The Core Web Vitals and the timings around them, as measured on this page, pass or not. NULL when not measured. `inp_ms` exists only on a run with `--simulate-interaction`. |
| `dom_nodes` | INTEGER | DOM nodes, from `perf-dom-size`. |

| `state` | Meaning |
|---|---|
| `audited` | The URL answered, with any status, and the rules ran on the answer. |
| `redirect` | Redirects to a page the crawl has under another address. Only `redirect-broken`, `redirect-loop` and `redirect-type` ran, and the columns that describe a page (`title` to `external_links` but `inlinks`, the hashes and the vitals) are NULL: that page's row has them. A URL that stands in for a page with no row of its own is `audited`, with `redirects` above 0; so is every URL that redirects in an audit from before this state. While a crawl runs, or after it was cut short, every URL that redirected has this state until the end decides which of them stand in. |
| `error` | No answer: a network failure, a timeout, or too many redirects. |
| `rate-limited` | Still refused with 429 or 503 after the retries. |
| `redirect-loop` | Redirects that lead back to themselves. Only `redirect-loop` ran. |
| `off-host` | Redirected to another site. No rule ran. |
| `not-html` | Answered with a file (JSON, a feed, plain text, an image), not an HTML page. Its status, `content_type`, `size_bytes` and `inlinks` are kept. No rule ran, and it is not counted as a page. |

| `render_state` | Meaning |
|---|---|
| `off` | The run did not render pages. |
| `done` | The page was measured in the browser. A vital that is NULL is one the browser did not report. |
| `time-limit`, `load-timeout`, `failed` | The render ended without a reading. |
| `skipped` | Nothing of its own to render: no answer, a redirect, another site. |
| NULL | Not stored. |

A URL with no row was not requested. That is not a clean page and not a fixed one: "crawled and clean" is a row with `state = 'audited'`, a 2xx `status_code` and `fail_count + warn_count = 0`. `getRulePageChanges()` counts an issue as fixed only when its page is still such an answer; one whose URL is gone, unreachable or now a 404 goes to `onGonePages`. An error page works the other way round: when `/x` answered 404 and is a page now, what was found on the 404 goes to `unclear`, except the findings about the answer itself (`src/pages/error-pages.ts`), which are fixed.

NULL in any of these columns means not stored or not known, never "empty". A row of an interrupted crawl has NULL for what only the finished crawl knows (`inlinks`, `outlinks`, `in_sitemap`).

### Table `audit_findings`

One row per page a rule did not pass on.

| Column | Type | Contents |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | Row id. |
| `rule_ref` | INTEGER | `audit_rules.id`. |
| `page_id`, `position` | INTEGER | `audit_pages.id`, and that page's position. |
| `status`, `score` | TEXT, INTEGER | `fail` (0), `warn` (50) or `not-measured` (50, never counted). |
| `reason` | TEXT | Why a `not-measured` result took no reading. |
| `message`, `details_json` | TEXT | What the rule said. `details.pageUrl` is left out: it is the page's URL. |
| `addresses_json` | TEXT | Every broken address the finding counted, as a JSON array, for `images-broken` and `links-broken-fragment` when `details_json` lists only the first 10 or 5. Only Compare reads it; reports show what `details_json` lists. NULL when the details have them all, and on a finding stored before the column. |

### Page metrics

Every number a run measures on a page is stored whether or not the check passed, so two audits can be compared on it: an LCP that goes from 1.2 s to 2.4 s passes both times. Some are columns of `audit_pages`: the vitals, `dom_nodes`, `word_count`, `response_ms`, `size_bytes`, `images`, `depth`, `redirects`, `inlinks`, `outlinks` and `external_links`. The others are rows:

| Table | Columns |
|---|---|
| `metrics` | `id` INTEGER PRIMARY KEY, `name` TEXT UNIQUE, `unit` TEXT: one row per metric name, shared by all audits |
| `audit_page_metrics` | `page_id` (`audit_pages.id`), `metric_ref` (`metrics.id`), `value` REAL. Primary key: both ids |

A page with no row for a metric was not measured on it: the check did not apply, was filtered out, or needs a render the run did not make. Names and units do not change once released. The list is `src/pages/page-metrics.ts`:

| Name | Unit | What it is | Read by |
|---|---|---|---|
| `dom_depth` | count | Deepest DOM nesting | `perf-dom-size` |
| `dom_max_children` | count | Most children under one element | `perf-dom-size` |
| `html_transfer_bytes` | bytes | HTML size, compressed | `perf-page-weight` |
| `external_scripts` | count | External scripts | `perf-page-weight` |
| `external_stylesheets` | count | External stylesheets | `perf-page-weight` |
| `inline_js_bytes` | bytes | Inline JavaScript | `perf-js-file-size` |
| `inline_css_bytes` | bytes | Inline CSS | `perf-inline-css-size` |
| `inline_svgs` | count | Inline SVGs | `images-inline-svg-size` |
| `broken_images` | count | Images that do not load | `images-broken` |
| `largest_image_bytes` | bytes | Largest image file, as its server states: of each image the heaviest file common screens load, `src` or one of its `srcset` or `<picture>` | `images-size` |
| `image_file_bytes` | bytes | All image files, as their servers state, read the same way | `images-size` |
| `json_ld_blocks` | count | JSON-LD blocks | `schema-present` |
| `cache_max_age_s` | seconds | Cache lifetime of the HTML | `perf-cache-policy` |
| `cookies` | count | Cookies the response set | `security-cookie-flags` |
| `cert_days_left` | days | Days left on the TLS certificate, negative once it expired; the same for every page of a host | `security-ssl-expiry` |
| `title_length` | characters | Title length | `core-title-length` |
| `title_words` | count | Words in the title | `core-title-length` |
| `title_px` | px | Title width in search results (estimated) | `content-title-pixel-width` |
| `description_length` | characters | Description length | `core-description-length` |
| `description_px` | px | Description width in search results (estimated) | `content-description-pixel-width` |
| `h1_count` | count | H1 headings | `core-h1-present` |
| `headings` | count | Headings, H1 to H6 | `content-heading-hierarchy` |
| `text_length` | characters | Visible text | `content-text-html-ratio` |
| `text_html_percent` | percent | Text share of the HTML | `content-text-html-ratio` |
| `reading_ease` | score | Flesch reading ease (English pages) | `content-reading-level` |
| `words_per_sentence` | ratio | Average words per sentence (English pages) | `content-reading-level` |
| `links_per_100_words` | ratio | Links per 100 words of content | `content-article-links` |
| `similar_pages` | count | Near-duplicate pages | `content-duplicate-near` |
| `highest_similarity` | ratio | Similarity to the closest page (0 to 1) | `content-duplicate-near` |
| `internal_links` | count | Internal links, repeats included | `links-internal-present` |
| `external_domains` | count | Other sites linked to | `links-external-count` |
| `followed_inbound_links` | count | Followed links from the site, repeats included | `links-inbound-mixed-follow` |
| `url_length` | characters | URL length | `url-length` |
| `url_parameters` | count | Query parameters | `url-parameters` |
| `requests` | count | Requests | `perf-download-weight`, rendered runs |
| `transfer_bytes` | bytes | Page weight, transferred | `perf-download-weight`, rendered runs |
| `decoded_bytes` | bytes | Page weight, decoded | `perf-download-weight`, rendered runs |
| `js_requests` | count | Requests for JavaScript files | `perf-download-weight`, rendered runs |
| `js_transfer_bytes` | bytes | Transferred for JavaScript files | `perf-download-weight`, rendered runs |
| `css_requests` | count | Requests for CSS files | `perf-download-weight`, rendered runs |
| `css_transfer_bytes` | bytes | Transferred for CSS files | `perf-download-weight`, rendered runs |
| `image_requests` | count | Requests for image files | `perf-download-weight`, rendered runs |
| `image_transfer_bytes` | bytes | Transferred for image files | `perf-download-weight`, rendered runs |
| `font_requests` | count | Requests for font files | `perf-download-weight`, rendered runs |
| `font_transfer_bytes` | bytes | Transferred for font files | `perf-download-weight`, rendered runs |
| `unused_js_bytes` | bytes | JavaScript loaded and not run | `perf-unused-js`, rendered runs |
| `unused_css_bytes` | bytes | CSS loaded and not used | `perf-unused-css`, rendered runs |
| `lcp_load_delay_ms` | ms | LCP: wait before its resource loads | `cwv-lcp`, rendered runs |
| `lcp_load_ms` | ms | LCP: loading its resource | `cwv-lcp`, rendered runs |
| `lcp_render_delay_ms` | ms | LCP: wait before it is drawn | `cwv-lcp`, rendered runs |
| `rendered_text_length` | characters | Visible text after JavaScript | `js-rendered-content`, rendered runs |
| `links_added_by_js` | count | Links only JavaScript adds | `js-rendered-links`, rendered runs |
| `js_errors` | count | Uncaught JavaScript errors | `js-console-errors`, rendered runs |
| `console_errors` | count | Console errors | `js-console-errors`, rendered runs |
| `failed_requests` | count | Requests that failed | `js-failed-requests`, rendered runs |
| `tap_targets` | count | Tap targets | `a11y-touch-targets`, rendered runs |
| `tap_targets_small` | count | Tap targets under the minimum size | `a11y-touch-targets`, rendered runs |
| `legible_text_percent` | percent | Text large enough to read on a phone | `mobile-font-size`, rendered runs |
| `mobile_content_width_px` | px | Content width on a phone | `mobile-horizontal-scroll`, rendered runs |
| `mobile_word_ratio` | ratio | Words on mobile against desktop | `mobile-parity-content`, rendered runs |
| `mobile_link_ratio` | ratio | Links on mobile against desktop | `mobile-parity-links`, rendered runs |

### Table `audit_site`

What a run read about the site as a whole, one row per audit. No row means not stored: an audit from an earlier version, an interrupted one, or `analyze`. `AuditsDatabase.getSiteFiles(id)` reads it and returns null then.

| Column | Type | Contents |
|---|---|---|
| `audit_id` | INTEGER PRIMARY KEY | The audit. |
| `robots_url` | TEXT | The robots.txt requested. |
| `robots_outcome`, `robots_status`, `robots_problem` | TEXT, INTEGER, TEXT | `ok`; `absent` (a 4xx: the site has none); or `error`, with `HTTP 503`, `timed out` or `network error`. The HTTP status is NULL when nothing answered. |
| `robots_gzip`, `robots_hash`, `robots_truncated` | BLOB, TEXT, INTEGER | The file as served, gzipped, up to 512 K characters, and the SHA-256 of the whole. NULL unless the outcome is `ok`. Credentials in a URL are removed first. |
| `sitemap_urls_gzip` | BLOB | Every URL the sitemaps list, crawled or not, as a gzipped JSON array of at most 50,000. |
| `sitemap_total`, `sitemap_truncated` | INTEGER | How many the run read, and whether the list was cut, here or while reading. |
| `sitemap_complete`, `sitemap_gaps_json`, `sitemap_sources_json` | INTEGER, TEXT, TEXT | Whether every sitemap the site declares was read in full, what was not and why, and the documents read. Only in a complete list does a missing URL mean the site dropped it. |

The list is one compressed value because it is only ever read whole.

### Tables `audit_link_targets`, `audit_links` and `audit_link_edges`

Every link of every page, canonicals and redirects included. Links repeat (a menu puts the same few dozen on each page), so the text is stored once and an edge is three small numbers.

| Table | Columns | Contents |
|---|---|---|
| `audit_link_targets` | `id`, `audit_id`, `url`, `internal`, `page_id`, `verdict`, `status`, `redirects_to`, `reason` | One row per linked URL, without fragment or credentials. `page_id` is the crawled page it is a form of. `verdict` is `ok`, `broken`, `unverified` or `not-checked`, NULL while the crawl runs; `status` its last response; `redirects_to` where its redirects end. |
| `audit_links` | `id`, `audit_id`, `target_id`, `type`, `flags`, `anchor` | One row per distinct link. `type` is 0 link, 1 image, 2 canonical, 3 redirect. `flags` adds up 1 nofollow, 2 sponsored, 4 ugc, 8 inside nav, header or footer. |
| `audit_link_edges` | `page_id`, `position`, `link_id` | One row per link on a page, in document order. |

A crawl writes a page's links with the page. What came of each URL is written with the end of the run, from the pages and the checks the run made: nothing is requested for it. An interrupted crawl has the links of the pages it stored, and knows only the URLs that are exactly one of those pages. `--resume` clears the links with the pages and writes them again. All three are deleted with their audit.

There is no limit on their number. The JSON reports do not carry the list: `seomator links`, `/api/audits/:id/links`, `listAuditLinks()` and `listAllLinks()` query it. The lists of a whole audit (`src/storage/audits-db/all-links.ts`) use the indexes the lists of a page do, and need no others: over a million links a list takes about a second the first time.

### Tables `audit_files` and `audit_file_uses`

The images, scripts and stylesheets the pages use. A layout puts the same files on every page, so a file is stored once and a use is two numbers.

| Table | Columns | Contents |
|---|---|---|
| `audit_files` | `id`, `audit_id`, `url`, `kind`, `source`, `own`, `format`, `verdict`, `status`, `bytes`, `bytes_at_least`, `transfer_bytes`, `redirects_to`, `redirects`, `redirect_status`, `reason` | One row per file, by the address the pages use, without fragment or credentials. `kind` is `image`, `script` or `style`; `source` is where the first page names it (`img`, `srcset`, `poster`, `input`, `svg`, `noscript`, `script`, `link`, `browser`), NULL in an older audit. `own` is 1 on the audited site or a subdomain. `verdict` is `ok`, `broken`, `unverified` or `not-checked`, NULL while the crawl runs. `bytes` is the size after decompression, `transfer_bytes` what the server sends; NULL when not known. `bytes_at_least` is 1 when the file is larger than `bytes`. |
| `audit_file_uses` | `file_id`, `page_id` | One row per file on a page, however often the page uses it. |

A crawl writes a page's files with the page, and what came of each with the end of the run. An interrupted crawl has the files of the pages it stored, none of them checked; `--resume` clears them with the pages and writes them again. Files only a script or a style asked for are listed up to 5,000 on other sites, because an advertising tag asks for a new address on every page. Both tables are deleted with their audit. A crawl of 1,000 pages with 1,667 files, 24 a page, takes 0.6 MB; one with 270 files a page took 4.3 MB for 598 pages.

### Table `audit_results`

One row per rule per page, passes included: how audits were stored through 8.1. Those audits are read from here, unchanged. New audits do not write to it; `db migrate` does. An audit is read from the new tables when it has `audit_rules` rows, and from this one when it has none.

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. Readers return rows in `id` order, which is the order the engine produced them. |
| `audit_id` | INTEGER | NOT NULL, references `audits(id)` | The audit. |
| `category_id` | TEXT | NOT NULL | Category of the rule. |
| `rule_id` | TEXT | NOT NULL | Rule id, such as `core-title-present`. |
| `rule_name` | TEXT | NOT NULL | Rule name from the registry. Falls back to the rule id when the rule is not registered (and on migrated rows). |
| `page_url` | TEXT | NOT NULL | The page this result is for, with any `user:password@` removed. |
| `page_url_hash` | TEXT | NOT NULL | First 16 hex characters of the SHA-256 of `page_url` (`hashUrl()`). Page filters match on this column. |
| `status` | TEXT | NOT NULL | `pass`, `warn`, `fail` or `not-measured`. |
| `score` | INTEGER | NOT NULL | 100 for `pass`, 50 for `warn`, 0 for `fail`, 50 for `not-measured`. |
| `message` | TEXT | NOT NULL | The rule's message. |
| `details_json` | TEXT | | The result's `details` object as JSON, including the `pageUrl` the engine adds to every result. |
| `executed_at` | TEXT | DEFAULT `datetime('now')` | When the row was inserted. |
| `weight` | INTEGER | | The rule's weight for this result. `0` marks a result that took no reading. NULL on rows written before 3.4.0, which readers treat as weight 1. |
| `reason` | TEXT | | Why a `not-measured` result took no reading: `not-applicable`, `not-compared`, `needs-render`, `needs-crawl`, `could-not-verify`, `probe-failed`, `disabled`, `unsupported` or `rule-error`. NULL for measured results, for an unmeasured result whose rule gave no reason, and on rows written before 8.0. |
| `advisory` | INTEGER | | `1` when the result came from an advisory rule, which is reported and never counted in a score. NULL otherwise and on rows written before 8.0. |

A row counts as unmeasured when `weight = 0 OR status = 'not-measured'` (`NOT_MEASURED_SQL` in `src/storage/audits-db/results.ts`). Three encodings exist in stored data:

| Written by | `status` | `weight` | Read as |
|---|---|---|---|
| Before 3.4.0 | `warn` | NULL | Measured warning |
| 3.4.0 to 3.5.0 | `warn` | `0` | Unmeasured |
| 3.6.0 onward | `not-measured` | `0` | Unmeasured |

Unmeasured rows count toward a rule's page total in `getRuleSummaries()` and toward `total_rules`, but never toward a status count, an issue, or a rule diff.

### Table `issues`

Rule failures and warnings grouped per rule, with a priority. Only `db migrate` writes this table, through `generateIssuesFromResults()`. Audits saved by `audit`, `analyze`, the dashboard and the desktop app have no `issues` rows: for them `audit_rules` counts each rule's pages and `audit_findings` lists them.

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `audit_id` | INTEGER | NOT NULL, references `audits(id)` | The audit. |
| `rule_id` | TEXT | NOT NULL | Rule id. |
| `category_id` | TEXT | NOT NULL | Category id. |
| `severity` | TEXT | NOT NULL | `critical` for grouped `fail` rows, `warning` for grouped `warn` rows. `info` is a valid value that the generator never writes. |
| `title` | TEXT | NOT NULL | The rule name. |
| `description` | TEXT | | The result message. Rows of one rule with different messages become separate issues. |
| `affected_pages_count` | INTEGER | DEFAULT 1 | Number of pages in `affected_pages_json`. |
| `affected_pages_json` | TEXT | | JSON array of page URLs. |
| `fix_suggestion` | TEXT | | NULL. The generator does not set it. |
| `priority_score` | INTEGER | DEFAULT 0 | `round(base * log10(affected_pages_count + 1))`, where base is 100 for `critical`, 50 for `warning` and 10 for `info`. |

### Table `audit_comparisons`

One row per saved audit that had an earlier completed audit of the same `domain` and the same kind: a crawl is held against a crawl, and one page against one page. "Earlier" means an earlier `started_at`, with `id` breaking ties. Rows stored by 8.x name the last audit of either kind and stay as they are.

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `current_audit_id` | INTEGER | references `audits(id)` | The audit being saved. |
| `previous_audit_id` | INTEGER | references `audits(id)` | The audit it was compared with. |
| `domain` | TEXT | NOT NULL | The shared domain. |
| `score_delta` | INTEGER | NOT NULL | Current `overall_score` minus previous `overall_score`. |
| `category_deltas_json` | TEXT | | JSON array, one entry per category of the current audit: `{ categoryId, categoryName, previousScore, currentScore, delta, measured: { previous, current } }`. `previousScore` is 0 for a category the previous audit did not have. `measured` says whether each audit has a score for it: where one is `false` its 0 is no score and `delta` no change. Rows stored before 9.1 have no `measured`. |
| `new_issues_count` | INTEGER | DEFAULT 0 | Rules with a `fail` row in the current audit that have a non-`fail` row, or no row, in the previous audit. |
| `fixed_issues_count` | INTEGER | DEFAULT 0 | The same count in the other direction. |
| `compared_at` | TEXT | DEFAULT `datetime('now')` | When the row was inserted. |

The domain list in the dashboard and the desktop app (`listDomains()` in `src/dashboard/queries.ts`) reads `new_issues_count` and `fixed_issues_count` from the row whose `current_audit_id` is each domain's latest audit, and works them out when that row names an audit of the other kind. The score difference comes from the two audits. `seomator compare` and the dashboard's compare view do not read this table: they recompute with `buildComparison()` and `diffRules()`.

### Indexes

| Index | Columns |
|---|---|
| `idx_audits_domain` | `audits(domain)` |
| `idx_audits_started` | `audits(started_at DESC)` |
| `idx_audits_score` | `audits(overall_score)` |
| `idx_audits_status` | `audits(status)` |
| `idx_categories_audit` | `audit_categories(audit_id)` |
| `idx_results_audit` | `audit_results(audit_id)` |
| `idx_results_rule` | `audit_results(audit_id, rule_id)` |
| `idx_results_status` | `audit_results(audit_id, status)` |
| `idx_results_page` | `audit_results(audit_id, page_url_hash)` |
| `idx_issues_audit` | `issues(audit_id)` |
| `idx_issues_severity` | `issues(audit_id, severity)` |
| `idx_issues_priority` | `issues(audit_id, priority_score DESC)` |
| `idx_pages_url` | `audit_pages(audit_id, url)` |
| `idx_findings_rule` | `audit_findings(rule_ref, status, position)` |
| `idx_findings_page` | `audit_findings(page_id)` |
| `idx_link_targets_page` | `audit_link_targets(audit_id, page_id)` |
| `idx_link_targets_verdict` | `audit_link_targets(audit_id, verdict)` |
| `idx_links_audit` | `audit_links(audit_id)` |
| `idx_links_target` | `audit_links(target_id)` |
| `idx_link_edges_link` | `audit_link_edges(link_id)` |
| `idx_comparisons_current` | `audit_comparisons(current_audit_id)` |
| `idx_comparisons_domain` | `audit_comparisons(domain)` |
| `idx_audit_link_scores_audit` | `audit_link_scores(audit_id)` |
| `idx_audit_custom_values_audit` | `audit_custom_values(audit_id)` |

### Schema changes

There is no version table. Opening the database runs `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` for everything above, then adds any missing later column with `ALTER TABLE ... ADD COLUMN` (`ensureColumn()`):

| Column | Type |
|---|---|
| `audit_results.weight` | INTEGER |
| `audits.source` | TEXT |
| `audits.engine_version` | TEXT |
| `audits.run_json` | TEXT |
| `audits.extras_json` | TEXT |
| `audit_results.reason` | TEXT |
| `audit_results.advisory` | INTEGER |
| `audits.writer_pid`, `audits.writer_host`, `audits.heartbeat_at` | INTEGER, TEXT, TEXT |
| `audits.links_state`, `audits.link_counts` | TEXT, INTEGER |
| `audits.files_state`, `audits.files_left_out` | TEXT, INTEGER |
| `audit_pages.redirect_target`, `audit_pages.in_sitemap` | TEXT, INTEGER |
| `audit_pages.render_state`, the six vitals, `audit_pages.dom_nodes` | TEXT, REAL, INTEGER |
| `audit_pages.schema_types` | TEXT |
| `audit_pages.noindex`, `audit_pages.hreflang`, `audit_pages.modified_on`, `audit_pages.compression` | INTEGER, TEXT, TEXT, TEXT |
| `audit_findings.addresses_json` | TEXT |

8.0 also creates two tables, each deleted with its audit through `ON DELETE CASCADE`: `audit_link_scores` (`audit_id`, `url` TEXT, `score` REAL), one row per crawled page with its internal Link Score, and `audit_custom_values` (`audit_id`, `extraction` TEXT, `url` TEXT, `position` INTEGER, `value` TEXT), one row per value a `[[custom.extract]]` pulled, in page order.

The changes are additive: no stored row is rewritten or deleted, and an older SEOmator can keep writing to a database a newer one has opened. It lists audits stored in the new tables with their score and counts, and shows no findings for them, because it looks in `audit_results`. When two processes add the same column at once, the second `duplicate column name` error is ignored.

### Not stored

These parts of an `AuditResult` (`src/types.ts`) have no column:

- `page` (the page snapshot), `coverage` as such (the pages are `audit_pages`, the counts are in `extras_json`), `completionState`, `gate`, `warnings` and `schemaVersion`.
- `timestamp`. `started_at` holds the save time instead.

## The run profile (`run_json`)

`audits.run_json` records how the audit was measured, as an `AuditRunOptions` object (`src/types.ts`).

| Field | Type | Contents | `compare` label | Material |
|---|---|---|---|---|
| `crawl` | boolean | The audit crawled the site (`--crawl`). | crawl mode | No |
| `maxPages` | number | The page limit. For `audit`, the resolved `-m` value (10 by default), stored even for a single-page audit. For `analyze`, the number of stored pages. | page limit | No |
| `concurrency` | number | Concurrent requests. | Not compared | |
| `measureCwv` | boolean | The page was rendered in a browser and Core Web Vitals measured. `true` after `--cwv`. | Core Web Vitals | Yes |
| `mobile` | boolean | A second render at a mobile viewport ran (`--cwv --mobile`). | mobile parity | Yes |
| `simulateInteraction` | boolean | A synthetic interaction ran so INP could be measured (`--cwv --simulate-interaction`). | simulated interaction | Yes |
| `categories` | string[] | The `-c` category filter. `[]` means every category. | categories | Yes |
| `scoringVersion` | number, optional | The scoring model that produced the score, `SCORING_VERSION` in `src/scoring/scoring.ts`. Currently `11`. | scoring model | Yes |
| `enableRules` | string[], optional | `[rules] enable` patterns in force. The CLI default is `["*"]`. | enabled rules | Yes |
| `disableRules` | string[], optional | `[rules] disable` patterns in force. | disabled rules | Yes |
| `staging` | boolean, optional | The audit ran with `--staging`. Written only when true. | staging mode | Yes |
| `ruleOptions` | object, optional | `[rule_options]` values that differ from the rules' defaults, by rule id. Absent when every rule ran on its defaults. | rule options | Yes |
| `timeout` | number | Request timeout in milliseconds. | Not compared | |
| `refresh` | boolean, optional | Every external link was checked again instead of read from the link cache (`--refresh`). Absent, like the next two, in an audit stored before it was recorded: not known. | Not compared | |
| `ignoreCrawlDelay` | boolean, optional | The crawl did not wait out the site's `Crawl-delay`. Crawls only. | Not compared | |
| `maxDuration` | number or null, optional | Seconds after which the crawl stopped asking for pages; null is no limit. Crawls only. | Not compared | |

Example, from `seomator audit https://example.com --staging`:

```json
{"crawl":false,"maxPages":10,"concurrency":3,"measureCwv":false,"mobile":false,"simulateInteraction":false,"categories":[],"scoringVersion":10,"enableRules":["*"],"disableRules":[],"staging":true,"timeout":30000,"refresh":false}
```

### How the profile is assembled

The engine records its own profile on `AuditResult.run`. `saveAuditToDatabase()` stores `{ ...result.run, ...options.run }`: the caller's values win, and the engine supplies the fields the caller left out.

| Surface | Fields the surface sets | Fields that come from the engine |
|---|---|---|
| `seomator audit` | `crawl`, `maxPages`, `concurrency`, `measureCwv`, `mobile`, `simulateInteraction`, `categories`, `timeout` | `scoringVersion`, `enableRules`, `disableRules`, `staging`, `ruleOptions` |
| `seomator analyze` | All fields. `measureCwv`, `mobile` and `simulateInteraction` are always `false`. | None |
| `seomator serve` and the desktop app | `crawl`, `maxPages`, `concurrency`, `measureCwv`, `mobile`, `simulateInteraction`, `categories`, `timeout` | `scoringVersion`, and `enableRules` and `disableRules` as `[]`. These surfaces do not apply `[rules]` filters and do not offer `--staging`. |
| `seomator mcp` | The same fields as `seomator serve` | `scoringVersion`, and `enableRules`, `disableRules` and `ruleOptions` from the `seomator.toml` it reads |

Older rows written by `audit`, the dashboard or the desktop app can lack `scoringVersion`, `enableRules` and `disableRules`, because those surfaces used to store only the fields they set themselves.

## How `compare` reads run profiles

`seomator compare` passes the two audits' `run_json` to `compareRunProfiles()` in `src/storage/audits-db/run-profile.ts`. The dashboard and the desktop app show the same differences, through `compareStored()` in `src/dashboard/comparison.ts`.

- **No profile.** If either audit has no `run_json`, there is no known difference and the audits count as comparable.
- **Fields compared.** Every field in the table above except `concurrency` and `timeout`.
- **How values are shown.** A missing field reads `not recorded`. A missing `staging` reads `false`, so audits that never used `--staging` compare equal. An empty list reads `all`, except an empty `disableRules`, which reads `none`; an `enableRules` of `["*"]` also reads `all`. Other lists are joined with `, `.
- **Material differences.** A difference in a field marked Material makes the pair not like-for-like. `crawl mode` and `page limit` differences are listed as coverage differences only.
- **Effect on `--fail-on-regression`.** When the pair is not like-for-like, `--fail-on-regression` prints `Not failing on regression: ...` and exits 0, whatever the score did. With `--json` that note goes to stderr, so stdout is the JSON document alone. Otherwise it exits 1 when the score dropped or any rule's worst status got worse.
- **Partial audits.** An audit that did not complete makes the pair not like-for-like too. `compare --from`/`--to` refuses one unless `--allow-partial` is given; `--against` takes it, with the notice.
- **Engine version.** Separate from the profile: when both `engine_version` values are known and differ, `compare` prints an `Engine changed` note. It does not affect the exit code.
- **List spelling.** `enableRules` of `[]` (the dashboard and desktop app) and `["*"]` (the CLI) both read `all`, so audits from different surfaces with the same settings compare as like-for-like.

With `--json`, the output carries `comparable` (boolean) and `runDifferences`, an array of `{ option, previous, current, material }`.

Example: a production audit, then the same site with `--staging`:

```text
$ seomator compare example.com --fail-on-regression

Comparing example.com
  previous  2026-11-18-262601  2026-11-18 10:33  score 88
  current   2026-11-18-c76490  2026-11-18 10:34  score 88

  Overall  88 → 88  = 0
  These audits were not measured the same way, so this diff is not a like-for-like comparison:
    staging mode: false → true

  No category scores changed.

  No rules changed status.

  Not failing on regression: the two audits were measured differently, so any difference is not attributable to the site.
```

The exit code is 0. Against an audit stored without a scoring version, the JSON output lists `{ "option": "scoring model", "previous": "not recorded", "current": "5", "material": true }`.

**Score history across a model change.** `getScoreTrend()` returns each audit's `scoringVersion` from `run_json` beside `engineVersion`, or null when the row records none (no `run_json`; one written before 7.0.0, or before 5.0.0 by `analyze`; or one that does not parse). `seomator compare <domain> --trend` prints a line where the model changes and no delta across it, and the dashboard's trend chart breaks its line there. A null next to a recorded version counts as a change; two nulls in a row do not, since nothing tells them apart. `compareRunProfiles()` agrees only when both audits have a `run_json`: next to an audit with none (stored before 3.4.0) it finds no difference, since an unknown profile is not a known one, so `seomator compare` can call a pair like-for-like that the trend and the dashboard mark as a model change. With `--json`, `scoringModelChanges` lists each change as `{ auditId, date, previous, current }`, where `auditId` is the first audit scored by the new model:

```text
$ seomator compare example.com --trend

Score history — example.com

  2026-11-02 10:00   66  █████████████████          crawl, 40 pages
  2026-11-03 10:00   70  ██████████████████         crawl, 41 pages  ▲ +4
  ── scoring model 4 → 5: scores above and below this line are not comparable
  2026-11-04 10:00   82  █████████████████████      crawl, 41 pages
  2026-11-05 10:00   80  ████████████████████       crawl, 41 pages  ▼ -2
```

Each difference is from the audit `compare` would take: the last of the same kind that did not read far less of the site.

## Project databases (`projects/<domain>/project.db`)

One SQLite file per domain, written only by `db migrate` from `.seomator/crawls/*.jsonl` and `*.json`. No command reads crawls back out of these files: `analyze` reads the crawl files. Every connection sets `journal_mode = WAL` and `foreign_keys = ON` (`initializeProjectSchema()` in `src/storage/project-db/schema.ts`).

### Table `projects`

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `domain` | TEXT | NOT NULL, UNIQUE | The domain the file belongs to. |
| `name` | TEXT | | Project name from the crawl. |
| `created_at` | TEXT | DEFAULT `datetime('now')` | Insert time. |
| `updated_at` | TEXT | DEFAULT `datetime('now')` | Last update time. |
| `config_json` | TEXT | | Project config as JSON. |

### Table `crawls`

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `crawl_id` | TEXT | NOT NULL, UNIQUE | The crawl's public id, from the JSON file. |
| `project_id` | INTEGER | NOT NULL, references `projects(id)` | The project. |
| `start_url` | TEXT | NOT NULL | The crawl's start URL. |
| `status` | TEXT | NOT NULL, DEFAULT `'running'` | `running`, `completed`, `failed` or `cancelled`. Migrated crawls are `completed`. |
| `started_at` | TEXT | DEFAULT `datetime('now')` | Insert time. |
| `completed_at` | TEXT | | Completion time. |
| `config_json` | TEXT | | The crawl's config as JSON. |
| `stats_json` | TEXT | | `{ totalPages, duration, errorCount }`. |
| `error_message` | TEXT | | Failure message, when there is one. |

### Table `pages`

| Column | Type | Constraint, default | Contents |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY | Row id. |
| `crawl_id` | INTEGER | NOT NULL, references `crawls(id)` | The crawl. UNIQUE together with `url_hash`. |
| `url` | TEXT | NOT NULL | Page URL. |
| `url_hash` | TEXT | NOT NULL | First 16 hex characters of the SHA-256 of `url`. |
| `status_code` | INTEGER | DEFAULT 0 | HTTP status. |
| `depth` | INTEGER | DEFAULT 0 | Depth as recorded in the JSON crawl. `seomator crawl` records 0 for every page. |
| `content_type` | TEXT | | Content type. |
| `html` | BLOB | | Page HTML, deflated (zlib, level 6) when it is 10 KB or larger and compression makes it smaller. |
| `html_compressed` | INTEGER | DEFAULT 0 | `1` when `html` is deflated. |
| `html_size` | INTEGER | | Uncompressed size in bytes. |
| `headers_json` | TEXT | | Response headers as JSON. |
| `load_time_ms` | INTEGER | | Load time. |
| `ttfb_ms` | INTEGER | | Time to first byte. |
| `cwv_lcp`, `cwv_cls`, `cwv_inp`, `cwv_fcp`, `cwv_ttfb` | REAL | | Core Web Vitals, when the crawl measured them. |
| `error_message` | TEXT | | Fetch error, when there was one. |
| `crawled_at` | TEXT | DEFAULT `datetime('now')` | Insert time. |

`db migrate` fills `url`, `url_hash`, `status_code`, `depth`, the three `html` columns, `headers_json`, `load_time_ms` and the Core Web Vitals columns. It leaves `content_type`, `ttfb_ms` and `error_message` NULL. `seomator crawl` does not store pages that failed to load, so the JSON has none to migrate.

### Tables `links`, `images` and `frontier`

These tables are created in every project database, and no SEOmator command writes rows to them.

| Table | Columns |
|---|---|
| `links` | `id` INTEGER PRIMARY KEY, `page_id` INTEGER NOT NULL references `pages(id)`, `href` TEXT NOT NULL, `href_hash` TEXT NOT NULL, `anchor_text` TEXT, `is_internal` INTEGER DEFAULT 0, `is_nofollow` INTEGER DEFAULT 0, `rel_value` TEXT, `target_status_code` INTEGER, `target_error` TEXT |
| `images` | `id` INTEGER PRIMARY KEY, `page_id` INTEGER NOT NULL references `pages(id)`, `src` TEXT NOT NULL, `src_hash` TEXT NOT NULL, `alt` TEXT, `has_alt` INTEGER DEFAULT 0, `width` TEXT, `height` TEXT, `is_lazy_loaded` INTEGER DEFAULT 0, `loading_attr` TEXT, `srcset` TEXT, `file_size` INTEGER, `format` TEXT |
| `frontier` | `id` INTEGER PRIMARY KEY, `crawl_id` INTEGER NOT NULL references `crawls(id)`, `url` TEXT NOT NULL, `url_hash` TEXT NOT NULL, `depth` INTEGER DEFAULT 0, `priority` INTEGER DEFAULT 0, `status` TEXT DEFAULT `'pending'`, `discovered_at` TEXT DEFAULT `datetime('now')`, UNIQUE(`crawl_id`, `url_hash`) |

Indexes: `idx_crawls_project`, `idx_crawls_status`, `idx_crawls_started` (`started_at DESC`), `idx_pages_crawl`, `idx_pages_status` (`crawl_id, status_code`), `idx_pages_url_hash`, `idx_links_page`, `idx_links_internal` (`page_id, is_internal`), `idx_images_page`, `idx_frontier_crawl`, `idx_frontier_status` (`crawl_id, status`).

## Page HTML (`html.db`)

The HTML of audited pages, for reading it later and for showing what changed on a page between two audits. `src/storage/html-store.ts` reads and writes it; [`[storage]`](./configuration.md#storage) sets what is kept. Deleting the file loses the HTML and nothing else: the audits do not need it.

What is stored:

- For every page of a crawl run by `audit`, `seomator serve`, `seomator mcp` or the desktop app, and for a single-page audit: the HTML as served, decoded to text, before any script ran. With a browser render, the rendered DOM too. A URL that redirected within the site has the document it led to, stored once with that page's. A URL that did not answer has none.
- Not for `analyze`: the crawl file it reads holds the HTML already. Not for audits stored before 9.0.
- Exactly as served, so an address with credentials or a token in the page's own markup stays in it. The file is readable by its owner only.

Each distinct document is stored once, compressed with brotli (quality 5), under the SHA-256 of its text. A page that did not change between two crawls costs one short row the second time. Pages are written while the crawl runs, with the same rules as the audit: a locked database never stops the crawl, the pages wait and go with a later write.

| Table | Columns |
|---|---|
| `crawls` | `audit_id` (the public id), `series` (`site <host>` for a crawl, `page <address>` for a single-page audit; the per-site limit counts within one), `started_at`, `incomplete` (1 when storing stopped before the crawl did), `removed_at` and `removed_reason` (`newer-crawls` or `size-limit`) once its HTML was dropped |
| `pages` | `crawl_id`, `url`, `source_id`, `rendered_id`: which documents a page is. Primary key `(crawl_id, url)`. |
| `documents` | `hash`, `raw_bytes`, `stored_bytes`, `encoding` (`utf8`, or `utf16le` for text UTF-8 cannot carry), `codec` (`br`), `data` |

Limits are applied at the end of every stored audit, and the size limit also before each page is written:

1. The last `html_crawls_per_site` completed crawls of a host keep their HTML. Interrupted crawls are held to the same number among themselves, so they never push out a complete one.
2. While the file is larger than `html_max_mb`, the oldest audit that still has HTML loses it, whichever site it is of. A running audit never does.

Only HTML is ever removed. The audit stays, and its row in `crawls` says why the HTML is gone. Deleting an audit deletes its HTML. Freed space goes back to the disk in small steps (`auto_vacuum = INCREMENTAL`).

It is a file of its own because page HTML is most of the bytes and the least needed part of the history: `audits.db` stays small to copy, and its writes never wait for a blob. In a trial with 929 MB of documents, giving back the space of 5,000 removed ones took 0.3 s in steps of at most 12 ms; the same in one file with the audits takes a `VACUUM` that rewrites the whole history under an exclusive lock (1.9 s). One file per document took 48 MB more disk and has no transactions.

## Link cache (`link-cache.db`)

`src/storage/link-cache.ts` keeps settled external link answers between runs. `audit`, `analyze` and `seomator mcp` open it for each run that checks external links, unless `[external_links] enabled = false` or `cache_ttl_days = 0`; the dashboard and the desktop app do not use it. Only answers for external URLs are kept (the audited site under its `www.` or bare name is not external), and only `ok` answers, 404 and 410: a 5xx or a DNS failure can be a short outage, so it is remembered for the run only. An entry older than `cache_ttl_days` (default 7) is asked again. `audit --refresh` ignores what the cache holds and stores the fresh answers. A cache that cannot open or fails mid-run costs speed, not correctness: the links are checked over the network.

| Column | Type | Constraint | Contents |
|---|---|---|---|
| `url` | TEXT | PRIMARY KEY | The checked URL. |
| `status_code` | INTEGER | NOT NULL | HTTP status, `0` on error. |
| `error` | TEXT | | Error message. |
| `checked_at` | TEXT | NOT NULL | ISO 8601 time of the check. Indexed as `idx_checked_at`. |
| `final_url` | TEXT | | Where the check ended after its redirects; the URL itself when there were none. NULL on a row written before 9.0.0. |

A file written before 9.0.0 gets `final_url` when it is opened, and its rows stay as they are. A row without it does not say whether the link redirects, so the link is asked again the first time a run needs it, and the row replaced. The earlier version can go on using the file: the rows it writes have no `final_url`, and are asked again the same way.

The size of a file is not kept: `images-size` and `crawl-pdf-size` ask for it in every run, so a file made smaller is seen at once.

`LinkCache` options: `ttlDays` (default 7), after which an entry reads as expired, and `dbPath` (default `$SEOMATOR_HOME/link-cache.db`). The connection sets `journal_mode = WAL`.

## `seomator db` commands

`seomator db` has four subcommands. They read and write the data directory and `.seomator/` in the current directory.

### `seomator db migrate`

Moves JSON crawls and legacy reports from `.seomator/` in the current directory into SQLite. When a file could not be imported, the others still are, the file is listed under `Errors`, and the exit code is 2.

| Option | Default | Effect |
|---|---|---|
| `--dry-run` | `false` | Count the files and print where they would go. Writes nothing. |
| `--archive` | `false` | After migrating, rename `.seomator/crawls` to `.seomator/crawls.bak` and `.seomator/reports` to `.seomator/reports.bak`, replacing any existing `.bak` directory. Each directory moves only when at least one of its files migrated. `analyze` and `report` cannot see archived files until `db restore`. |
| `--no-backup` | | Deprecated. Accepted and ignored: files stay in place unless `--archive` is given. |

What it writes:

- **Each crawl file** becomes a `projects` row (if the domain has none yet), a `crawls` row with `status = 'completed'`, and one `pages` row per stored page, all in one transaction: a file that cannot be read to its end (a damaged line) leaves no row behind and is listed under `Errors`. A crawl id already present with `status = 'completed'` is skipped and counted under `Crawls skipped`; one present with any other status (an import an earlier version left part-way) is deleted and imported again.
- **Each report file** becomes an `audits` row with the report's id, then `audit_categories` and `audit_results` rows (every result filed under the report URL, with weight 1), then `issues` rows. `source`, `engine_version` and `run_json` stay NULL. A report already migrated is skipped and counted under `Reports skipped`.
- **`audits.db`** is opened, and created if missing, even when there are no report files.

```text
$ seomator db migrate --dry-run
SEOmator Database Migration

Files to migrate, in /path/to/shop/.seomator:
  Crawl files: 2, 1 already imported
  Report files: 0

Dry run mode - no changes will be made

Would migrate to:
  Crawls → /Users/you/.seomator/projects/<domain>/project.db
  Reports → /Users/you/.seomator/audits.db
```

With nothing to migrate, it prints `No JSON files found to migrate.` and the two paths it looks for.

### `seomator db stats`

Prints the project databases with their file sizes, the size of `audits.db`, what [page HTML](#page-html-htmldb) takes, the size of `link-cache.db` (or `Not created yet`), and a `Pending Migration` block when `.seomator/crawls/` or `.seomator/reports/` in the current directory hold crawl or report files that were not imported yet (a file is known by its name, which is its id). The block names that directory: both commands look in the current one, wherever `SEOMATOR_HOME` is. When the data directory does not exist, it prints `No SEOmator data found.` and the expected location.

| Option | Default | Effect |
|---|---|---|
| `-v`, `--verbose` | `false` | Also print row counts: crawls, pages, links and images per project database, and audits, results, pages, issues and comparisons for `audits.db`. `Results` counts passing results too, which new audits keep as counts. |

```text
$ seomator db stats --verbose
SEOmator Database Statistics

Project Databases:
  No project databases found

Audits Database:
  Size: 388.0 KB
  Audits: 2
  Results: 796
  Issues: 0
  Pages: 2
  Comparisons: 1

Page HTML:
  Size: 16.5 MB
  Audits: 2
  Pages: 900, in 441 distinct documents
  Uncompressed: 174.8 MB, stored as 16.0 MB

Link Cache:
  Size: 16.0 KB
```

### `seomator db prune`

Deletes stored audits, with everything stored under them and their [page HTML](#page-html-htmldb). Nothing runs it for you. It needs at least one of the first two options, prints every audit it would delete, and asks before it does.

| Option | Default | Effect |
|---|---|---|
| `--older-than <age>` | | Only audits that ended longer ago than this: a number with `h`, `d` or `w`, such as `90d`. |
| `--keep-latest <n>` | | For each `domain`, keep the newest `n` completed audits, crawls and single pages counted together. Interrupted audits are held to the same number among themselves. |
| `--dry-run` | `false` | Print the list and delete nothing. |
| `-y`, `--yes` | `false` | Do not ask. Needed when stdin or stderr is not a terminal: without it nothing is deleted and the exit code is 2. |

With both, an audit goes only when it is old and not among the newest `n`. An audit that is running, or an interrupted one that `--resume` can continue, is never deleted; the command names those it kept. `audits.db` and `html.db` shrink. While another audit runs or another process holds the file, `audits.db` keeps its size and the next audits use the space.

### `seomator db html <audit> [url]`

With a URL, prints the page's stored HTML to stdout, exactly as stored. Without one, lists the audit's pages that have HTML, with their sizes, and says on stderr when some or all of it is not there. Exits 2 when the audit or the page's HTML is not stored.

| Option | Default | Effect |
|---|---|---|
| `--rendered` | `false` | The browser-rendered DOM instead of the HTML as served. |
| `-o`, `--output <path>` | | Write to a file. |
| `-j`, `--json` | `false` | The page with its hash and sizes, or the list, as JSON. |

`seomator pages [target]` lists an audit's pages or writes them as CSV. See the [command reference](./cli-reference.md#seomator-pages-target).

`seomator diff <url> [before] [after]` compares a page between two audits. See the [command reference](./cli-reference.md#seomator-diff-url-before-after).

### `seomator db restore`

Renames `.seomator/crawls.bak` back to `.seomator/crawls` and `.seomator/reports.bak` back to `.seomator/reports` in the current directory, deleting any directory already at the target name. SQLite data is left in place. With no `.bak` directory it prints `No backup found to restore.` It takes no options.

## Programmatic API

The package root (`@seomator/seo-audit`) exports these storage functions and types:

| Export | Signature or shape |
|---|---|
| `saveAuditToDatabase` | `(result: AuditResult, options?: SaveAuditOptions) => { auditId, id, domain, previousAuditId }`. Options: `projectName`, `config`, `source` (default `'cli'`), `run`, `pages` and `site` (`Auditor.getPageRecords()` and `getSiteFiles()`; without them the stored pages have their URLs and findings only), `links` (`Auditor.getPageLinks()`; a crawl keeps them with `keepLinks: true`), `db` (default the shared instance) and `retry` (`attempts`, default 20; `delayMs`, default 500; `sleep`). All are optional. |
| `getAuditsDatabase` | `() => AuditsDatabase`, the shared instance at `$SEOMATOR_HOME/audits.db`. |
| `closeAuditsDatabase` | `() => void`, closes the shared instance. |
| `AuditsDatabase` | Class. `AuditsDatabase.open(path)` opens a separate connection that the caller must `close()`. Methods cover audits (`createAudit`, `getAudit`, `getAuditById`, `getLatestAudit`, `getPreviousAudit`, `listAudits`, `completeAudit`, `failAudit`, `deleteAudit`, `getAuditCount`, `getAuditedDomains`), categories (`insertCategories`, `getCategories`, `getCategory`), results (`insertResults`, `getResults` (limit 1000 by default), `getAllResults`, `getRuleSummaries` (up to 5 sample pages per rule), `getAuditPages`, `getResultsByRule`, `getResultsByStatus`, `getResultsByPage`, `getFailedResults`, `getResultCounts`, `getFailedRules`), pages (`listPages`, `getPage`, `getPageByUrl`, `getPageFindings`, `getSiteFiles`, `getRulePageChanges`, `getPageFactChanges`, `getPageMetrics`, `getPageMetricChanges`; see [Reading pages](#reading-pages)), issues (`insertIssues`, `getIssues`, `getIssuesBySeverity`, `getCriticalIssues`, `getTopPriorityIssues`, `getIssueCounts`, `generateIssuesFromResults`), comparisons (`buildComparison`, `recordComparison`, `getComparison`, `getComparisonsByDomain`, `getScoreTrend`), plus `getStats()`, `getDb()` and `close()`. |
| `diffRules` | `(previous: HydratedAuditResult[], current: HydratedAuditResult[]) => RuleDiff`. `RuleDiff` has `regressed`, `improved`, `added` and `removed`, each a list of rules compared by worst measured status. |
| `listAudits`, `getAuditDetail`, `compareStored`, `getTrend`, `listDomains` | The read queries the dashboard and the desktop app share, from `src/dashboard/queries.ts`. Each takes an `AuditsDatabase` first. |
| `AuditsDatabase.html` (`HtmlStore`) | Stored [page HTML](#page-html-htmldb), by public audit id: `page(auditId, url, kind?)`, `pages(auditId)`, `status(auditId)` (`state` is `stored`, `partial`, `removed` or `not-stored`, with the sizes and a `message`), `versions(url, kind?)` and `stats()`. |
| `diffStoredPages`, `listPageVersions`, `readStoredPage` | `(db, { url, auditId, against?, document?, view?, raw?, rich?, context?, maxRows?, range? }) => StoredPageDiff`: what `seomator diff --json` prints. The audits that have a page, newest first. One page's HTML, its address matched with or without a last slash. |
| `diffPages` | `(before: string, after: string, { view?, raw?, rich?, addresses?, context?, maxRows?, range? }) => PageDiff`, for any two HTML strings. `addresses` (`{ before?, after? }`) makes the links absolute. |
| `compareChanges`, `compareChangedPages`, `comparePage` | Two audits page by page, from `src/dashboard/comparison.ts`: the one read behind `compare`, the dashboard and the desktop app. See [Comparing two audits](#comparing-two-audits). |
| `listAuditPages`, `getPagesOverview`, `getPageDetail`, `pagesCsv` | `(db, auditId, query)`: the page list behind `seomator pages`, the dashboard and the desktop app, from `src/dashboard/pages.ts`. `query` is `{ filters?, view?, search?, columns?, sort?, limit?, offset? }`; `PAGE_FIELDS` and `PAGE_VIEWS` list what it accepts, and a bad one throws `PageQueryError`. `getPageDetail(db, auditId, url)` is one page in full. |
| `listAllLinks`, `allLinksCsv` | `(db, auditId, query)` and `(db, auditId, query, delimiter)`, from `src/dashboard/links.ts`: [every link of an audit](./WEB-DASHBOARD.md#every-link-of-an-audit), and the same as CSV, a piece at a time. A bad query throws `PageQueryError`. |
| `listAuditLinks`, `listBrokenLinks`, `linksCsv` | `(db, auditId, url, query)` and `(db, auditId, query)`, from `src/dashboard/links.ts`: the [link lists](./WEB-DASHBOARD.md#link-lists) behind `seomator links`, the dashboard, the desktop app and MCP. A bad query throws `PageQueryError`. |
| `listAuditFolders`, `getRuleHistory`, `getSiteRuleHistory`, `listDuplicateGroups` | `(db, auditId, query?)`, or a domain for `getSiteRuleHistory`: issues by folder, an issue's history and duplicate groups, from `src/dashboard/site-views.ts`. See [Folders, histories and duplicates](#folders-histories-and-duplicates). |
| `getSiteReports`, `siteReportsCsv` | `(db, auditId, { sections?, against?, top? })`, from `src/dashboard/site-reports.ts`: the audit in numbers and distributions. Read from the tables above when asked for; nothing is stored for it. See [Reports](./WEB-DASHBOARD.md#reports). |
| `AuditRunOptions`, `AuditSource` | Types for `run_json` and `source`. |

### Reading pages

`AuditsDatabase` methods over the tables above. Each takes `audits.id`, the row id, not the public id.

| Method | Answers with |
|---|---|
| `listPages(auditId, options?)` | `{ total, pages }`, filtered by status code or class, state, indexability, text in the URL or title, content type, page kind, depth, words, findings or none, or a rule that failed or warned; sorted by any field; 100 at a time (`limit: -1` for all). |
| `getPage(pageId)`, `getPageByUrl(auditId, url)` | One page, or null. |
| `getPageFindings(pageId)` | What did not pass on the page: fails, warnings, then what was not measured. |
| `getSiteFiles(auditId)` | robots.txt and the sitemap URLs, or null when they were not stored. |
| `getRulePageChanges(current, previous)` | Per rule, pages that got the issue, lost it, kept it, are new, or are gone. Reads audits stored by earlier versions too. |
| `getPageFactChanges(current, previous, { facts? })` | Pages in both audits whose title, canonical, status, content hash and so on differ, with the value before and after. Needs `audit_pages` on both sides. |
| `getPageMetrics(pageId)` | Every number measured on the page, by metric name. |
| `getPageMetricChanges(current, previous, { metrics? })` | Numbers measured in both audits that differ, page by page, with both values. Response times differ on every run: name the metrics you compare. |

### Comparing two audits

`AuditsDatabase.crawlDiff(current, previous)` compares two audits in SQL, into temporary tables on the connection, so neither audit is loaded into memory. It is built once per pair and the last three pairs are kept. `counts()`, `issues()`, `siteFindings()`, `pages(query)` and `page(url)` read it. Nothing is written to `audits.db` and the schema did not change for it.

- **Pages are matched by URL.** A page that now answers with an error, or redirects elsewhere, is `gone`. One that was not requested or gave no answer is `not-seen`.
- **A URL that redirects in both audits has not changed**, also when the earlier one stored the page behind it: what was found there is `was-error`, not resolved.
- **Values are compared only when both crawls read them.** Titles and the rest need a 2xx page of its own on both sides. A number missing on one side is `not-measured`, never a change.
- **Numbers need to move far enough.** `COUNTED_METRICS` in `crawl-diff-model.ts` holds the least difference per number: 20% and a floor for Core Web Vitals (500 ms for LCP), 5% for DOM nodes, 10% for sizes, any difference for counts. Others, such as response time, are shown and never counted.
- **A check with no reading is neither fixed nor new.** An issue from before counts as resolved only when the check ran on that page again and passed.
- **A finding about the site is compared once.** The rules in `src/audit/site-findings.ts` read robots.txt, the sitemaps or the crawl as a whole and give every page of a host the same answer. `siteFindings()` compares that answer host by host, and it gives no page a kind of change. Their rows are stored per page as before, `issues()` counts them, and both gates of `compare` see them. The list goes by rule id, so any stored audit is read the same way.
- **Audits stored by 8.1 or earlier** have no page rows. Their issues are compared page by page and the rest is reported as not stored.

### Folders, histories and duplicates

These are read from the tables above when asked for: no table, column or index was added for them. The one addition to stored data is `similarities` in the details of `content-duplicate-near`, one number per entry of `similarUrls`; for older audits only the closest page's similarity is known.

- **Folders** come from the URLs of `audit_pages` and the fails and warnings of `audit_findings`. No score is stored per page, so there is none per folder.
- **A history** is the counts of `audit_rules`, audit by audit.
- **Groups of the same content, title, description or H1** come from `audit_pages`; groups of similar content are joined from the pages each finding names, so two members need not be similar to each other.
- **Audits stored by 8.1 or earlier** are answered from `audit_results`, where a check that listed no other page has no groups to give.

`listAudits()` in `src/dashboard/queries.ts` returns completed audits only, unless asked for a `status` (`'all'` for every one). `AuditsDatabase.listAudits()` returns 50 rows by default, newest first, and filters on `domain`, `projectName`, `minScore`, `maxScore`, `since`, `until`, `status`, `limit` and `offset`.

## Examples

Keep a throwaway history while you experiment:

```bash
export SEOMATOR_HOME=$(mktemp -d)
seomator audit https://example.com
ls "$SEOMATOR_HOME"
# audits.db
# html.db
# link-cache.db
```

Read the scoring model and staging flag of stored audits:

```text
$ sqlite3 -header -column "$SEOMATOR_HOME/audits.db" "SELECT audit_id, source, overall_score, json_extract(run_json, '$.scoringVersion') AS scoring, json_extract(run_json, '$.staging') AS staging FROM audits ORDER BY id;"
    audit_id       source  overall_score  scoring  staging
-----------------  ------  -------------  -------  -------
2026-11-18-262601  cli                88        5
2026-11-18-c76490  cli                88        5        1
```

Run an audit without storing it:

```bash
seomator audit https://example.com --no-save
```

## Explanation: design notes

### Why stored runs carry a profile

A score only means something next to another score produced the same way. Every surface that writes to `audits.db` starts with Core Web Vitals off, and each can turn them on for a run: `--render` on the CLI (`--cwv` is its older name), "Core Web Vitals and the rendered page" in the run form shared by the dashboard and the desktop app. A run without a browser render leaves dozens of checks unmeasured, and the score moves for reasons that have nothing to do with the site. Rule filters, staging mode and scoring-model changes do the same. Through 7.0.0 the CLI rendered by default while the run form did not, so before `run_json` was read, `compare --fail-on-regression` could fail a CI build whose only change was which surface produced the baseline. Storing the profile lets `compare` say why two scores differ, and refuse to call a measurement change a regression.

### Why unmeasured results are stored at score 50 with weight 0

`audit_results.score` is `INTEGER NOT NULL`, and every desktop audit with Core Web Vitals off carries unmeasured rows, so a NULL score would fail the insert. The status says the result is unmeasured; weight 0 keeps it out of every average. The weight is written alongside the status so that an older SEOmator reading a newer database still recognises the row.

## Related

- [Technical Architecture](./technical-architecture.md): how an audit runs, how it is scored, and where saving fits.
- [Configuration](./configuration.md): `[output] save`, `[rules]`, `[crawler]` and the other `seomator.toml` keys.
- [Web Dashboard](./WEB-DASHBOARD.md): `seomator serve`, its API and `serve.json`.
- [Desktop App](./ELECTRON-APP.md): the Electron app that shares `audits.db`.
- [Quickstart](./quickstart.md): install SEOmator and run a first audit.
- [AI Agent Integration](./ai-agent-integration.md): reading stored audits and `compare` output from an agent.
- [Documentation index](./README.md): all SEOmator docs.
