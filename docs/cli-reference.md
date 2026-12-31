# Command reference

**Reference.** Every `seomator` command, with its options, what its output means
and its limits. What each command is for, in short: [README](../README.md#commands).
`seomator <command> --help` prints the options of the version you have.

Commands that read a stored audit take an audit id, or a site's name for its
latest audit.

## `seomator audit <url>`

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
| `--mobile` | - | Second render at a mobile viewport + mobile-first parity checks (single-page). Implies `--render` | false |
| `--simulate-interaction` | - | Scroll and click the page so INP can be measured (reported as synthetic, unscored). Implies `--render` | false |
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
| `--save` | - | Deprecated, use `--json-report` | - |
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
turns it off. See [`[storage]`](./configuration.md#storage).

## `seomator serve`

Run the local dashboard: every audit you have run, in your browser, laid out as
the desktop app lays it out (the score, then the fix queue ranked by score points).

```bash
seomator serve                   # opens http://127.0.0.1:7360
seomator serve --port 0          # pick a free port
seomator serve --no-open         # do not open a browser
seomator serve --audit https://example.com --crawl --render   # start an audit with it
```

It reads the same `~/.seomator/audits.db` the CLI writes, binds to loopback
only, and makes no outbound requests apart from the audits you start and the daily
[update check](../README.md#update-check-and-privacy). Every `/api` request needs the per-launch
token, which is printed once and written to `~/.seomator/serve.json` for agents:

```bash
TOKEN=$(jq -r .token ~/.seomator/serve.json)
curl -s -H "X-SEOmator-Token: $TOKEN" http://127.0.0.1:7360/api/audits | jq
```

Full reference: [Use the local dashboard](./WEB-DASHBOARD.md).

## `seomator init`

Create a `seomator.toml` config file.

```bash
seomator init                    # Interactive setup
seomator init -y                 # Use defaults
seomator init --preset blog      # Blog preset
seomator init --preset ecommerce # E-commerce preset
seomator init --preset ci        # Minimal CI config
```

## `seomator crawl <url>`

Crawl website without running analysis. Saves data for later analysis with `seomator analyze`.

```bash
seomator crawl https://example.com -m 20
seomator crawl https://example.com --ignore-crawl-delay   # Skip the site's robots.txt Crawl-delay
seomator crawl https://example.com --resume   # Go on with a crawl that was stopped
```

## `seomator analyze [crawl-id]`

Run rules on stored crawl data.

```bash
seomator analyze                           # Analyze latest crawl
seomator analyze --latest                  # Stored in your history by default
seomator analyze 2026-01-23-abc123         # Specific crawl
seomator analyze --min-coverage 90         # Exit 1 when the crawl measured under 90% of its pages
```

## `seomator report [query]`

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

## `seomator compare [domain]`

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

A page that had broken links, images or fragments before and has other ones now
is listed too, with the addresses that are broken now and those that no longer
are. `--rule` takes several ids, separated by commas, and lists the pages of one
after another.

| Exit code | When |
|---|---|
| `0` | The two were compared. With `--fail-on-regression` or `--fail-on-new-issues`: nothing got worse, or the two were not measured the same way, which the output says |
| `1` | `--fail-on-regression`: the score dropped or a check got a worse result. `--fail-on-new-issues`: a page has an issue it did not have, or a new broken address beside an old one |
| `2` | There is nothing to compare with: no earlier audit of the same kind, or, with a gate, no page in both crawls. The hint names the audit to give to `--from` |

As a CI gate: [Gate on what changed](./ci-gates.md#gate-on-what-changed).

## `seomator mcp`

The audit engine as MCP tools for AI agents, over stdio, registered as
`seomator-audit`.

```bash
claude mcp add seomator-audit -- npx -y @seomator/seo-audit mcp
claude mcp add seomator-audit -- npx -y @seomator/seo-audit mcp --allow-private   # local and intranet sites too
```

Destinations that resolve to loopback, private or link-local addresses are
refused unless the server runs with `--allow-private` (or `--allow-host
<host:port>`), for the audit's own requests and for every request a browser
render makes. See [AI agent integration](./ai-agent-integration.md#use-seomator-as-an-mcp-server).

## `seomator explain [rule-id]`

What a rule checks, how much it counts, how to fix what it finds, and the
`[rules.override]` lines to re-rank it or gate CI on it.

```bash
seomator explain core-canonical-present    # One rule
seomator explain --list                    # Every rule id
seomator explain --list security           # The ids in one category
seomator explain url-underscores --json    # For scripts and agents
```

An unknown id exits 2 and names the closest ids.

## `seomator config [key] [value]`

View or modify configuration.

```bash
seomator config --list                     # Show all config
seomator config crawler.max_pages 50       # Set value (a key that does not exist is refused)
seomator config validate                   # Validate config (exit 2 on an error)
seomator config validate --config ci.toml --json
```

## `seomator diff <url> [before] [after]`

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

## `seomator pages [target]`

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
commas. `hreflang=en` finds the pages that name that code among others. Quote filters with `<` or `>`, which the shell reads otherwise. All
filters must match. The table shows 50 pages unless `--limit` says more; CSV and
JSON have them all. The dashboard's page list runs the same query and gives the
same file.

`--view redirects` lists the redirecting addresses the crawl requested. A crawl
stopped by its page limit has links to others it never requested: a line says how
many, and which command lists them (`linkedRedirects` in JSON).

The CSV is UTF-8 with a byte order mark, so Excel reads it as it is. A text that
a spreadsheet would run as a formula (it starts with `=`, `+`, `-` or `@`) gets a
`'` in front.

An audit stored by 8.1.0 or earlier has no list of pages: the command says so
and exits 2. With `--format json` it exits 0 with `"stored": false` and the reason
in `notice`.

## `seomator schema <url>`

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

## `seomator links [target]`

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

## `seomator folders [target]`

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

## `seomator duplicates [target]`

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

## `seomator files [target]`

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
least 10 MB` is a file too large to read to its end. An audit without `--render`
has the files its HTML names, `srcset`, posters and `<noscript>` included; one with it also has those that
scripts and styles ask for, such as background images. An audit stored by an
older version has no list and says so.

## `seomator reports [target]`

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

## `seomator db`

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

## `seomator self doctor`

Check system setup and dependencies.

```bash
seomator self doctor -v          # Verbose diagnostics
```

## `seomator self update`

```bash
seomator self update          # the CLI, and every seo-audit skill copy it installed
seomator self update --check  # only report: exit 0 current, 1 an update exists, 2 could not check
```

## `seomator skill`

```bash
seomator skill install             # into ~/.claude/skills/seo-audit
seomator skill install --project   # into ./.claude/skills/seo-audit
seomator skill update              # every copy it installed, to match this version
```

`--dir <path>` installs into another folder, and `--replace` replaces a copy
another tool installed, keeping a backup.

## Related

- [Exit codes](../README.md#exit-codes) of `audit` and `analyze`, and [error codes](./errors.md)
- [Configuration](./configuration.md): the keys behind these options
- [Use the local dashboard](./WEB-DASHBOARD.md): the same lists in a browser
