# SEOmator SEO Audit Tool & Skill

[![npm version](https://img.shields.io/npm/v/@seomator/seo-audit.svg)](https://www.npmjs.com/package/@seomator/seo-audit)
[![npm downloads](https://img.shields.io/npm/dm/@seomator/seo-audit.svg)](https://www.npmjs.com/package/@seomator/seo-audit)
[![node](https://img.shields.io/node/v/@seomator/seo-audit.svg)](https://www.npmjs.com/package/@seomator/seo-audit)
[![license: MIT](https://img.shields.io/npm/l/@seomator/seo-audit.svg)](./LICENSE)

**SEOmator is a comprehensive SEO audit tool that scans any website against 425 rules across 20 categories** — technical SEO, Core Web Vitals, structured data, accessibility, security headers, and AI/GEO search readiness — and returns a prioritized, actionable report. It ships as a **command-line tool**, an **Electron desktop app**, and a **Claude Code skill**, so you can run an SEO audit from a terminal, a visual dashboard, or directly inside an AI coding agent.

![seomator audit https://books.toscrape.com in a terminal: the categories fill in as they run, then the report opens with an 88/100 score, a bar per category and the first issues](docs/assets/cli-demo.gif)

> **Prefer a web interface?** Try our [Free SEO Audit Tool](https://seomator.com/free-seo-audit-tool) for a visual, browser-based SEO analysis.

> **Downloads and updates:** [downloads.seomator.com](https://downloads.seomator.com/index.html) · [npm](https://www.npmjs.com/package/@seomator/seo-audit). Update an install with `seomator self update`.

## Where SEOmator fits

SEOmator is an SEO audit you can automate and trust the answer of.

- **Built to run unattended.** A CLI with stable exit codes (0 pass, 1 a gate
  failed, 2 the run could not happen), JSON output, CI gates on score,
  coverage and chosen rules, your own checks in `seomator.toml`, and an MCP
  server so an AI agent can run audits and read the findings.
- **Honest about what it measured.** A check it could not take a reading for
  says so and why ("needs a browser render", "could not verify") instead of
  passing. New checks are reported as advisory until they have earned a
  place in the score. A crawl says how many pages it measured, and a site
  that asks it to slow down is respected, not counted as broken.
- **Local and open source.** It runs on your machine, keeps audit history in a
  local SQLite database, and comes with a web dashboard and a desktop app over
  the same engine. Auditing a public site never lets that site point it at
  your private network. A browser render is under the same check over MCP,
  and everywhere else when you set `SEOMATOR_RENDER_GUARD=1`. Without it a
  render (`--render`, and "Render in a browser" in the dashboard and desktop
  app) is the exception: the browser loads a page's own resources without
  that check, because [the check costs
  HTTP/3](docs/configuration.md#browser-renders-and-private-addresses).

What it is not: a tool for exploring every URL of a very large site in a
spreadsheet view, or a source of search-traffic data. A crawl here is sized
for an audit (10 pages by default, up to 10,000 per run on the command line),
and Search Console data is not part of the audit yet.

## Contents

- [Where SEOmator fits](#where-seomator-fits)
- [Features](#features)
- [Installation](#installation)
- [Desktop App](#desktop-app)
- [Quick Start (CLI)](#quick-start-cli)
- [Commands](#commands): audit, serve, compare, pages, diff, report and the rest
- [Dashboard troubleshooting](#dashboard-troubleshooting)
- [Exit Codes](#exit-codes)
- [Categories & Rules](#categories--rules-425-total)
- [Configuration](#configuration)
- [Output Formats](#output-formats)
- [CI/CD Integration](#cicd-integration)
- [Programmatic Usage](#programmatic-usage)
- [Claude Code Skill](#claude-code-skill)
- [FAQ](#faq)
- [Upgrading from 8.1 to 9.0](./docs/upgrading-to-9.md): report layouts, CI gates, scores and defaults that changed
- [Requirements](#requirements)
- [Full documentation](./docs/README.md): guides, references and every config key

## Features

- **425 SEO Audit Rules** across 20 categories
- **Desktop App** - Visual audit dashboard with real-time progress, interactive results, score history, and light/dark theme
- **CLI Tool** - Single page & crawl mode with 6 output formats
- **Core Web Vitals** - LCP, CLS, FCP, TTFB, INP measurement via Playwright
- **JavaScript Rendering Analysis** - Compare raw vs rendered DOM for SPA/CSR sites
- **Per-Asset Checks** - Cache policy, text compression, image sizing, and redirect chains for every subresource loaded during render
- **6 Output Formats** - Console, JSON, NDJSON, HTML, Markdown, and LLM-optimized XML
- **Actionable Reports** - Every rule ships a specific fix suggestion; unmeasurable checks report as "not measured" instead of fake passes
- **AI/GEO Readiness** - Check semantic HTML, AI bot access, and llms.txt
- **Redirect Chain Detection** - Loops, broken redirects, meta/JS redirects
- **HTML Validation** - Doctype, charset, head structure, lorem ipsum detection
- **Cross-Page Analysis** - Sitemap URLs cross-checked against status/canonical/robots.txt, canonical chains & loops, hreflang target validation and reciprocity, duplicate content & H1s, orphan & isolated pages, inbound link quality
- **Concurrent Crawling** - Fast multi-page audits with configurable concurrency
- **SQLite Storage** - Persistent crawl data with compression and audit history
- **Compare Audits** - What changed between any two runs, rule by rule and page by page, in the CLI, the dashboard and the desktop app
- **Page Lists and CSV** - Filter, sort and export every page of an audit with its status, title, canonical, word count and measured numbers
- **Issues by Folder** - Which part of the site the problems are in, folder by folder
- **Duplicate and Similar Pages** - Pages grouped by the same or nearly the same content, title, meta description or H1
- **Link Lists and CSV** - Every link of a crawl: where it is, where it points, its anchor text and what the target answered
- **Page HTML History** - Each audit keeps the HTML it saw (compressed, on your machine, [easy to turn off](./docs/configuration.md#storage)), so `seomator diff` can show what changed on a page
- **Resumable Crawls** - `--resume` continues a crawl that was stopped, without fetching its pages again
- **CI/CD Ready** - Exit codes, JSON output, GitHub Actions & GitLab CI examples
- **TOML Configuration** - Project-level settings with presets and inheritance

## Installation

### From npm (recommended)

```bash
# Install globally
npm install -g @seomator/seo-audit

# Run audit
seomator audit https://example.com
```

> **Note:** The CLI automatically uses your system Chrome, Chromium, or Edge browser for Core Web Vitals measurement (`--cwv`). No additional browser installation is required if you have Chrome installed.

### Update

```bash
seomator self update          # the CLI, and every seo-audit skill copy it installed
seomator self update --check  # only report: exit 0 current, 1 an update exists, 2 could not check
```

A global npm install is updated in place. Installed another way (npx, pnpm, yarn, Volta, Bun, a project dependency, a source checkout), `self update` prints the exact command to run instead.

### Update check and privacy

Once a day, in the background, the CLI asks `https://downloads.seomator.com/latest.json` whether a newer version exists, and prints one line on the terminal when one does. The request carries the CLI version, the operating system and how SEOmator was installed (`seomator-cli/9.0.0 (darwin; installed)`), plus the IP address every request reveals. Nothing about your audits is sent. It never runs in CI, and a command never waits for it.

Turn it off with either:

```bash
seomator config update.check false --global
export SEOMATOR_NO_UPDATE_CHECK=1   # NO_UPDATE_NOTIFIER=1 and DO_NOT_TRACK=1 work too
```

### From source

Build from a copy of the source: a clone of this repository, or a release's source archive once one is listed on [downloads.seomator.com](https://downloads.seomator.com/). An archive is for building, not contributing: it has no git history and no remote. In that folder:

```bash
npm install
npm run build

# Run directly
./dist/cli.js audit https://example.com

# Or link globally
npm link
seomator audit https://example.com
```

## Desktop App

The desktop app provides a visual audit dashboard with real-time progress streaming, interactive results, score history, and light/dark theme support.

![The SEOmator desktop app: audit history, a crawl's report opening on its score and a fix queue ranked by score points, the points strip filtering the queue to one category, the lists of pages, folders and duplicates, and a new audit started from the run form](docs/assets/desktop-app.gif)

`seomator serve` shows the same screens in your browser.

### Download for Mac

**[Download SEOmator for Mac](https://downloads.seomator.com/desktop/SEOmator-mac.dmg)**: always the newest version, for macOS 12 or later on Apple Silicon and Intel, signed and notarized by Apple. Open the disk image and drag SEOmator to Applications. The app does not update itself yet: to update, download it again. Each version and its sha256 are on [downloads.seomator.com](https://downloads.seomator.com/).

There is no Windows or Linux download yet; build those from source.

### Running from source

In a copy of the source (see [From source](#from-source)):

```bash
npm install
npm run rebuild:electron   # Compile the native module for Electron
npm run electron:dev       # Launch with hot reload
```

No build needed for the same screens in a browser: `npx -y @seomator/seo-audit@latest serve`.

### Building

```bash
npm run electron:build    # Production build
npm run electron:pack     # Build + package distributable
```

### Desktop App Features

- **Real-time progress** - Live category-by-category progress as the audit runs
- **The score, then what to fix** - Each audit opens on its score, with a meter and what the next grade costs, then one fix queue ranked by the score points each fix returns. A "Where the points went" strip shows what each category costs the score; pick a column to filter the queue
- **Interactive results** - Expandable rule cards with rule descriptions, affected items, page URL badges, and inline fix suggestions
- **Filter & navigate** - Filter by status (All/Failed/Warnings/Passed/Not measured), click a fix to open its evidence
- **Score history** - Track audit scores over time per domain with trend charts
- **Compare two audits** - Every page that changed, with the old and new title, text or HTML side by side
- **Pages, folders and duplicates** - Filter and export the page list, see which folder the issues are in, and open groups of similar pages
- **Light/dark theme** - Follows your system preference or toggle manually

## Quick Start (CLI)

```bash
# Basic audit
seomator audit https://example.com

# Render in a browser for Core Web Vitals and rendered-page checks (slower)
seomator audit https://example.com --cwv

# Audit specific categories
seomator audit https://example.com -c core,security,perf

# JSON output (for CI/CD or parsing)
seomator audit https://example.com --format json

# HTML report
seomator audit https://example.com --format html -o report.html

# LLM-optimized output (pipe to Claude)
seomator audit https://example.com --format llm | claude "rank these issues by impact and fix the top ones"

# Crawl multiple pages
seomator audit https://example.com --crawl --max-pages 20

# Crawl the whole domain: support., docs., ... each at its own pace
seomator audit https://example.com --crawl -m 500 --include-subdomains

# Full options
seomator audit https://example.com --crawl -m 50 --concurrency 5 --timeout 60000 --format json -o results.json
```

## Commands

### `seomator audit <url>`

Run SEO audit on a URL.

| Option | Alias | Description | Default |
|--------|-------|-------------|---------|
| `--format <type>` | `-f` | Output format: console, json, html, markdown, llm, ndjson | console |
| `--output <path>` | `-o` | Output file path | - |
| `--categories <list>` | `-c` | Comma-separated categories to audit | All |
| `--json` | `-j` | Output as JSON (deprecated, use --format json) | false |
| `--crawl` | - | Enable crawl mode for multiple pages | false |
| `--max-pages <n>` | `-m` | Maximum pages to crawl | 10 |
| `--concurrency <n>` | - | Concurrent requests | 3 |
| `--timeout <ms>` | - | Request timeout in milliseconds | 30000 |
| `--render` | `--cwv` | Render each page in a browser for Core Web Vitals, JavaScript rendering, rendered-asset, accessibility (axe-core), unused code and image sizing checks (slower). `--no-cwv` is still accepted | false |
| `--mobile` | - | Second render at a mobile viewport + mobile-first parity checks (single-page). Implies `--cwv` | false |
| `--simulate-interaction` | - | Scroll and click the page so INP can be measured (reported as synthetic, unscored). Implies `--cwv` | false |
| `--staging` | - | Audit a staging site: waive the noindex and robots.txt caps, and crawl past robots.txt | false |
| `--fail-under <n>` | - | Exit 1 when the score is below n (overrides `[ci] fail_under`) | 70 |
| `--min-coverage <pct>` | - | With `--crawl`: exit 1 when fewer than pct% of the attempted pages were measured | 0 |
| `--max-duration <s>` | - | With `--crawl`: stop requesting pages after s seconds and score what was fetched. Scripts and stylesheets are not asked for after it. Link checks and scoring come after it and are not limited, except that checks of a site that spaces its requests (Crawl-delay, HTTP 429) get at most as long again | no limit |
| `--resume` | - | With `--crawl`: continue the last interrupted crawl of this URL, with its settings and without fetching its pages again | off |
| `--compact` | - | With `--format llm`: the whole report on one line instead of one line per element | off |
| `--json-compact` | - | With `--format json`: no indentation, about a third smaller | off |
| `--include-passed` | - | List every passing check page by page in the JSON report (about 170 KB a page) | off |
| `--ignore-crawl-delay` | - | With `--crawl`: do not honour the site's robots.txt `Crawl-delay` | false |
| `--no-check-sitemap-urls` | - | With `--crawl`: do not check the status of sitemap URLs the crawl did not reach (up to 500 or `--max-pages`). Also leaves them out of the audit | checks on |
| `--no-crawl-sitemap-urls` | - | With `--crawl`: only check the status of sitemap URLs no link led to, instead of auditing them with the page slots left over | audited |
| `--include-subdomains` | - | With `--crawl`: crawl every host under the URL's domain, each with its own robots.txt and pace | start host only |
| `--hosts <list>` | - | With `--crawl`: also crawl these hosts, comma-separated (`*.example.com` is every host under it) | - |
| `--exclude-hosts <list>` | - | Leave these hosts out of a crawl of several | - |
| `--max-pages-per-host <n>` | - | Most pages one host may take of `--max-pages` in a crawl of several | no limit |
| `--phone-layout` | - | With `--crawl --render`: also lay each page out at a phone's width, for font size, horizontal scroll and tap targets | off |
| `--refresh` | `-r` | Check every external link again instead of using the link cache | false |
| `--verbose` | `-v` | Show progress | false |
| `--config <path>` | - | Config file path | - |
| `--no-save` | - | Do not store this audit in your history | - |
| `--no-save-html` | - | Store the audit without its pages' HTML | - |
| `--json-report` | - | Also write the legacy JSON report to .seomator/reports/ | false |

Audits are stored in `~/.seomator/audits.db` by default, which is what
`seomator report`, `seomator compare` and the desktop app read. Set
`SEOMATOR_HOME` to keep that data elsewhere, or `[output] save = false` in
`seomator.toml` to opt a project out.

Each audited page's HTML is stored too, compressed, in `html.db` in the same
folder: for the last 5 crawls of a site and up to 1 GB in all. Past either
limit the oldest HTML goes and its audit stays. `seomator diff` compares it and
`seomator db html` prints it; `--no-save-html` or `[storage] save_html = false`
turns it off. See [`[storage]`](docs/configuration.md#storage).

### `seomator serve`

Run the local dashboard: every audit you have run, in your browser, laid out as
the desktop app lays it out (the score, then the fix queue ranked by score points).

```bash
seomator serve                   # opens http://127.0.0.1:7360
seomator serve --port 0          # pick a free port
seomator serve --no-open         # do not open a browser
```

It reads the same `~/.seomator/audits.db` the CLI writes, binds to loopback
only, and makes no outbound requests apart from the audits you start. Every `/api` request needs the per-launch
token, which is printed once and written to `~/.seomator/serve.json` for agents:

```bash
TOKEN=$(jq -r .token ~/.seomator/serve.json)
curl -s -H "X-SEOmator-Token: $TOKEN" http://127.0.0.1:7360/api/audits | jq
```

Full reference: [docs/WEB-DASHBOARD.md](docs/WEB-DASHBOARD.md).

### `seomator init`

Create a `seomator.toml` config file.

```bash
seomator init                    # Interactive setup
seomator init -y                 # Use defaults
seomator init --preset blog      # Blog preset
seomator init --preset ecommerce # E-commerce preset
seomator init --preset ci        # Minimal CI config
```

### `seomator crawl <url>`

Crawl website without running analysis. Saves data for later analysis with `seomator analyze`.

```bash
seomator crawl https://example.com -m 20
seomator crawl https://example.com --ignore-crawl-delay   # Skip the site's robots.txt Crawl-delay
seomator crawl https://example.com --resume   # Go on with a crawl that was stopped
```

### `seomator analyze [crawl-id]`

Run rules on stored crawl data.

```bash
seomator analyze                           # Analyze latest crawl
seomator analyze --latest                  # Stored in your history by default
seomator analyze 2026-01-23-abc123         # Specific crawl
seomator analyze --min-coverage 90         # Exit 1 when the crawl measured under 90% of its pages
```

### `seomator report [query]`

View and query past audits. Reads your history, falling back to the legacy
JSON reports under `.seomator/reports/`.

```bash
seomator report --list                     # List stored audits
seomator report --project mysite           # Filter by project
seomator report --list --since 2026-09-01  # Stored on or after a date
seomator report 2026-09-02-a1b2c3          # Show one audit
seomator report example.com                # A site's latest finished audit
seomator report example.com --format llm                        # As audit --format prints it; also markdown and html
seomator report example.com --format markdown -o report.md      # To a file
seomator report example.com --url https://example.com/pricing   # Everything found on one page; also json, markdown and llm
seomator report 2026-09-02-a1b2c3 --format json                 # Summary: one entry per check
seomator report 2026-09-02-a1b2c3 --format json --all-findings  # Every finding on every page
```

### `seomator compare [domain]`

What changed between two audits of a site: the latest and the last one of the same
kind before it (a crawl for a crawl, one page for one page), or any two you name. An
earlier crawl that read less than half as many pages is passed over, and named.
Requires at least two stored audits of the same domain.

```bash
seomator audit https://example.com           # run before the deploy
seomator audit https://example.com           # run after

seomator compare example.com                 # the latest audit and the last like it
seomator compare example.com --trend         # score history; marks each scoring model change
seomator compare example.com --trend --issues   # on how many pages each issue was, audit by audit
seomator compare example.com --trend --rule core-title-present   # one issue's history
seomator compare example.com --against 2026-08-31-a1b2c3
seomator compare example.com --json          # machine-readable diff
seomator compare --from 2026-08-31-a1b2c3 --to 2026-09-14-d4e5f6   # any two
seomator compare example.com --changed title,indexability          # only pages with these changes
seomator compare example.com --rule core-title-present             # only pages with this issue
seomator compare example.com --rule core-title-present,images-broken   # several issues, one after another
seomator compare example.com --page https://example.com/pricing    # everything on one page
seomator compare example.com --fail-on-regression   # exit 1 if worse (for CI)
seomator compare example.com --fail-on-new-issues   # exit 1 if an issue appeared on any page
```

Rules are diffed by ID, so a rule that broke and a different one that got fixed
are reported separately rather than cancelling out in a count.

For crawls it also goes page by page: title, description, H1, canonical,
indexability, status code, redirect target, word count and measured numbers
before and after, pages that are new, gone or not crawled this time, the lines
that changed in robots.txt and the URLs the sitemaps gained and lost. Issues are
counted per page: *resolved* means the page was crawled again and now passes. A
finding about the site, such as a redirecting URL in the sitemap, is on every page;
it is listed once under *Site findings* and makes no page "changed". A
page that is gone, was not crawled or was not measured this time is never
counted as fixed. When the HTML of a
page is the same in both audits and a value or an issue is not, the output says that
the page did not change; the measurement did. An interrupted audit is refused unless you pass
`--allow-partial`. Audits stored by 8.1 or earlier have no page data, so only
their issues are compared, and the output says so.

### `seomator mcp`

The audit engine as MCP tools for AI agents, over stdio, registered as
`seomator-audit`.

```bash
claude mcp add seomator-audit -- npx -y @seomator/seo-audit mcp
claude mcp add seomator-audit -- npx -y @seomator/seo-audit mcp --allow-private   # local and intranet sites too
```

Destinations that resolve to loopback, private or link-local addresses are
refused unless the server runs with `--allow-private` (or `--allow-host
<host:port>`), for the audit's own requests and for every request a browser
render makes. See [AI agent integration](docs/ai-agent-integration.md#use-seomator-as-an-mcp-server).

### `seomator explain [rule-id]`

What a rule checks, how much it counts, how to fix what it finds, and the
`[rules.override]` lines to re-rank it or gate CI on it.

```bash
seomator explain core-canonical-present    # One rule
seomator explain --list                    # Every rule id
seomator explain --list security           # The ids in one category
seomator explain url-underscores --json    # For scripts and agents
```

An unknown id exits 2 and names the closest ids.

### `seomator config [key] [value]`

View or modify configuration.

```bash
seomator config --list                     # Show all config
seomator config crawler.max_pages 50       # Set value (a key that does not exist is refused)
seomator config validate                   # Validate config (exit 2 on an error)
seomator config validate --config ci.toml --json
```

### `seomator diff <url> [before] [after]`

Show what changed on one page between two stored audits. With no audit ids it
takes the last two that have the page's HTML.

```bash
seomator diff https://example.com/pricing                 # what a visitor reads
seomator diff https://example.com/pricing --html          # the HTML source
seomator diff https://example.com/pricing 2026-08-31-a1b2c3 2026-09-07-d4e5f6
seomator diff https://example.com/pricing --html --raw    # also hashes, nonces, build ids
seomator diff https://example.com/pricing --context 10    # more unchanged lines around each change (default 3)
seomator diff https://example.com/pricing --rich          # headings, lists and link targets marked
seomator diff https://example.com/pricing --json          # side by side, as JSON
```

What a new build or request changes by itself (hashed file names, nonces, build
ids, tokens, timestamps, generated class names) is left out, and the last lines
say how many such differences there were. A link that points elsewhere, or a
heading of another level, under the same words is counted in the last lines and
shown with `--rich`, as are the alternative texts of images. `--rendered` compares the
browser-rendered DOM of audits run with `--render`.

### `seomator pages [target]`

List the pages of a stored audit, filtered and sorted, or export them as CSV.
`target` is an audit id, or a site for its latest audit.

```bash
seomator pages example.com                                  # the latest audit's pages
seomator pages example.com --view non-indexable             # a ready-made filter
seomator pages example.com --filter "word_count<300" --filter status=200 --sort=-inlinks
seomator pages example.com --filter issue=core-title-present   # pages a check fails or warns on
seomator pages example.com --search pricing --limit 50 --offset 50   # text in the URL or title, second fifty
seomator pages example.com --columns url,status,title,lcp_ms --format csv -o pages.csv
seomator pages example.com --format csv --delimiter semicolon -o sayfalar.csv   # Excel in Turkish
seomator pages example.com --filter robots=noindex-follow --columns url,robots,hreflang,compression,modified_on   # what pages say of themselves
seomator pages --list-fields                                # every column, filter and view
```

A filter is a field, a comparison (`=`, `!=`, `<`, `<=`, `>`, `>=`, `~` for
"contains", `!~`, `:empty`, `:set`) and a value; several values are separated by
commas. `hreflang=en` finds the pages that name that code among others. Quote
filters with `<` or `>`, which the shell reads otherwise. All
filters must match. The table shows 50 pages unless `--limit` says more; CSV and
JSON have them all. The dashboard's page list runs the same query and gives the
same file.

The CSV is UTF-8 with a byte order mark, so Excel reads it as it is. A text that
a spreadsheet would run as a formula (it starts with `=`, `+`, `-` or `@`) gets a
`'` in front.

An audit stored by 8.1.0 or earlier has no list of pages: the command says so
and exits 2. With `--format json` it exits 0 with `"stored": false` and the reason
in `notice`.

### `seomator schema <url>`

Show a page's structured data as a tree, with every issue under the field it is
about: what schema.org's vocabulary does not know or cannot read, and what a
Google rich result requires and is missing. JSON-LD, microdata and RDFa, read
from the HTML a stored audit kept.

```bash
seomator schema https://example.com/mug                     # the latest audit's copy of the page
seomator schema https://example.com/mug --issues            # only the issues
seomator schema https://example.com/mug --source google     # only Google's; or schema.org
seomator schema https://example.com/mug --format csv -o issues.csv   # a row per issue
seomator pages example.com --filter "schema_types~Product" --columns url,schema_types   # pages by type
```

An `error` is a name schema.org does not have or a field Google requires. A
`warning` can be read, though not as it is meant to be, or is a gap in an item
where Google does not say whether it reads a result. A `note` is no mistake
and is in no count: a term schema.org has replaced, a result Google no longer
shows, or a value without a type.
Without stored HTML the command says so and exits 2.

### `seomator links [target]`

Which pages link to a page, what a page links to, which pages carry a broken
link, and every link of a site, from a stored audit.

```bash
seomator links https://example.com/pricing                  # links to it: page, status, anchor text, rel
seomator links https://example.com/pricing --out            # links on it, and what each URL answered
seomator links https://example.com/pricing --out --broken   # only its broken ones
seomator links example.com --broken                         # every broken URL of the site, with the pages that link to it
seomator links https://example.com/pricing --in --rel nofollow --search demo
seomator links example.com --broken --format csv -o broken.csv   # one record per link; tsv and json too
seomator links https://example.com/pricing --audit 2026-12-26-a1b2c3   # another audit than the latest
seomator links https://partner.com/offer                    # links to another site: from the latest audit that has one
seomator links https://partner.com/offer --audit example.com   # from the latest audit of that site
seomator links example.com --all --scope external --rel followed   # every link of the site that matches
seomator links example.com --list targets                   # each linked URL: how many links, on how many pages
seomator links example.com --list anchors --format csv -o anchors.csv   # each anchor text, the same way
```

Each row is one link, also a second one to the same page, with its place
(`content`, or `navigation` for nav, header and footer) and its type: `link`,
`image` (an image is the link; its alt text is the anchor), `canonical` or
`redirect`. The line above the table counts them:

- **links** are the `<a>` links on other pages to this address, and **pages** the
  pages that carry them, each once. `seomator pages` shows that second number as
  `inlinks`.
- **Canonicals** and **redirects** that name the address are listed and counted
  apart: they are not links.
- **Links to a URL that redirects here** are counted apart; `--via-redirects` lists
  them.
- **Links read again** on a URL that only redirects to the page carrying them are
  left out; `--repeated` lists them.
- **The page's links to itself** are left out; `--self` lists them.

`--type`, `--rel`, `--scope`, `--check`, `--placement` and `--status`
narrow the list, `--sort`, `--limit` and `--offset` order and page it. The table
shows 50 rows; CSV, TSV and JSON have them all.

`--all` lists the whole site instead of one page, and `--list` says as what:
`links` (each one, the default), `targets` (each linked URL) or `anchors` (each
text, with its case; for an image the alt text). `--list` alone means `--all` too.
Both take a site or an audit id, not the address of a page.
The filters are the same for all three, so a URL or a text with 12 links has 12
rows under `--list links --target <url>`, or `--anchor <text>`. Links without a
text are counted on a line of their own; `--without-anchor` lists them. Canonicals
and redirects are no links, so they are left out unless `--type` asks for them,
as are links read again (`--repeated`) and links of a page to itself (`--self`).

A linked URL is `ok`, `broken`, `unverified` or `not-checked`. On your site any
4xx or 5xx is broken. On another site 404, 410, a 5xx other than 503, a domain
that does not resolve and a refused connection are; a 403, 429 or timeout there
is `unverified`, because it is often a bot wall. Listing asks no URL again: one
the audit did not request is `not-checked`, and so is a mail address Cloudflare
hid, which a script on the page restores.

An audit stored by an older version has no list of links. The command says so,
JSON has `"stored": false` with the reason in `notice`, and both exit 0. CSV and
TSV have no place to say it, so they write nothing and exit 2.

### `seomator folders [target]`

Where the issues of a stored audit are: for each host and URL folder its pages,
the pages with an issue, fails, warnings, and the checks on the most pages.
`target` is an audit id, or a site for its latest audit.

```bash
seomator folders example.com                                # hosts and their first folders
seomator folders example.com --folder example.com/blog      # what is in one folder
seomator folders example.com --rule core-title-present --affected   # where one check has issues
seomator folders example.com --category images --sort=-share
seomator folders example.com --depth 5 --format csv -o folders.csv
seomator pages example.com --filter folder=/blog            # the pages of a folder
```

A path is a folder when the audit has a URL below it: `/blog/post` makes `/blog`
one. A folder's own address counts as a page in it, and a slash at the end or a
query makes no other folder. Percentages are of the pages the checks ran on.
There is no score per folder: an audit does not store a score per page.

### `seomator duplicates [target]`

Pages of a stored crawl that are duplicates of each other, as groups: the same
content, similar content (with how similar), the same title, meta description or
H1.

```bash
seomator duplicates example.com                             # every kind, open groups first
seomator duplicates example.com --kind title --state open
seomator duplicates example.com --page https://example.com/pricing
seomator duplicates example.com --group <id>                # one group with all its pages
seomator duplicates example.com --format csv -o duplicates.csv      # a row per page
```

A group is `open` when two or more of its pages can be indexed, `canonicalised`
when its pages all name one canonical, and `not-competing` when at most one can
be indexed otherwise, such as with `noindex`. A URL that redirects counts as the
page it leads to, so the groups can hold fewer pages than the check reports; the
table says how many were left out.

For an audit stored by 8.1.0 or earlier the groups come from what its checks
reported, their state is `unknown`, and a kind it did not store says so.

### `seomator files [target]`

The images, scripts and stylesheets the pages of a stored audit use: what each
answers, its size, and on how many pages it is.

```bash
seomator files example.com                              # the files on most pages first
seomator files example.com --check broken --uses 5      # broken ones, and pages that use them
seomator files example.com --kind script --sort=-bytes  # the largest scripts
seomator files example.com --file https://example.com/app.js   # every page that uses it
seomator files example.com --format csv -o files.csv    # a row per file
```

A file is `ok`, `broken`, `unverified` (asked, and refused or not answered) or
`not-checked` (never asked), with the reason. `--check redirect` lists those whose address
redirects, whatever the end of it answers. `--scope`, `--status`, `--bytes`,
`--pages`, `--host`, `--file-format` and `--search` narrow the list too.

The size is the file's own, after decompression; the one the server sends is
beside it in CSV and JSON. A size that is not known is `–`, never 0, and `at
least 10 MB` is a file too large to read to its end. An audit without `--cwv`
has the files its HTML names, `srcset`, posters and `<noscript>` included; one with it also has those that
scripts and styles ask for, such as background images. An audit stored by an
older version has no list and says so.

### `seomator reports [target]`

A stored audit in numbers and distributions, with the change since the crawl
before it: status codes, indexability, links, redirects, titles and
descriptions, duplicates, social tags, languages, speed, and which AI crawlers
robots.txt lets in.

```bash
seomator reports example.com                               # every section
seomator reports example.com --section links,redirects     # only these
seomator reports example.com --against <audit-id>          # or none, for no comparison
seomator reports example.com --top 50                      # longer rankings
seomator reports example.com --format csv -o reports.csv   # a row per number
```

A number the audit does not hold is "not known", with the reason, and not 0. In
JSON and CSV each number has the filters that list what it counted, for
`seomator pages --filter`.

### `seomator db`

Database management.

```bash
seomator db migrate              # Migrate JSON to SQLite
seomator db migrate --dry-run    # Preview migration
seomator db stats -v             # Database statistics, and the disk space page HTML takes
seomator db html <audit>         # List the pages whose HTML an audit has
seomator db html <audit> <url>   # Print one page's stored HTML (-o writes a file)
seomator db prune --older-than 90d --keep-latest 5 --dry-run   # What a clean-up would delete
seomator db restore              # Rollback migration
```

Audits are kept until you delete them. `db prune` deletes those older than
`--older-than` (`90d`, `12w`, `48h`), except the newest `--keep-latest` of each
domain; give one or both. It lists the audits first and asks, or needs `--yes` where
it cannot ask. It never deletes an audit that is running or can be resumed.

### `seomator self doctor`

Check system setup and dependencies.

```bash
seomator self doctor -v          # Verbose diagnostics
```

## Dashboard troubleshooting

The `seomator serve` error messages link here.

#### Port in use

`Port 7360 is in use.` Pass another `--port`, or `--port 0` to take any free port.

#### Missing web assets

The dashboard UI ships in the package as `dist/web`. In an installed package, reinstall: `npm install -g @seomator/seo-audit`. In a source checkout, build it with `npm run web:build`; until then `serve` answers `/api` only.

#### Data directory

`Cannot use the data directory …` means `SEOMATOR_HOME` (default `~/.seomator`) is not writable. Point it at a writable folder: `SEOMATOR_HOME=/tmp/seomator seomator serve`.

#### Startup

`Could not start the dashboard:` is followed by the reason. Run `seomator self doctor -v`, and start with `--verbose` to log one line per request.

## Exit Codes

| Code | Meaning |
|------|---------|
| 0 | Audit passed: the score reached `--fail-under` (default 70) and no `fail_ci` rule failed |
| 1 | A gate failed: the score is below `--fail-under`, a `fail_ci` rule failed, a `fail_ci` rule could not be measured (unless `[ci] unmeasured = "ignore"`), or a crawl measured less than `--min-coverage`. The last line on stderr says which |
| 2 | The command could not do its job: bad flag, invalid config, unreachable URL, an expired certificate, a start page that stays rate-limited, a missing database module |
| 130 | The run was cancelled (Ctrl-C or SIGTERM) |

`seomator self update --check` uses `1` for "an update is available".

Gate a build on the rules that matter to you, whatever the score:

```toml
# seomator.toml
[ci]
fail_under = 80

[rules.override]
"core-canonical-present"   = { fail_ci = true }
"core-description-present" = { priority = "low" }
"url-underscores"          = { priority = "ignore" }
```

Overrides change ranking and CI exit codes, never the score. JSON output carries
the verdict in `gate`: `{ failUnder, score, failedCiRules, unevaluated, skipped, exitCode }`.
Every gate, what a failing one prints, and a complete CI job:
[docs/ci-gates.md](docs/ci-gates.md).

A page that cannot rank fails whatever its other checks score. In a single-page
audit, the overall score is capped while a page-level condition holds: `noindex`
or a robots.txt block (20), an empty page (30), fewer than 20 words of main
content (49), no `<title>` (69). A crawl takes the noindex and robots.txt caps of
its start page, so a site blocked everywhere fails. The report prints the cap
under the score, and JSON keeps the uncapped average in `scoreCap.uncappedScore`.

A staging site is blocked on purpose: audit it with `--staging`. That waives the
noindex and robots.txt caps, crawls past robots.txt, and lists what it waived as
the launch checklist.

## Categories & Rules (425 total)

### Core (28 rules) - 11% weight

| Rule | Description |
|------|-------------|
| `core-title-present` | `<title>` tag exists |
| `core-title-length` | Title should be more than two words (advisory) |
| `core-description-present` | Meta description exists |
| `core-description-length` | Description over 160 characters may be cut (advisory) |
| `core-canonical-present` | Canonical URL exists |
| `core-canonical-valid` | Canonical URL is valid absolute URL |
| `core-viewport-present` | Viewport meta tag exists |
| `core-favicon-present` | Favicon link exists |
| `core-h1-present` | At least one H1 exists |
| `core-h1-single` | Only one H1 exists |
| `core-canonical-header` | HTML canonical and Link header match; the mismatch is scored by `core-canonical-conflicting` (advisory) |
| `core-nosnippet` | Detects nosnippet/max-snippet:0 directives |
| `core-robots-meta` | Checks noindex/nofollow directives |
| `core-title-unique` | Titles should be unique site-wide |
| `core-canonical-conflicting` | HTML and header canonicals should not conflict |
| `core-canonical-to-homepage` | Canonical should not always point to homepage |
| `core-canonical-http-mismatch` | Canonical protocol should match page protocol |
| `core-canonical-loop` | Page is canonicalized to another URL (advisory) |
| `core-canonical-to-noindex` | A noindexed page should not also canonicalize to a different URL |
| `core-canonical-outside-head` | No canonical element outside the `<head>` |
| `core-canonical-attributes` | Canonical elements carry only rel and href attributes, data-* aside |
| `core-canonical-multiple` | Multiple canonical elements should agree |
| `core-canonical-external` | Canonical left on a local or platform host; any other host is reported |
| `core-robots-directive-mismatch` | Robots directives in meta tags and X-Robots-Tag header should be consistent |
| `core-unavailable-after` | A past `unavailable_after` date removes the page from search (advisory) |
| `core-obsolete-robots-directives` | `noodp` and `noydir` do nothing any more (advisory) |
| `core-canonical-fragment` | The canonical URL should not contain `#` (advisory) |
| `core-preview-directives` | Lists the robots directives that limit search previews; warns on `max-image-preview:none` (advisory) |

### Performance (36 rules) - 10% weight

| Rule | Description |
|------|-------------|
| `cwv-lcp` | Largest Contentful Paint (<2.5s pass, >4s fail) |
| `cwv-cls` | Cumulative Layout Shift (<0.1 pass, >0.25 fail) |
| `cwv-inp` | Interaction to Next Paint (<200ms pass, >500ms fail) |
| `cwv-ttfb` | Time to First Byte (≤800ms pass, >1800ms fail) |
| `cwv-fcp` | First Contentful Paint (<1.8s pass, >3s fail) |
| `perf-dom-size` | DOM under 800 nodes passes; over 1500 nodes fails |
| `perf-css-file-size` | No more than 3 external stylesheets |
| `perf-font-loading` | Font-display: swap should be used |
| `perf-preconnect` | Preconnect hints for third-party origins |
| `perf-render-blocking` | Scripts should use async/defer |
| `perf-lazy-above-fold` | Above-fold images should not be lazy-loaded |
| `perf-lcp-hints` | LCP image should be in the HTML, not lazy, with `fetchpriority="high"` (with a render: the element the browser reported) |
| `perf-text-compression` | Responses should use gzip/Brotli compression |
| `perf-brotli` | Prefer Brotli over gzip for better compression |
| `perf-cache-policy` | Static assets should have cache headers |
| `perf-minify-css` | CSS should be minified (with a render: judged from each file's text) |
| `perf-minify-js` | JavaScript should be minified (with a render: judged from each file's text) |
| `perf-unused-js` | JavaScript loaded but not run, needs `--cwv` (advisory) |
| `perf-unused-css` | CSS loaded but unused, needs `--cwv` (advisory) |
| `perf-lcp-subparts` | When LCP is slow, which of its four sub-parts takes the longest, needs `--cwv` (advisory) |
| `perf-cls-unsized-image` | When CLS is high, whether an image without dimensions caused the largest shift, needs `--cwv` (advisory) |
| `perf-response-time` | Time to first byte without a render: 800ms or less passes; over 1800ms fails |
| `perf-http2` | Site should serve its own static files over HTTP/2 or HTTP/3 (with a render: the protocol each file arrived over) |
| `perf-page-weight` | HTML document under 100KB compressed passes; over 300KB fails |
| `perf-js-file-size` | Total inline JavaScript under 50KB passes; over 150KB fails (advisory) |
| `perf-inline-css-size` | Total inline CSS under 50KB passes; over 100KB fails (advisory) |
| `perf-video-for-animations` | Use `<video>` instead of animated GIFs |
| `perf-asset-compression` | Text assets >2KB should be gzip/Brotli compressed (requires render) |
| `perf-asset-cache-policy` | Static assets should be cacheable for at least 30 days, by max-age or Expires; files sent `no-cache`, `no-store`, `must-revalidate` or `private` are not judged, except files with a content hash in the name sent `no-cache` or `must-revalidate` (requires render) |
| `perf-download-weight` | Total download under 4,000 KiB, and no HTML, script or stylesheet over the 2 MB Googlebot reads (the total requires render, advisory) |
| `perf-private-static-cache` | The site's own static files should not be marked `Cache-Control: private` (requires render, advisory) |
| `perf-preconnect-unused` | Every preconnected origin should be used by the page (requires render, advisory) |
| `perf-legacy-javascript` | No polyfills modern browsers do not need |
| `perf-duplicate-js` | A known library is not loaded from more than one script URL |
| `perf-source-maps` | No sourceMappingURL comment in the site's scripts, no SourceMap header |
| `perf-image-encoding` | Images should be <100KB and not legacy BMP/TIFF (requires render) |

### Links (31 rules) - 8% weight

| Rule | Description |
|------|-------------|
| `links-broken-internal` | Internal links should return 200 |
| `links-external-valid` | External links should be reachable |
| `links-external-redirect` | External links that redirect, with the URL each ends at (advisory) |
| `links-internal-present` | Page should have internal links |
| `links-nofollow-appropriate` | nofollow used appropriately |
| `links-anchor-text` | Anchor text should be descriptive |
| `links-depth` | Click distance from the entry point ≤3 (requires `--crawl`) |
| `links-dead-end-pages` | Pages should have outgoing internal links |
| `links-https-downgrade` | HTTPS pages should not link to HTTP |
| `links-external-count` | Warn if >100 external links |
| `links-invalid` | No empty, javascript:, or malformed hrefs |
| `links-malformed-href` | Hrefs that parse but are mistyped: `www.` without a scheme, `https:/`, backslashes in the path (advisory) |
| `links-tel-mailto` | Valid tel: and mailto: link formats |
| `links-redirect-chains` | Links should not go through redirects |
| `links-avoidable-redirect` | Internal links that redirect only for a trailing slash, letter case or http to https (advisory) |
| `links-orphan-pages` | Pages have enough inbound internal links (requires `--crawl`) |
| `links-localhost` | No localhost/127.0.0.1 URLs in production |
| `links-local-file` | No file:// protocol links |
| `links-broken-fragment` | Fragment links should match element IDs |
| `links-excessive` | Fewer than 1,000 links per page |
| `links-onclick` | No onclick-based navigation instead of `<a>` tags |
| `links-whitespace-href` | No whitespace in href attributes |
| `links-non-http-protocol` | No anchor links with non-HTTP protocols (ftp:, intent:) |
| `links-inbound-all-nofollow` | All inbound internal links nofollow, so no link equity (requires `--crawl`) |
| `links-inbound-mixed-follow` | Mixed followed/nofollowed inbound links (requires `--crawl`) |
| `links-inbound-low-quality` | No inbound internal link passes link equity (requires `--crawl`) |
| `links-inbound-anchor-text` | All followed inbound links use generic anchor text (requires `--crawl`) |
| `links-nofollow-internal` | Same-host links should not carry rel=nofollow |
| `links-weak-inbound` | A non-entry page has more than one dofollow inbound link (requires `--crawl`) |
| `links-chrome-inbound` | At least one inbound link sits outside the nav, header, and footer (requires `--crawl`) |
| `links-unreachable-pages` | A page with inbound links can be reached by clicking from the start page (requires `--crawl`) |

### Images (16 rules) - 8% weight

| Rule | Description |
|------|-------------|
| `images-alt-present` | All images should have alt attribute |
| `images-alt-quality` | Alt text should be descriptive |
| `images-dimensions` | Images should have width/height |
| `images-lazy-loading` | Below-fold images should use lazy loading |
| `images-modern-format` | Use WebP/AVIF formats |
| `images-size` | Image files should be under 200KB |
| `images-responsive` | Use srcset for responsive images |
| `images-broken` | Images should not return 404 |
| `images-oversized-delivery` | Images not served much larger than shown, needs `--cwv` (advisory) |
| `images-loaded-not-shown` | Images downloaded but hidden or without a box on screen, needs `--cwv` (advisory) |
| `images-figure-captions` | Figure elements should have figcaption |
| `images-filename-quality` | Use descriptive filenames |
| `images-inline-svg-size` | Inline SVGs should be <5KB |
| `images-picture-element` | Picture elements must have img fallback |
| `images-alt-length` | Alt text should be under 125 characters |
| `images-background-seo` | Content images should use `<img>`, not CSS background |

### Security (27 rules) - 8% weight

| Rule | Description |
|------|-------------|
| `security-https` | Site should use HTTPS |
| `security-https-redirect` | HTTP should redirect to HTTPS |
| `security-hsts` | Strict-Transport-Security header |
| `security-csp` | Content-Security-Policy header |
| `security-x-frame-options` | X-Frame-Options header or CSP frame-ancestors (advisory) |
| `security-x-content-type-options` | X-Content-Type-Options: nosniff (advisory) |
| `security-external-links` | External target="_blank" links have noopener/noreferrer (advisory) |
| `security-form-https` | Form and submit button actions use HTTPS |
| `security-mixed-content` | No HTTP resources on HTTPS pages |
| `security-permissions-policy` | Permissions-Policy header present |
| `security-referrer-policy` | Referrer-Policy header present |
| `security-leaked-secrets` | No exposed API keys or credentials |
| `security-password-http` | Login forms served over HTTPS only |
| `security-protocol-relative` | No protocol-relative URLs (//example.com) |
| `security-ssl-expiry` | SSL certificate is valid, trusted and not about to expire |
| `security-ssl-protocol` | Served over TLS 1.2 or later |
| `security-hsts-directives` | HSTS has includeSubDomains and preload (advisory) |
| `security-cookie-flags` | Session cookies set Secure, HttpOnly and SameSite |
| `security-cookie-lifetime` | Cookies stay within the 400-day browser cap |
| `security-coop` | Cross-Origin-Opener-Policy header isolates the page |
| `security-csp-xss` | CSP should actually constrain script execution |
| `security-info-disclosure` | Headers should not advertise server software/version |
| `security-paste-blocking` | Input fields should not prevent pasting |
| `security-trusted-types` | CSP should require Trusted Types for DOM XSS sinks |
| `security-sri` | Cross-origin scripts and stylesheets set an integrity hash |
| `security-obfuscated-script` | No long, high-entropy inline script hides its text or names and calls eval, Function, or atob |
| `security-brand-impersonation` | Brand sign-in links point at the brand, this site or a known sign-in service |

### Technical SEO (20 rules) - 7% weight

| Rule | Description |
|------|-------------|
| `technical-robots-txt-exists` | robots.txt should return 200 |
| `technical-robots-txt-valid` | robots.txt should have valid syntax |
| `technical-robots-txt-redirects` | robots.txt should be at most five redirects away (advisory) |
| `technical-sitemap-exists` | sitemap.xml should exist |
| `technical-sitemap-valid` | Sitemap should have valid XML structure |
| `technical-url-structure` | URL should use hyphens and have a reasonable length |
| `technical-trailing-slash` | Consistent trailing slash usage |
| `technical-www-redirect` | www/non-www should redirect to one version |
| `technical-404-page` | Custom 404 page should exist |
| `technical-amp-pairing` | The AMP version loads and points back (advisory) |
| `technical-soft-404` | Soft 404 pages should return proper 404 status |
| `technical-server-error` | No 5xx server errors |
| `technical-4xx-non-404` | No 400, 403, 410 client errors |
| `technical-timeout` | Pages should respond within timeout |
| `technical-bad-content-type` | Content-Type header matches actual content |
| `technical-empty-html` | Page should return meaningful, non-empty HTML |
| `technical-form-get-method` | Forms should not send personal data with GET |
| `technical-duplicate-gtm` | No multiple Google Tag Manager containers |
| `technical-duplicate-ga` | No multiple Google Analytics property IDs |
| `technical-consent-mode` | A Google tag is paired with a consent update |

### Crawlability (41 rules) - 5% weight

| Rule | Description |
|------|-------------|
| `crawl-schema-noindex-conflict` | Schema.org and noindex should not conflict |
| `crawl-pagination-canonical` | Paginated pages should self-canonicalize |
| `crawl-sitemap-domain` | Sitemap URLs should match host domain |
| `crawl-noindex-in-sitemap` | Noindexed pages should not be in sitemap |
| `crawl-indexability-conflict` | robots.txt and noindex should not both block |
| `crawl-canonical-redirect` | Canonical should not point through redirects |
| `crawl-sitemap-url-limit` | Sitemap should have <50,000 URLs |
| `crawl-sitemap-size-limit` | Sitemap should be <50MB |
| `crawl-sitemap-duplicate-urls` | No duplicate URLs in sitemap |
| `crawl-sitemap-orphan-urls` | Sitemap URLs should be linked internally |
| `crawl-indexable-not-in-sitemap` | Indexable pages should be in the sitemap (advisory) |
| `crawl-blocked-resources` | Critical resources not blocked by robots.txt |
| `crawl-crawl-delay` | Excessive Crawl-delay slows indexing |
| `crawl-sitemap-in-robotstxt` | robots.txt should reference sitemap |
| `crawl-pagination-broken` | Pagination links should not be broken |
| `crawl-pagination-loop` | No circular pagination chains |
| `crawl-pagination-sequence` | No gaps in pagination sequence |
| `crawl-pagination-noindex` | Paginated pages should not be noindexed |
| `crawl-pagination-orphaned` | Paginated pages should be linked from content |
| `crawl-sitemap-lastmod` | Sitemap lastmod values are valid, not future-dated, and not bulk-identical |
| `crawl-sitemap-hreflang` | Hreflang alternates in this page's sitemap entry: valid codes, full URLs, listed and linking back (advisory) |
| `crawl-blocked-images` | Image URLs should not be disallowed by robots.txt |
| `crawl-pagination-isolated` | Paginated URLs should have incoming internal links (requires `--crawl`) |
| `crawl-sitemap-non-200` | Sitemap URLs should return 200 when crawled (requires `--crawl`) |
| `crawl-sitemap-non-canonical` | Sitemap URLs should not canonicalize to a different URL (requires `--crawl`) |
| `crawl-sitemap-disallowed` | Sitemap URLs should not be disallowed by robots.txt (requires `--crawl`) |
| `crawl-sitemap-cross-duplicates` | URLs should not be declared by multiple sitemaps (requires `--crawl`) |
| `crawl-canonical-to-noindex` | Canonical target should not itself be noindex (requires `--crawl`) |
| `crawl-canonical-to-disallowed` | Canonical target should not be disallowed by robots.txt (requires `--crawl`) |
| `crawl-canonical-chain` | Canonical target should not canonicalize elsewhere (requires `--crawl`) |
| `crawl-canonical-loop` | Canonical targets should not form a loop (requires `--crawl`) |
| `crawl-hreflang-to-noindex` | Hreflang should not point to noindex URLs (requires `--crawl`) |
| `crawl-hreflang-to-disallowed` | Hreflang should not point to robots.txt-disallowed URLs (requires `--crawl`) |
| `crawl-hreflang-disallowed-target` | Disallowed pages should not receive hreflang annotations (requires `--crawl`) |
| `crawl-hreflang-incoming-conflict` | Incoming hreflang annotations should not conflict (requires `--crawl`) |
| `crawl-hreflang-reciprocity` | Hreflang targets should annotate this page in return (requires `--crawl`) |
| `crawl-hreflang-target-canonicalized` | Hreflang targets should be canonical pages, not point elsewhere (requires `--crawl`, advisory) |
| `crawl-isolated-url` | Page should be reachable via ordinary internal links (requires `--crawl`) |
| `crawl-canonical-form-drift` | Canonicals agree on www and scheme, and on the trailing slash of one address (requires `--crawl`) |
| `crawl-sitemap-date-drift` | Sitemap lastmod and schema dateModified fall on the same day |
| `crawl-pdf-size` | Linked PDF files are at most 10 MB |

### Structured Data (25 rules) - 5% weight

| Rule | Description |
|------|-------------|
| `schema-present` | JSON-LD or microdata should exist |
| `schema-valid` | JSON-LD should be valid JSON |
| `schema-type` | @type field should be present |
| `schema-required-fields` | Required fields of Recipe, Event, JobPosting, software and course markup |
| `schema-article` | Validates Article schema properties |
| `schema-article-missing` | A post, news article or guide has Article markup (advisory) |
| `schema-breadcrumb` | Checks BreadcrumbList on non-homepage |
| `schema-faq` | Validates FAQPage schema structure |
| `schema-local-business` | Validates LocalBusiness for local SEO |
| `schema-organization` | Validates Organization schema |
| `schema-product` | Checks Product markup for shopping rich results |
| `schema-review` | Validates Review/AggregateRating schema |
| `schema-video` | Validates VideoObject schema |
| `schema-website-search` | Homepage WebSite markup names the site |
| `schema-entity-id` | Organization, WebSite, Person, and Business entities use an absolute @id (advisory) |
| `schema-rating-scope` | AggregateRating stays on the page it describes, and ratingValue is visible |
| `schema-entity-conflict` | One absolute @id does not carry two logos or two phone numbers (requires `--crawl`) |
| `schema-entity-dangling` | publisher, author, and isPartOf @ids are declared in the crawl (requires `--crawl`) |
| `schema-entity-type-drift` | One absolute @id keeps the same @type (requires `--crawl`) |
| `schema-entity-split` | One organization or person name is not published under two absolute @ids (requires `--crawl`) |
| `schema-main-entity-page` | mainEntityOfPage names this page or its canonical |
| `schema-google-required` | Fields Google requires for a rich result, where no other rule reports them (advisory) |
| `schema-vocabulary-terms` | Type and property names are ones schema.org has (advisory) |
| `schema-vocabulary-usage` | Properties are on types schema.org lists them for (advisory) |
| `schema-vocabulary-values` | Dates, numbers and enumeration members are in schema.org's form (advisory) |

### JavaScript Rendering (17 rules) - 5% weight

| Rule | Description |
|------|-------------|
| `js-rendered-title` | Title present in rendered DOM |
| `js-rendered-description` | Meta description present in rendered DOM |
| `js-rendered-h1` | H1 present in rendered DOM |
| `js-rendered-canonical` | Canonical present in rendered DOM |
| `js-canonical-mismatch` | Canonical matches between raw and rendered HTML |
| `js-noindex-mismatch` | Noindex consistent between raw and rendered HTML |
| `js-title-modified` | Title not changed by JavaScript |
| `js-description-modified` | Description not changed by JavaScript |
| `js-h1-modified` | H1 not changed by JavaScript |
| `js-rendered-content` | Main content present without JavaScript dependency |
| `js-rendered-links` | Navigation links present without JavaScript |
| `js-blocked-resources` | Critical JS not blocked by robots.txt |
| `js-ssr-check` | Server-side rendering detected |
| `js-ajax-crawling-scheme` | No `#!` URLs, which Google no longer crawls (advisory) |
| `js-console-errors` | No uncaught JavaScript exceptions or console errors while rendering |
| `js-failed-requests` | Scripts, stylesheets and other subresources load successfully |
| `js-document-write` | Inline scripts should not use `document.write()` |

### Accessibility (46 rules) - 7% weight

| Rule | Description |
|------|-------------|
| `a11y-aria-labels` | Interactive elements have accessible names |
| `a11y-color-contrast` | Color contrast issues detected |
| `a11y-focus-visible` | Focus indicator styles present |
| `a11y-form-labels` | Form inputs have associated labels |
| `a11y-heading-order` | Heading levels don't skip |
| `a11y-landmark-regions` | Proper landmark regions (main, nav, footer) |
| `a11y-link-text` | Descriptive link text (no "click here") |
| `a11y-skip-link` | Skip-to-content link for keyboard navigation |
| `a11y-table-headers` | Data tables have proper headers |
| `a11y-touch-targets` | Tap targets of at least 24x24px |
| `a11y-video-captions` | Videos have captions or transcripts |
| `a11y-zoom-disabled` | Viewport doesn't disable user zoom |
| `a11y-axe-names` | Accessible Names problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-landmarks` | Landmarks problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-keyboard` | Keyboard and Focus problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-tables` | Tables problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-lists` | Lists problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-media` | Media and Motion problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-frames` | Frames problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-aria` | ARIA Validity problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-language` | Document Language problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-axe-other` | Other Accessibility problems found by axe-core, needs `--cwv` (advisory) |
| `a11y-iframe-title` | Iframes and frames have title attributes |
| `a11y-object-alt` | `<object>` elements provide a text alternative |
| `a11y-empty-heading` | No empty or inaccessible headings |
| `a11y-input-image-alt` | Image inputs have alt text |
| `a11y-main-landmark` | Exactly one `<main>` landmark |
| `a11y-list-structure` | Lists contain only list items |
| `a11y-duplicate-id` | No duplicate element IDs |
| `a11y-tabindex-positive` | No tabindex greater than 0 |
| `a11y-accesskey-unique` | No duplicate accesskey values |
| `a11y-form-multiple-labels` | Form controls have at most one label |
| `a11y-aria-valid` | ARIA roles and attributes are valid |
| `a11y-aria-hidden-focusable` | aria-hidden not on body or focusable elements |
| `a11y-svg-img-alt` | SVGs with img role have accessible names |
| `a11y-presentation-role-conflict` | role="none"/"presentation" not negated by ARIA |
| `a11y-valid-lang-element` | Element lang attributes are valid BCP 47 tags |
| `a11y-redundant-alt` | Alt text doesn't duplicate adjacent text |
| `a11y-table-caption` | Data tables use `<caption>` |
| `a11y-identical-links-purpose` | Same link text should point to same destination |
| `a11y-label-name-mismatch` | aria-label should contain the visible text |
| `a11y-button-name` | Buttons and role=button controls have an accessible name |
| `a11y-autocomplete` | Email and tel inputs set the matching autocomplete token |
| `a11y-xml-lang-mismatch` | lang and xml:lang on html name the same language |
| `a11y-aria-hidden-body` | html and body are not aria-hidden |
| `a11y-aria-required` | Explicit ARIA widget roles have their required parent and child roles |

### Content (27 rules) - 5% weight

| Rule | Description |
|------|-------------|
| `content-word-count` | Page should have 300+ words |
| `content-reading-level` | Flesch-Kincaid reading level check |
| `content-keyword-stuffing` | Detects excessive keyword repetition |
| `content-article-links` | Checks link-to-content ratio |
| `content-broken-html` | Detects malformed HTML structure |
| `content-meta-in-body` | Meta tags should be in head |
| `content-mime-type` | Validates Content-Type header |
| `content-duplicate-description` | Descriptions should be unique site-wide |
| `content-heading-hierarchy` | Proper heading hierarchy (H1>H2>H3) (advisory) |
| `content-heading-length` | Headings should be 70 characters or fewer |
| `content-heading-unique` | Headings should be unique |
| `content-text-html-ratio` | Text-to-HTML ratio (advisory) |
| `content-title-same-as-h1` | Title and H1 should differ (advisory) |
| `content-title-same-as-description` | Title and meta description should differ |
| `content-title-pixel-width` | Title pixel width for SERP display (<580px) |
| `content-description-pixel-width` | Description pixel width for SERP (<920px) |
| `content-duplicate-exact` | Detects exact duplicate content across pages |
| `content-duplicate-near` | Detects near-duplicate content via simhash |
| `content-duplicate-h1` | H1 text should be unique across crawled pages (requires `--crawl`) |
| `content-mojibake` | Visible text is not UTF-8 decoded as Latin-1 or Windows-1252 |
| `content-unrendered-markup` | No literal Markdown such as **bold** outside code |
| `content-placeholder-text` | No unrendered template syntax or TODO/FIXME notes |
| `content-stale-copyright` | Footer copyright year is the current year |
| `content-date-agreement` | datePublished, time datetime, and a URL year agree |
| `content-hidden-text` | No long text hidden with an inline style |
| `content-thin-vs-site` | A page is not far shorter than the median page of the same kind (requires `--crawl`) |
| `content-title-pattern` | The title keeps the suffix most of the site uses (requires `--crawl`) |

### Social (14 rules) - 3% weight

| Rule | Description |
|------|-------------|
| `social-og-title` | og:title meta tag |
| `social-og-description` | og:description meta tag |
| `social-og-image` | og:image with valid URL |
| `social-og-image-size` | Declared og:image dimensions match the real image |
| `social-og-image-reachable` | og:image loads, is an image, under 5 MB, at least 1200x630 |
| `social-meta-multiple` | Each og:*/twitter:* property declared once (advisory) |
| `social-twitter-attribute` | twitter:* uses name=, not property=, and twitter:image is a full URL (advisory) |
| `social-duplicate-og` | og:title, og:description, twitter:title and twitter:description unique across the crawl (advisory) |
| `social-tags-in-body` | Share tags are written in `<head>`, not `<body>` (advisory) |
| `social-twitter-card` | twitter:card meta tag |
| `social-og-url` | og:url meta tag |
| `social-og-url-canonical` | og:url matches canonical |
| `social-share-buttons` | Social share buttons present |
| `social-profiles` | Social profile links present |

### E-E-A-T (16 rules) - 3% weight

| Rule | Description |
|------|-------------|
| `eeat-about-page` | About page exists |
| `eeat-affiliate-disclosure` | Affiliate links have disclosure |
| `eeat-author-byline` | Author attribution present |
| `eeat-author-expertise` | Author credentials/bio present |
| `eeat-citations` | Links to authoritative sources |
| `eeat-contact-page` | Contact page exists |
| `eeat-content-dates` | Publication/modification dates present |
| `eeat-disclaimers` | YMYL content has disclaimers (advisory) |
| `eeat-editorial-policy` | Editorial policy page exists |
| `eeat-physical-address` | Business address present |
| `eeat-privacy-policy` | Privacy policy link present |
| `eeat-terms-of-service` | Terms of service link present |
| `eeat-trust-signals` | Trust badges, reviews, certifications (advisory) |
| `eeat-ymyl-detection` | YMYL content detection (advisory) |
| `eeat-geo-meta` | Pages with local-business schema also set a geo meta tag |
| `eeat-nap-consistency` | One organization name keeps a single phone and address (requires `--crawl`) |

### URL Structure (15 rules) - 3% weight

| Rule | Description |
|------|-------------|
| `url-slug-keywords` | URL slug contains keywords |
| `url-stop-words` | URL should not have stop words |
| `url-uppercase` | URLs should be lowercase |
| `url-underscores` | Use hyphens, not underscores |
| `url-double-slash` | No consecutive slashes in path |
| `url-spaces` | No spaces in URL |
| `url-non-ascii` | No non-ASCII characters in URL |
| `url-length` | URL should be under 2048 characters |
| `url-repetitive-path` | No repetitive path segments |
| `url-parameters` | Excessive query parameters |
| `url-parameter-order` | One order for the same query parameters (advisory) |
| `url-session-ids` | No session IDs in URL |
| `url-tracking-params` | Tracking parameters should use canonical |
| `url-internal-search` | Internal search URLs should be noindexed |
| `url-http-https-duplicate` | HTTP/HTTPS versions should canonicalize (advisory) |

### Redirects (12 rules) - 3% weight

| Rule | Description |
|------|-------------|
| `redirect-meta-refresh` | No `<meta http-equiv="refresh">` redirects |
| `redirect-javascript` | No JavaScript-based redirects |
| `redirect-http-refresh` | No HTTP Refresh header redirects |
| `redirect-loop` | No circular redirect chains |
| `redirect-type` | Prefer 301 over 302 for permanent moves |
| `redirect-broken` | Redirects should not lead to errors |
| `redirect-resource` | CSS, JS and images an HTTPS page loads over HTTP, scored by `security-mixed-content` (advisory) |
| `redirect-case-normalization` | Redirect uppercase URLs to lowercase |
| `redirect-resource-broken` | Redirected resources should not resolve to 4xx/5xx (requires render) |
| `redirect-resource-loop` | Resources should not be caught in redirect loops (requires render) |
| `redirect-resource-chain` | Resources should not go through multi-hop redirect chains (requires render) |
| `redirect-resource-once` | Images, scripts and stylesheets should be named by their current address (advisory) |

### Mobile (13 rules) - 2% weight

| Rule | Description |
|------|-------------|
| `mobile-font-size` | Text readable on a phone: 12px or more |
| `mobile-horizontal-scroll` | No horizontal scrolling |
| `mobile-interstitials` | No intrusive interstitials |
| `mobile-viewport-width` | No fixed viewport width |
| `mobile-multiple-viewports` | Single viewport meta tag |
| `mobile-image-maps` | No `<map>`/`<area>` image maps |
| `mobile-separate-urls` | A separate mobile URL loads and points back (advisory) |
| `mobile-viewport-content` | Viewport directives: width, initial-scale, no minimum-scale |
| `mobile-parity-content` | Mobile render carries as much content as desktop (`--cwv --mobile`) |
| `mobile-parity-title` | Title and meta description match mobile vs desktop (`--cwv --mobile`) |
| `mobile-parity-canonical` | Canonical matches mobile vs desktop (`--cwv --mobile`) |
| `mobile-parity-structured-data` | JSON-LD present on mobile as on desktop (`--cwv --mobile`) |
| `mobile-parity-links` | Comparable internal link count mobile vs desktop (`--cwv --mobile`) |

### Internationalization (15 rules) - 2% weight

| Rule | Description |
|------|-------------|
| `i18n-lang-attribute` | HTML lang attribute present |
| `i18n-hreflang` | Hreflang tags for multilingual sites |
| `i18n-hreflang-region` | The region in an hreflang code is a country code: `en-GB`, not `en-UK` (advisory) |
| `i18n-hreflang-return-links` | Hreflang set lists the page itself |
| `i18n-hreflang-to-noindex` | Hreflang should not point to noindexed pages |
| `i18n-hreflang-to-non-canonical` | Hreflang should point to canonical URLs |
| `i18n-hreflang-to-broken` | Hreflang should not point to broken URLs |
| `i18n-hreflang-to-redirect` | Hreflang should not point through redirects |
| `i18n-hreflang-conflicting` | No duplicate hreflang for same language |
| `i18n-hreflang-lang-mismatch` | Page language matches hreflang code |
| `i18n-hreflang-multiple-methods` | Use single hreflang method |
| `i18n-hreflang-relative-url` | Hreflang annotations should use absolute URLs |
| `i18n-hreflang-x-default` | Language annotation targets same URL as x-default (advisory) |
| `i18n-hreflang-x-default-missing` | Versions in several languages should come with an x-default (advisory) |
| `i18n-hreflang-incoming-invalid` | Incoming hreflang annotations use valid language codes (requires `--crawl`) |

### HTML Validation (12 rules) - 2% weight

| Rule | Description |
|------|-------------|
| `htmlval-missing-doctype` | `<!DOCTYPE html>` must be present |
| `htmlval-missing-charset` | `<meta charset>` must be in head |
| `htmlval-invalid-head` | Only metadata elements in `<head>` |
| `htmlval-noscript-in-head` | `<noscript>` in `<head>` contains only link, style, and meta |
| `htmlval-multiple-heads` | Single `<head>` element only |
| `htmlval-size-limit` | HTML over 1.5MB warns; over 2MB fails, where Googlebot stops reading |
| `htmlval-lorem-ipsum` | No placeholder lorem ipsum text |
| `htmlval-multiple-titles` | Single `<title>` tag only |
| `htmlval-multiple-descriptions` | Single meta description only |
| `htmlval-title-outside-head` | No `<title>` element outside of `<head>` |
| `htmlval-base-url` | At most one `<base>` element, with a valid href or a `target` alone |
| `htmlval-body-structure` | One `<body>`, after `<html>`, nothing before `<head>` (advisory) |

### AI/GEO Readiness (13 rules) - 2% weight

| Rule | Description |
|------|-------------|
| `geo-semantic-html` | Uses semantic HTML elements |
| `geo-content-structure` | Proper heading hierarchy and lists |
| `geo-ai-bot-access` | Citation crawlers stay allowed; training crawlers such as GPTBot are reported and not penalised |
| `geo-llms-txt` | /llms.txt file for AI discovery |
| `geo-schema-drift` | JSON-LD matches visible content |
| `geo-content-signals` | Content-Signal in robots.txt is valid and consistent |
| `geo-noai-signals` | Reports noai and noimageai without penalising them (advisory) |
| `geo-agents-md` | AGENTS.md exists and is not an HTML fallback |
| `geo-well-known` | An MCP or agent-card manifest exists under .well-known |
| `geo-rsl-license` | A robots.txt License URL resolves to a license document |
| `geo-markdown-response` | The origin serves a Markdown representation of / |
| `geo-markdown-page` | A non-root URL has a Markdown representation |
| `geo-pay-per-crawl` | An HTTP 402 response includes payment terms |

### Legal Compliance (1 rule) - 1% weight

| Rule | Description |
|------|-------------|
| `legal-cookie-consent` | Cookie consent banner present |

## Configuration

Create a `seomator.toml` config file with `seomator init`:

```toml
[project]
name = "marketing-site"

[crawler]
max_pages = 100
concurrency = 3
timeout_ms = 30000
respect_robots = true
delay_ms = 100
include = []
exclude = ["/admin/**", "/api/**"]
drop_query_prefixes = ["utm_", "gclid", "fbclid"]

[rules]
enable = ["*"]
disable = ["cwv-inp"]  # Supports wildcards: "core-*"

[output]
format = "console"  # console, json, html, markdown, llm
```

Config priority (highest to lowest):
1. CLI arguments
2. Local settings, `.seomator/settings.json` (written by `seomator config <key> <value>`)
3. The first `seomator.toml` found walking up from the current directory (only one is read)
4. Global settings, `~/.seomator/settings.json`
5. Built-in defaults

Behind a corporate proxy, set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`: page
requests, link checks, certificate readings and browser renders follow them.
[What does not, and what the proxy changes](docs/configuration.md#proxy).

Every key, which command reads it, and the CI, override, rule-option and
custom-check sections: [docs/configuration.md](docs/configuration.md).
Step-by-step guides: [gating CI](docs/ci-gates.md) and
[your own checks](docs/custom-checks.md) (`[[custom.search]]`,
`[[custom.extract]]`). Every doc: [docs/README.md](docs/README.md).

## Link Score

A crawl (`audit --crawl`) also computes an internal **Link Score** for each page: PageRank over the site's own links, scaled 0 to 100, where the best-linked page scores 100. Redirecting URLs are folded into their target, a canonicalised page passes everything to its canonical, and nofollow links pass nothing. Every report lists the ten best-linked pages and the ten weakest pages a search engine would index; JSON carries every page's score in `extras.linkScores`. It is a metric for deciding which pages need more internal links: it changes no score and no ranking.

## Output Formats

| Format | Flag | Best For |
|--------|------|----------|
| Console | `--format console` | Human terminal output (default) |
| JSON | `--format json` | CI/CD, programmatic processing |
| NDJSON | `--format ndjson` | Large crawls: the JSON report, one record a line |
| HTML | `--format html` | Standalone reports, sharing |
| Markdown | `--format markdown` | Documentation, GitHub |
| LLM | `--format llm` | AI agents, piping to Claude |

### Terminal Output

```
╔══════════════════════════════════════════════════════════════╗
║  SEOmator Audit Report                                      ║
╚══════════════════════════════════════════════════════════════╝

URL:       https://example.com
Score:     88/100  [B]

┌──────────────────────────┬───────┬────────┬──────────┬────────┐
│ Category                 │ Score │ Passed │ Warnings │ Failed │
├──────────────────────────┼───────┼────────┼──────────┼────────┤
│ Core                     │ 97    │ 18     │ 1        │ 0      │
│ Performance              │ 85    │ 18     │ 3        │ 1      │
│ JavaScript Rendering     │ 100   │ 13     │ 0        │ 0      │
│ ...                      │       │        │          │        │
└──────────────────────────┴───────┴────────┴──────────┴────────┘
```

### JSON Output

```json
{
  "url": "https://example.com",
  "overallScore": 88,
  "categoryResults": [
    {
      "categoryId": "core",
      "score": 97,
      "passCount": 18,
      "warnCount": 1,
      "failCount": 0,
      "rules": [...],
      "results": [...]
    }
  ],
  "timestamp": "2026-01-23T16:00:00.000Z",
  "crawledPages": 1
}
```

`results` lists what failed, warned or could not be measured. A check that passed
is counted in `rules`; `--include-passed` lists it too. Every field:
[JSON output](docs/ai-agent-integration.md#json-output-schema-10). A report too large
to parse as one document: [NDJSON output](docs/ai-agent-integration.md#ndjson-output).

## CI/CD Integration

The exit code is the verdict (see [Exit Codes](#exit-codes)), so a CI step is
the command itself:

```bash
seomator config validate
seomator audit https://your-staging-url.com --crawl -m 50 --no-save --format json -o reports/seo.json
```

[docs/ci-gates.md](docs/ci-gates.md) covers setting the score threshold,
gating on rules and on crawl coverage, reading the verdict from JSON, and has
complete GitHub Actions and GitLab CI jobs.

## Programmatic Usage

```typescript
import { Auditor, createAuditor } from '@seomator/seo-audit';

const auditor = createAuditor({
  categories: ['core', 'security', 'perf'],
  measureCwv: true,
  onCategoryComplete: (categoryId, name, result) => {
    console.log(`${name}: ${result.score}/100`);
  }
});

const result = await auditor.audit('https://example.com');
console.log(`Overall Score: ${result.overallScore}`);
```

## Claude Code Skill

Use SEOmator directly in [Claude Code](https://claude.ai/claude-code) as an AI skill for automated SEO auditing.

### Setup

```bash
npm install -g @seomator/seo-audit
seomator skill install
```

This installs the skill that matches your CLI into `~/.claude/skills/seo-audit/` (`--project` puts it in `./.claude/skills/`, `--dir <path>` anywhere else). `seomator self update` keeps the CLI and the skill in step; `seomator skill update` updates the skill alone. A copy installed another way, such as a git clone, is left alone, and the command prints how to replace it with a backup kept.

`npx skills add seo-skills/seo-audit-skill` also works.

### Usage

```
"Run an SEO audit on https://example.com"
"Audit https://mysite.com and tell me what to fix first"
"Check SEO health of https://example.com with 20-page crawl"
```

## FAQ

### What is SEOmator?

SEOmator is an SEO audit tool that checks a website against 425 rules across 20 categories — covering technical SEO, Core Web Vitals, structured data, accessibility, security headers, content quality, and AI/GEO search readiness — and returns a scored, prioritized report of what to fix first. It's available as an open-source CLI, an Electron desktop app, and a Claude Code skill.

### How is SEOmator different from Lighthouse or PageSpeed Insights?

Lighthouse and PageSpeed Insights focus on performance and Core Web Vitals for a single page. SEOmator includes CWV measurement but covers far more ground: crawlability, indexability, structured data validation, redirect chains, hreflang, E-E-A-T signals, and AI/GEO readiness (AI crawler access, llms.txt, semantic HTML) — across a full multi-page crawl, not just one URL.

### Does SEOmator check AI search / GEO readiness?

Yes. The AI/GEO Readiness category checks whether AI answer engines such as OAI-SearchBot, Claude-SearchBot and PerplexityBot are allowed in robots.txt, whether an `/llms.txt` file exists, whether heading structure and semantic HTML are AI-extractable, and whether JSON-LD schema matches the page's visible content.

### Is SEOmator free to use?

The CLI (`@seomator/seo-audit`) is MIT-licensed and free to install and run locally or in CI/CD — see [Installation](#installation). A hosted, no-install version is also available at [seomator.com/free-seo-audit-tool](https://seomator.com/free-seo-audit-tool).

### Can I run SEOmator in CI/CD?

Yes. It returns exit code `0` for a passing run, `1` when a gate fails (a score below `--fail-under`, default 70, or a failing `fail_ci` rule), and `2` on error, plus JSON output for parsing. See [How to gate CI on an SEOmator audit](docs/ci-gates.md) for GitHub Actions and GitLab CI jobs.

### Can I use SEOmator with Claude or other AI agents?

Yes. The `--format llm` flag outputs token-efficient, injection-hardened XML designed for AI agents, and the [Claude Code skill](#claude-code-skill) lets you run audits directly from a prompt like "Audit https://example.com and tell me what to fix first."

## Requirements

- **Node.js 20.18.1+** (required by `AbortSignal.any()` and the undici 7 HTTP client). Node.js 22 or later is easier: better-sqlite3 has ready-made builds for 22 to 26, and on Node.js 20 npm compiles it, which needs Python and a C++ compiler. Without the module audits still run; they are not stored
- **A browser**, only for `--render`: an installed Chrome, Chromium or Edge is used first. Without one, run `npx playwright install chromium`

For the desktop app, `better-sqlite3` must be compiled for Electron's Node version:
```bash
npm run rebuild:electron
```

## License

MIT. The [schema.org](https://schema.org) vocabulary that structured data is checked against (`dist/schema-org-data-*.js`, from `src/structured-data/schema-org-data.ts`) is the work of the sponsors and contributors of Schema.org, shortened here to its names, and stays under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
